import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUNDLE_BUDGETS,
  BuildError,
  build,
  buildManifest,
  checkConfig,
  findBudgetViolations,
  loadConfig,
  mergeManifest,
  parseTarget,
} from '../../../scripts/build.ts';

const KB = 1024;
const FULL_CONFIG = {
  OAUTH_CLIENT_ID: 'client.apps.googleusercontent.com',
  EXTENSION_PUBLIC_KEY: 'PUBLIC_KEY',
  PRIVACY_POLICY_URL: 'https://example.test/privacy',
  SUPPORT_URL: 'https://example.test/issues',
};

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eazy-build-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function writeFile(path: string, content: string | Buffer) {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

describe('mergeManifest', () => {
  it('deep-merges nested objects', () => {
    const merged = mergeManifest(
      { name: 'eazy-notes', background: { service_worker: 'sw.js' } },
      { background: { type: 'module' } },
    );
    expect(merged).toEqual({
      name: 'eazy-notes',
      background: { service_worker: 'sw.js', type: 'module' },
    });
  });

  it('replaces arrays instead of concatenating them', () => {
    const merged = mergeManifest({ permissions: ['storage', 'alarms'] }, { permissions: ['tabs'] });
    expect(merged.permissions).toEqual(['tabs']);
  });

  it('does not mutate the base manifest', () => {
    const base = { action: { default_popup: 'popup.html' } };
    mergeManifest(base, { action: { default_title: 'eazy-notes' } });
    expect(base).toEqual({ action: { default_popup: 'popup.html' } });
  });
});

describe('buildManifest', () => {
  const base = { name: 'eazy-notes', oauth2: { scopes: ['drive.file'] } };

  it('injects the OAuth client ID and the dev key into the dev manifest', () => {
    const manifest = buildManifest(base, {}, 'dev', FULL_CONFIG);
    expect(manifest.oauth2).toEqual({
      scopes: ['drive.file'],
      client_id: FULL_CONFIG.OAUTH_CLIENT_ID,
    });
    expect(manifest.key).toBe('PUBLIC_KEY');
  });

  it('never adds a key to the store manifest', () => {
    const manifest = buildManifest(base, {}, 'store', FULL_CONFIG);
    expect(manifest).not.toHaveProperty('key');
    expect(manifest.oauth2).toEqual({
      scopes: ['drive.file'],
      client_id: FULL_CONFIG.OAUTH_CLIENT_ID,
    });
  });

  it('rejects a store manifest whose sources contain a key', () => {
    expect(() => buildManifest(base, { key: 'LEAKED' }, 'store', FULL_CONFIG)).toThrow(BuildError);
  });

  it('leaves values out when config is missing', () => {
    expect(buildManifest(base, {}, 'dev', {})).toEqual({ name: 'eazy-notes' });
  });

  it('drops the oauth2 block when no client ID is set, so Chrome can load the build', () => {
    expect(buildManifest(base, {}, 'dev', { OAUTH_CLIENT_ID: '' })).not.toHaveProperty('oauth2');
    expect(base.oauth2).toEqual({ scopes: ['drive.file'] });
  });
});

describe('checkConfig', () => {
  it('fails the store build and names each missing variable', () => {
    expect(() => checkConfig({ OAUTH_CLIENT_ID: 'id' }, 'store')).toThrow(
      'Store build is missing required variable(s): PRIVACY_POLICY_URL, SUPPORT_URL',
    );
  });

  it('does not require the public key for the store build', () => {
    const storeConfig = { ...FULL_CONFIG, EXTENSION_PUBLIC_KEY: undefined };
    expect(checkConfig(storeConfig, 'store')).toEqual([]);
  });

  it('returns missing names for the dev build instead of failing', () => {
    expect(checkConfig({}, 'dev')).toEqual([
      'OAUTH_CLIENT_ID',
      'EXTENSION_PUBLIC_KEY',
      'PRIVACY_POLICY_URL',
      'SUPPORT_URL',
    ]);
  });
});

describe('loadConfig', () => {
  it('reads .env.local and lets the environment override it', () => {
    writeFile('.env.local', 'OAUTH_CLIENT_ID=from-file\nSUPPORT_URL=https://file.test\nOTHER=x\n');
    const config = loadConfig({ OAUTH_CLIENT_ID: 'from-env' }, join(dir, '.env.local'));
    expect(config).toEqual({ OAUTH_CLIENT_ID: 'from-env', SUPPORT_URL: 'https://file.test' });
  });

  it('works without a .env.local file', () => {
    expect(loadConfig({}, join(dir, '.env.local'))).toEqual({});
  });
});

describe('parseTarget', () => {
  it('defaults to dev when unset', () => {
    expect(parseTarget(undefined)).toBe('dev');
  });

  it('accepts store', () => {
    expect(parseTarget('store')).toBe('store');
  });

  it('rejects unknown targets', () => {
    expect(() => parseTarget('prod')).toThrow(BuildError);
  });
});

describe('findBudgetViolations', () => {
  it('accepts a bundle exactly at its budget', () => {
    writeFile('sw.js', Buffer.alloc(150 * KB));
    expect(findBudgetViolations(dir)).toEqual([]);
  });

  it('reports a bundle one byte over its budget', () => {
    writeFile('page/capture.js', Buffer.alloc(60 * KB + 1));
    expect(findBudgetViolations(dir)).toEqual([
      `page/capture.js is ${60 * KB + 1} bytes, over its ${BUNDLE_BUDGETS['page/capture.js']}-byte budget`,
    ]);
  });

  it('ignores bundles that were not built', () => {
    expect(findBudgetViolations(dir)).toEqual([]);
  });
});

describe('build', () => {
  const srcDir = () => join(dir, 'src');
  const outDir = () => join(dir, 'dist');
  const writeIcons = () => {
    for (const size of [16, 32, 48, 128]) writeFile(`src/icons/icon-${size}.png`, 'png');
  };

  it('succeeds with no sources, no manifest and no config', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    writeIcons();
    await expect(
      build({ srcDir: srcDir(), outDir: outDir(), target: 'dev', config: {} }),
    ).resolves.toBeUndefined();
  });

  it('bundles existing entries and writes the merged manifest', async () => {
    writeIcons();
    writeFile('src/sw/index.ts', 'console.log("sw");');
    writeFile('src/popup/popup.html', '<script src="popup.js"></script>');
    writeFile('src/manifest.base.json', '{"name":"eazy-notes"}');
    writeFile('src/manifest.dev.json', '{"version":"0.0.1"}');
    await build({ srcDir: srcDir(), outDir: outDir(), target: 'dev', config: FULL_CONFIG });
    const manifest: unknown = JSON.parse(readFileSync(join(outDir(), 'manifest.json'), 'utf8'));
    expect(manifest).toEqual({
      name: 'eazy-notes',
      version: '0.0.1',
      oauth2: { client_id: FULL_CONFIG.OAUTH_CLIENT_ID },
      key: 'PUBLIC_KEY',
    });
    expect(readFileSync(join(outDir(), 'sw.js'), 'utf8')).toContain('sw');
    expect(readFileSync(join(outDir(), 'popup.html'), 'utf8')).toContain('popup.js');
    expect(existsSync(join(outDir(), 'icons', 'icon-128.png'))).toBe(true);
  });

  it('fails when a bundle exceeds its budget', async () => {
    writeIcons();
    const oversized = 'x'.repeat(151 * KB);
    writeFile('src/sw/index.ts', `console.log(${JSON.stringify(oversized)});`);
    await expect(
      build({ srcDir: srcDir(), outDir: outDir(), target: 'dev', config: FULL_CONFIG }),
    ).rejects.toThrow(/Bundle budget exceeded:\nsw\.js is \d+ bytes, over its 153600-byte budget/);
  });

  it('fails a store build with missing config before writing anything', async () => {
    await expect(
      build({ srcDir: srcDir(), outDir: outDir(), target: 'store', config: {} }),
    ).rejects.toThrow('OAUTH_CLIENT_ID, PRIVACY_POLICY_URL, SUPPORT_URL');
  });
});
