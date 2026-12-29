import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { local, session } from '../../../src/shared/storage.ts';

function fakeArea(): chrome.storage.StorageArea {
  const data = new Map<string, unknown>();
  return {
    get: (key: string) => Promise.resolve(data.has(key) ? { [key]: data.get(key) } : {}),
    set: (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) data.set(key, value);
      return Promise.resolve();
    },
    remove: (key: string) => {
      data.delete(key);
      return Promise.resolve();
    },
  } as unknown as chrome.storage.StorageArea;
}

describe('storage accessors', () => {
  beforeEach(() => {
    vi.stubGlobal('chrome', { storage: { local: fakeArea(), session: fakeArea() } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads undefined for a key that was never set', async () => {
    expect(await local.activeNotebookId.get()).toBeUndefined();
  });

  it('round-trips a value and removes it', async () => {
    await local.google.set({ status: 'connected', email: 'a@example.com' });
    expect(await local.google.get()).toEqual({ status: 'connected', email: 'a@example.com' });
    await local.google.remove();
    expect(await local.google.get()).toBeUndefined();
  });

  it('keeps local and session keys in their own areas', async () => {
    await session.lastFallbackHash.set('abc');
    expect(await session.lastFallbackHash.get()).toBe('abc');
    expect(await chrome.storage.local.get('lastFallbackHash')).toEqual({});
  });

  it('has an accessor for every key in Architecture §5.3 and §5.4', () => {
    expect(Object.keys(local).sort()).toEqual(
      [
        'activeNotebookId',
        'docCache',
        'errorLog',
        'fallbackEnabled',
        'google',
        'lastExportAt',
        'listFilter',
        'notices',
        'pendingAlerts',
        'settingsVersion',
      ].sort(),
    );
    expect(Object.keys(session).sort()).toEqual(
      [
        'lastFallbackHash',
        'listSnapshot',
        'notConnectedBadge',
        'pendingExports',
        'pendingSave',
        'popupIntent',
      ].sort(),
    );
  });
});
