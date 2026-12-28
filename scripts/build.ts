import * as esbuild from 'esbuild';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

export type BuildTarget = 'dev' | 'store';
type Manifest = Record<string, unknown>;
type ConfigName = (typeof CONFIG_NAMES)[number];
export type BuildConfig = Partial<Record<ConfigName, string>>;

export class BuildError extends Error {
  override name = 'BuildError';
}

const ROOT = resolve(import.meta.dirname, '..');
const KB = 1024;
const CHROME_TARGET = 'chrome127';

const CONFIG_NAMES = [
  'OAUTH_CLIENT_ID',
  'EXTENSION_PUBLIC_KEY',
  'PRIVACY_POLICY_URL',
  'SUPPORT_URL',
] as const;

// The store manifest carries no "key", so the store build does not need one.
const REQUIRED_CONFIG: Readonly<Record<BuildTarget, readonly ConfigName[]>> = {
  dev: CONFIG_NAMES,
  store: ['OAUTH_CLIENT_ID', 'PRIVACY_POLICY_URL', 'SUPPORT_URL'],
};

// Source path under src/ → output path (without .js) under dist/<target>/. Missing sources are skipped.
const ENTRY_POINTS: Readonly<Record<string, string>> = {
  'sw/index.ts': 'sw',
  'page/probe.ts': 'page/probe',
  'page/capture.ts': 'page/capture',
  'page/ui.ts': 'page/ui',
  'page/switcher.ts': 'page/switcher',
  'offscreen/main.ts': 'offscreen',
  'popup/main.ts': 'popup',
  'welcome/welcome.ts': 'welcome',
  'viewer/viewer.ts': 'viewer',
};

// Copied flat into dist/<target>/, next to the bundles they load.
const STATIC_FILES = [
  'offscreen/offscreen.html',
  'popup/popup.html',
  'welcome/welcome.html',
  'viewer/viewer.html',
] as const;

// Copied into dist/<target>/icons/ (the manifest and notifications refer to icons/icon-N.png).
const ICON_FILES = ['icon-16.png', 'icon-32.png', 'icon-48.png', 'icon-128.png'] as const;

export const BUNDLE_BUDGETS: Readonly<Record<string, number>> = {
  'sw.js': 150 * KB,
  'popup.js': 100 * KB,
  'page/capture.js': 60 * KB,
};

export function parseTarget(value: string | undefined): BuildTarget {
  if (value === undefined || value === '' || value === 'dev') return 'dev';
  if (value === 'store') return 'store';
  throw new BuildError(`BUILD_TARGET must be "dev" or "store", got "${value}"`);
}

/** Reads config from process env, falling back to .env.local; the environment wins. */
export function loadConfig(env: NodeJS.ProcessEnv, envFile: string): BuildConfig {
  const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
  const config: BuildConfig = {};
  for (const name of CONFIG_NAMES) {
    const value = env[name] || fromFile[name];
    if (value) config[name] = value;
  }
  return config;
}

/** Store builds throw on missing config; dev builds return the names to warn about. */
export function checkConfig(config: BuildConfig, target: BuildTarget): ConfigName[] {
  const missing = REQUIRED_CONFIG[target].filter((name) => !config[name]);
  if (target === 'store' && missing.length > 0) {
    throw new BuildError(`Store build is missing required variable(s): ${missing.join(', ')}`);
  }
  return missing;
}

const isPlainObject = (value: unknown): value is Manifest =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Deep-merges objects; overlay arrays and scalars replace base values. */
export function mergeManifest(base: Manifest, overlay: Manifest): Manifest {
  const merged: Manifest = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const current = merged[key];
    merged[key] =
      isPlainObject(current) && isPlainObject(value) ? mergeManifest(current, value) : value;
  }
  return merged;
}

export function buildManifest(
  base: Manifest,
  overlay: Manifest,
  target: BuildTarget,
  config: BuildConfig,
): Manifest {
  const manifest = mergeManifest(base, overlay);
  if (config.OAUTH_CLIENT_ID) {
    const oauth2 = isPlainObject(manifest.oauth2) ? manifest.oauth2 : {};
    manifest.oauth2 = { ...oauth2, client_id: config.OAUTH_CLIENT_ID };
  } else {
    // Chrome refuses to load a manifest whose oauth2 has no client_id.
    delete manifest.oauth2;
  }
  if (target === 'dev' && config.EXTENSION_PUBLIC_KEY) manifest.key = config.EXTENSION_PUBLIC_KEY;
  if (target === 'store' && 'key' in manifest) {
    throw new BuildError('Store manifest must not contain "key"; the Web Store rejects it');
  }
  return manifest;
}

