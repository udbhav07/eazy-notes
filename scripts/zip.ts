import { zipSync } from 'fflate';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export class ZipError extends Error {
  override name = 'ZipError';
}

const ROOT = resolve(import.meta.dirname, '..');
const KB = 1024;
const isDevOnly = (path: string) =>
  path.endsWith('.map') || path.split('/').some((part) => part.startsWith('.'));

/** Reads every shippable file under dir into a map keyed by its zip path (forward slashes). */
export function collectFiles(dir: string): Record<string, Uint8Array> {
  if (!existsSync(join(dir, 'manifest.json'))) {
    throw new ZipError(`${dir} has no manifest.json; run the store build first`);
  }
  const files: Record<string, Uint8Array> = {};
  const walk = (relative: string) => {
    const entries = readdirSync(join(dir, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (isDevOnly(path)) continue;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files[path] = readFileSync(join(dir, path));
    }
  };
  walk('');
  return files;
}

function main() {
  rmSync(join(ROOT, 'dist', 'store.zip'), { force: true });
  const files = collectFiles(join(ROOT, 'dist', 'store'));
  const zip = zipSync(files);
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  writeFileSync(join(ROOT, 'dist', 'store.zip'), zip);
  console.log(
    `[zip] dist/store.zip: ${Object.keys(files).length} files, ${Math.round(zip.length / KB)} KB`,
  );
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof ZipError ? `[zip] ${error.message}` : error);
    process.exitCode = 1;
  }
}
