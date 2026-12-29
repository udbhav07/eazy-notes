import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from '../../scripts/build.ts';

const PRIVACY_POLICY_URL = 'https://example.test/privacy';
const SUPPORT_URL = 'https://example.test/issues';

// Google API and OAuth hosts the extension calls, plus the Google pages the user opens from it.
const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'www.googleapis.com',
  'docs.googleapis.com',
  'oauth2.googleapis.com',
  'drive.google.com',
  'docs.google.com',
  // Compared against (extension origin checks), never fetched.
  'chromewebstore.google.com',
  'chrome.google.com',
  // The SVG namespace name for the popup's icons, never fetched.
  'www.w3.org',
  // The developer's site: a footer link the user opens, never fetched.
  'udbhavsai.com',
  new URL(PRIVACY_POLICY_URL).hostname,
  new URL(SUPPORT_URL).hostname,
]);

const URL_PATTERN = /\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi;
const BARE_DOMAIN_PATTERN = /\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|co|ai|me|so|xyz)\b/gi;
const OAUTH_CLIENT_HOST = /(^|\.)apps\.googleusercontent\.com$/;

/** Hostnames in `source` (full URLs and bare domains) that are not on the allowlist. */
function findUnknownHosts(source: string): string[] {
  const hosts = [
    ...[...source.matchAll(URL_PATTERN)].map((match) => match[1]!),
    ...(source.match(BARE_DOMAIN_PATTERN) ?? []),
  ].map((host) => host.toLowerCase());
  return [...new Set(hosts)].filter(
    (host) => !ALLOWED_HOSTS.has(host) && !OAUTH_CLIENT_HOST.test(host),
  );
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (/\.(js|html|json)$/.test(entry.name)) yield path;
  }
}

let outDir: string;
let files: string[];

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'eazy-hosts-'));
  await build({
    srcDir: resolve(import.meta.dirname, '../../src'),
    outDir,
    target: 'store',
    config: {
      OAUTH_CLIENT_ID: 'client.apps.googleusercontent.com',
      PRIVACY_POLICY_URL,
      SUPPORT_URL,
    },
  });
  files = [...walk(outDir)];
}, 60_000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

describe('findUnknownHosts', () => {
  it('flags a bare domain', () => {
    expect(findUnknownHosts('"tracker.io"')).toEqual(['tracker.io']);
  });

  it('accepts the OAuth client id host', () => {
    expect(findUnknownHosts('"123-abc.apps.googleusercontent.com"')).toEqual([]);
  });

  it('flags a host that is not allowed', () => {
    expect(findUnknownHosts('fetch("https://tracker.example/x?a=1")')).toEqual(['tracker.example']);
  });

  it('accepts allowed hosts and ignores case', () => {
    expect(
      findUnknownHosts('"https://WWW.googleapis.com/drive" "https://example.test/privacy"'),
    ).toEqual([]);
  });
});

describe('built store bundle', () => {
  it('contains files to scan', () => {
    expect(files.some((file) => file.endsWith('sw.js'))).toBe(true);
  });

  it('references only Google, the privacy policy and the support hosts', () => {
    const unknown = files.flatMap((file) =>
      findUnknownHosts(readFileSync(file, 'utf8')).map((host) => `${file}: ${host}`),
    );
    expect(unknown).toEqual([]);
  });
});
