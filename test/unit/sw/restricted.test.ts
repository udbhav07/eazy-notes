import { describe, expect, it } from 'vitest';
import { restricted } from '../../../src/sw/restricted.ts';

describe('restricted', () => {
  it.each([
    ['chrome://settings', true],
    ['chrome://newtab/', true],
    ['chrome-extension://abcdefghijklmnop/popup.html', true],
    ['edge://settings', true],
    ['about:blank', true],
    ['view-source:https://example.com/', true],
    ['chrome-untrusted://print/', true],
    ['devtools://devtools/bundled/inspector.html', true],
    ['chrome-search://local-ntp/local-ntp.html', true],
    ['https://chromewebstore.google.com/detail/x/abc', true],
    ['https://chrome.google.com/webstore', true],
    ['https://chrome.google.com/webstore/detail/x/abc', true],
    ['https://chrome.google.com/webstoreish', false],
    ['https://chrome.google.com/', false],
    ['https://example.com/', false],
    ['http://example.com/chrome://', false],
    ['https://docs.google.com/document/d/x/edit', false],
    ['https://example.com/file.pdf', false], // PDFs go through the probe (decide → fallback B)
    ['', false],
    ['not a url', false],
  ])('%j → %s', (url, expected) => {
    expect(restricted(url, false)).toBe(expected);
  });

  it.each([
    [false, true],
    [true, false],
  ])('file: with fileAccess=%s → %s', (fileAccess, expected) => {
    expect(restricted('file:///home/me/notes.html', fileAccess)).toBe(expected);
  });
});