/** Returns one message per bundle over its budget; bundles not built are ignored. */
export function findBudgetViolations(
  outDir: string,
  budgets: Readonly<Record<string, number>> = BUNDLE_BUDGETS,
): string[] {
  return Object.entries(budgets).flatMap(([file, limit]) => {
    const path = join(outDir, file);
    if (!existsSync(path)) return [];
    const size = statSync(path).size;
    return size > limit ? [`${file} is ${size} bytes, over its ${limit}-byte budget`] : [];
  });
}

const readJson = (path: string): Manifest => {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isPlainObject(parsed)) throw new BuildError(`${path} must contain a JSON object`);
  return parsed;
};

function writeManifest(srcDir: string, outDir: string, target: BuildTarget, config: BuildConfig) {
  const basePath = join(srcDir, 'manifest.base.json');
  if (!existsSync(basePath)) return;
  const overlayPath = join(srcDir, `manifest.${target}.json`);
  const overlay = existsSync(overlayPath) ? readJson(overlayPath) : {};
  const manifest = buildManifest(readJson(basePath), overlay, target, config);
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function copyStaticFiles(srcDir: string, outDir: string) {
  for (const file of STATIC_FILES) {
    const path = join(srcDir, file);
    if (existsSync(path)) copyFileSync(path, join(outDir, basename(file)));
  }
  const iconsDir = join(srcDir, 'icons');
  mkdirSync(join(outDir, 'icons'), { recursive: true });
  for (const file of ICON_FILES) {
    copyFileSync(join(iconsDir, file), join(outDir, 'icons', file));
  }
}

function esbuildOptions(
  srcDir: string,
  outDir: string,
  target: BuildTarget,
  config: BuildConfig,
): esbuild.BuildOptions {
  const entryPoints = Object.entries(ENTRY_POINTS)
    .filter(([source]) => existsSync(join(srcDir, source)))
    .map(([source, out]) => ({ in: join(srcDir, source), out }));
  return {
    entryPoints,
    outdir: outDir,
    bundle: true,
    format: 'iife',
    target: CHROME_TARGET,
    minify: true,
    sourcemap: target === 'dev' ? 'linked' : false,
    logLevel: 'warning',
    define: {
      __BUILD_TARGET__: JSON.stringify(target),
      __PRIVACY_POLICY_URL__: JSON.stringify(config.PRIVACY_POLICY_URL ?? ''),
      __SUPPORT_URL__: JSON.stringify(config.SUPPORT_URL ?? ''),
    },
  };
}

export interface BuildOptions {
  srcDir: string;
  outDir: string;
  target: BuildTarget;
  config: BuildConfig;
}

/** Builds one target into outDir; throws BuildError on missing store config or a blown budget. */
export async function build({ srcDir, outDir, target, config }: BuildOptions): Promise<void> {
  for (const name of checkConfig(config, target)) {
    console.warn(`[build] ${name} is not set; continuing because this is a dev build`);
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  writeManifest(srcDir, outDir, target, config);
  copyStaticFiles(srcDir, outDir);
  const options = esbuildOptions(srcDir, outDir, target, config);
  if (options.entryPoints?.length) await esbuild.build(options);
  const violations = findBudgetViolations(outDir);
  if (violations.length > 0)
    throw new BuildError(`Bundle budget exceeded:\n${violations.join('\n')}`);
}

async function main() {
  const target = parseTarget(process.env.BUILD_TARGET);
  const options: BuildOptions = {
    srcDir: join(ROOT, 'src'),
    outDir: join(ROOT, 'dist', target),
    target,
    config: loadConfig(process.env, join(ROOT, '.env.local')),
  };
  await build(options);
  if (!process.argv.includes('--watch')) return;
  // shortcut: watch rebuilds bundles only; restart after editing manifests, HTML or adding an entry.
  const context = await esbuild.context(
    esbuildOptions(options.srcDir, options.outDir, target, options.config),
  );
  await context.watch();
  console.log(`[build] watching ${options.srcDir}`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof BuildError ? `[build] ${error.message}` : error);
    process.exitCode = 1;
  });
}
