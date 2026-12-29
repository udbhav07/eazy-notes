import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, INBOX_ID } from '../../../src/shared/constants.ts';
import { getNotebook, listNotebooks } from '../../../src/shared/db.ts';
import { createNotebook } from '../../../src/shared/db.write.ts';

const services = vi.hoisted(() => ({
  sweep: vi.fn(),
  checkAccount: vi.fn(),
  kick: vi.fn(),
}));
vi.mock('../../../src/sw/notebooks.ts', () => ({ sweep: services.sweep }));
vi.mock('../../../src/sw/google/auth.ts', () => ({ checkAccount: services.checkAccount }));
vi.mock('../../../src/sw/sync/runner.ts', () => ({ kick: services.kick }));

const { ensureInbox, migrateSettings, onInstalled, onStartup, SETTINGS_VERSION } =
  await import('../../../src/sw/install.ts');
const { SAVE_MENU_ID } = await import('../../../src/sw/menu.ts');

const UPDATE = { reason: 'update' } as chrome.runtime.InstalledDetails;
const INSTALL = { reason: 'install' } as chrome.runtime.InstalledDetails;

type MenuProps = chrome.contextMenus.CreateProperties;

let menus: Map<string, MenuProps>;
let storage: Map<string, unknown>;
let lastError: { message: string } | undefined;

