import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZipError, collectFiles } from '../../../scripts/zip.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eazy-zip-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('collectFiles', () => {
  it('throws when the build output is missing', () => {
    expect(() => collectFiles(join(dir, 'store'))).toThrow(ZipError);
  });

  it('throws when the folder has no manifest.json', () => {
    writeFileSync(join(dir, 'sw.js'), 'x');
    expect(() => collectFiles(dir)).toThrow(/manifest\.json/);
  });

  it('keys files by relative path with manifest.json at the root and skips source maps and dotfiles', () => {
    writeFileSync(join(dir, 'manifest.json'), '{}');
    writeFileSync(join(dir, 'sw.js'), 'x');
    writeFileSync(join(dir, 'sw.js.map'), 'map');
    writeFileSync(join(dir, '.DS_Store'), 'junk');
    mkdirSync(join(dir, 'icons'));
    writeFileSync(join(dir, 'icons', 'icon-16.png'), 'png');
    expect(Object.keys(collectFiles(dir)).sort()).toEqual([
      'icons/icon-16.png',
      'manifest.json',
      'sw.js',
    ]);
  });
});