function fakeChrome(): unknown {
  return {
    runtime: {
      get lastError() {
        return lastError;
      },
      getURL: (path: string) => `chrome-extension://id/${path}`,
    },
    tabs: { create: vi.fn(() => Promise.resolve()) },
    contextMenus: {
      removeAll: vi.fn(() => {
        menus.clear();
        return Promise.resolve();
      }),
      // Mirrors Chrome: a duplicate id reports runtime.lastError in the callback.
      create: vi.fn((props: MenuProps, callback: () => void) => {
        const id = String(props.id);
        lastError = menus.has(id)
          ? { message: `Cannot create item with duplicate id ${id}` }
          : undefined;
        if (!lastError) menus.set(id, props);
        callback();
        lastError = undefined;
      }),
    },
    storage: {
      local: {
        get: (key: string) => Promise.resolve(storage.has(key) ? { [key]: storage.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) storage.set(key, value);
          return Promise.resolve();
        },
      },
    },
  };
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  menus = new Map();
  storage = new Map();
  lastError = undefined;
  vi.stubGlobal('chrome', fakeChrome());
  for (const service of Object.values(services)) {
    service.mockReset();
    service.mockResolvedValue(undefined);
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('onInstalled', () => {
  it('opens the welcome tab on install only', async () => {
    await onInstalled(UPDATE);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    await onInstalled(INSTALL);
    expect(chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({
      url: 'chrome-extension://id/welcome.html',
    });
  });

  it('creates the save menu for selections only', async () => {
    await onInstalled(UPDATE);
    expect([...menus.values()]).toEqual([
      { id: SAVE_MENU_ID, title: 'Save to eazy-notes', contexts: ['selection'] },
    ]);
  });

  it('adds a "Save to ▸" item per notebook once there are two, Inbox first, active one marked', async () => {
    await onInstalled(UPDATE);
    await createNotebook({ id: 'w', name: 'Work', nameKey: 'work', createdAt: 1, lastUsedAt: 1 });
    await createNotebook({ id: 'a', name: 'Art', nameKey: 'art', createdAt: 1, lastUsedAt: 1 });
    storage.set('activeNotebookId', 'w');
    await onInstalled(UPDATE);
    expect([...menus.values()]).toEqual([
      { id: SAVE_MENU_ID, title: 'Save to eazy-notes', contexts: ['selection'] },
      {
        id: `save-to:${INBOX_ID}`,
        parentId: SAVE_MENU_ID,
        title: 'Inbox',
        contexts: ['selection'],
      },
      { id: 'save-to:a', parentId: SAVE_MENU_ID, title: 'Art', contexts: ['selection'] },
      { id: 'save-to:w', parentId: SAVE_MENU_ID, title: 'Work (current)', contexts: ['selection'] },
    ]);
  });

  it('raises no duplicate-menu error when run again (reload or update)', async () => {
    await onInstalled(UPDATE);
    await expect(onInstalled(UPDATE)).resolves.toBeUndefined();
    expect(menus.size).toBe(1);
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(2);
  });

  it('reports a menu creation error instead of hiding it', async () => {
    menus.set(SAVE_MENU_ID, { id: SAVE_MENU_ID, title: 'old' });
    vi.mocked(chrome.contextMenus.removeAll).mockResolvedValueOnce(undefined);
    await expect(onInstalled(UPDATE)).rejects.toThrow('duplicate id');
  });

  it('still creates Inbox when the menu fails', async () => {
    vi.mocked(chrome.contextMenus.removeAll).mockRejectedValueOnce(new Error('menus broken'));
    await expect(onInstalled(UPDATE)).rejects.toThrow('menus broken');
    expect(await getNotebook(INBOX_ID)).toBeDefined();
    expect(storage.get('activeNotebookId')).toBe(INBOX_ID);
  });

  it('creates Inbox once and makes it active', async () => {
    await onInstalled(UPDATE);
    await onInstalled(UPDATE);
    expect(await listNotebooks()).toEqual([
      expect.objectContaining({ id: INBOX_ID, name: 'Inbox', nameKey: 'inbox' }),
    ]);
    expect(storage.get('activeNotebookId')).toBe(INBOX_ID);
  });
});

describe('settingsVersion', () => {
  it('stamps a fresh install with the current version', async () => {
    await onInstalled(INSTALL);
    expect(storage.get('settingsVersion')).toBe(SETTINGS_VERSION);
  });

  it('upgrades an update from a release that stored no version, keeping other settings', async () => {
    storage.set('activeNotebookId', 'react');
    await onInstalled(UPDATE);
    expect(storage.get('settingsVersion')).toBe(SETTINGS_VERSION);
    expect(storage.get('activeNotebookId')).toBe('react');
  });

  it('leaves an up-to-date version alone', async () => {
    storage.set('settingsVersion', SETTINGS_VERSION);
    await migrateSettings();
    expect(storage.get('settingsVersion')).toBe(SETTINGS_VERSION);
  });
});

describe('settingsVersion failure', () => {
  it('still sets everything else up and reports the failure', async () => {
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the real set() overload returns a promise
    vi.spyOn(chrome.storage.local, 'set').mockImplementation((items: Record<string, unknown>) => {
      if ('settingsVersion' in items) return Promise.reject(new Error('version write failed'));
      for (const [key, value] of Object.entries(items)) storage.set(key, value);
      return Promise.resolve();
    });
    await expect(onInstalled(INSTALL)).rejects.toThrow('version write failed');
    expect(await getNotebook(INBOX_ID)).toBeDefined();
    expect(storage.get('activeNotebookId')).toBe(INBOX_ID);
    expect(menus.has(SAVE_MENU_ID)).toBe(true);
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
  });
});

describe('ensureInbox', () => {
  it('keeps an existing active notebook', async () => {
    storage.set('activeNotebookId', 'react');
    await ensureInbox(1000);
    expect(storage.get('activeNotebookId')).toBe('react');
    expect((await getNotebook(INBOX_ID))?.createdAt).toBe(1000);
  });

  it('keeps an existing Inbox untouched', async () => {
    await ensureInbox(1000);
    await ensureInbox(2000);
    expect((await getNotebook(INBOX_ID))?.lastUsedAt).toBe(1000);
  });
});

describe('onStartup', () => {
  it('sweeps, checks the account and kicks sync', async () => {
    await onStartup();
    expect(services.sweep).toHaveBeenCalledOnce();
    expect(services.checkAccount).toHaveBeenCalledOnce();
    expect(services.kick).toHaveBeenCalledOnce();
  });
});
