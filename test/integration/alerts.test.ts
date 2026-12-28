import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, DB_VERSION } from '../../src/shared/constants.ts';
import { openDb } from '../../src/shared/db.ts';
import { text } from '../../src/shared/copy.ts';
import {
  alertDriveFull,
  alertSyncFailed,
  clearDriveFullAlert,
  getDebugInfo,
  onNotificationClicked,
} from '../../src/sw/alerts.ts';

let store: Map<string, unknown>;
const create = vi.fn(() => Promise.resolve());
const clear = vi.fn(() => Promise.resolve());
const setBadgeText = vi.fn(() => Promise.resolve());
const tabsCreate = vi.fn(() => Promise.resolve());
const openPopup = vi.fn(() => Promise.resolve());

beforeEach(async () => {
  await deleteDB(DB_NAME);
  store = new Map();
  for (const mock of [create, clear, setBadgeText, openPopup, tabsCreate]) mock.mockClear();
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: (key: string) => Promise.resolve(store.has(key) ? { [key]: store.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store.set(k, v);
          return Promise.resolve();
        },
        remove: (key: string) => {
          store.delete(key);
          return Promise.resolve();
        },
      },
    },
    notifications: { create, clear },
    action: { setBadgeText, openPopup },
    tabs: { create: tabsCreate },
    runtime: {
      getURL: (path: string) => `chrome-extension://id/${path}`,
      getManifest: () => ({ version: '1.2.3' }),
      getPlatformInfo: () => Promise.resolve({ os: 'linux' }),
    },
  });
});

describe('sync alerts', () => {
  it('notifies, badges and records a sync failure with fixed text', async () => {
    await alertSyncFailed(2);
    expect(create).toHaveBeenCalledWith('sync-failed', {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: 'eazy-notes',
      message: "2 notes didn't sync. Open eazy-notes to retry.",
    });
    expect(setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(store.get('pendingAlerts')).toEqual({ syncFailed: 2 });
  });

  it('reuses the same id so a new failure replaces the old notification', async () => {
    await alertSyncFailed(1);
    await alertSyncFailed(3);
    expect(create.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      'sync-failed',
      'sync-failed',
    ]);
    expect(store.get('pendingAlerts')).toEqual({ syncFailed: 3 });
  });

  it('alerts for Drive full without the app-name prefix, keeping a pending sync failure', async () => {
    await alertSyncFailed(1);
    await alertDriveFull();
    const [id, options] = create.mock.calls[1] as unknown as [string, { message: string }];
    expect(id).toBe('drive-full');
    expect(options.message).toBe(text.driveFullAlert);
    expect(options.message.startsWith('eazy-notes:')).toBe(false);
    expect(store.get('pendingAlerts')).toEqual({ syncFailed: 1, driveFull: true });
  });

  it('clears the Drive-full notification and flag when the pause ends', async () => {
    await alertDriveFull();
    await clearDriveFullAlert();
    expect(clear).toHaveBeenCalledWith('drive-full');
    expect((store.get('pendingAlerts') as { driveFull?: true }).driveFull).toBeUndefined();
  });

  it('opens the popup on click and ignores unknown ids', async () => {
    await onNotificationClicked('other');
    expect(openPopup).not.toHaveBeenCalled();
    await onNotificationClicked('sync-failed');
    expect(clear).toHaveBeenCalledWith('sync-failed');
    expect(openPopup).toHaveBeenCalledOnce();
  });

  it('opens the list in a tab when openPopup is refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    openPopup.mockRejectedValueOnce(new Error('no gesture'));
    await onNotificationClicked('drive-full');
    expect(tabsCreate).toHaveBeenCalledWith({ url: 'chrome-extension://id/popup.html' });
  });

  it('still badges and records the alert when the notification fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    create.mockRejectedValueOnce(new Error('icon'));
    await expect(alertSyncFailed(1)).resolves.toBeUndefined();
    expect(setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(store.get('pendingAlerts')).toEqual({ syncFailed: 1 });
  });
});

describe('getDebugInfo', () => {
  it('reports counts and status and leaks no content, titles, URLs or tokens', async () => {
    store.set('google', {
      status: 'connected',
      email: 'me@example.com',
      folderId: 'folder-secret',
      pausedReason: 'driveFull',
    });
    store.set('errorLog', [
      { at: 1, opKind: 'append', errorClass: 'permanent', code: 'google-drive-full' },
    ]);
    const db = await openDb();
    await db.add('queue', {
      kind: 'append',
      noteId: 'n1',
      notebookId: 'SECRET-NOTEBOOK',
      status: 'failed',
      attempts: 0,
      createdAt: 1,
    } as never);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/127.0.6533.88 Safari/537.36' });
    const info = await getDebugInfo();
    expect(info).toMatchObject({
      version: '1.2.3',
      chromeVersion: '127.0.6533.88',
      os: 'linux',
      googleStatus: 'connected',
      pausedReason: 'driveFull',
      queue: { ready: 0, running: 0, waiting: 0, failed: 1 },
      schemaVersion: DB_VERSION,
    });
    expect(info.errorLog).toHaveLength(1);
    const json = JSON.stringify(info);
    for (const secret of ['me@example.com', 'folder-secret', 'SECRET-NOTEBOOK', 'n1']) {
      expect(json).not.toContain(secret);
    }
  });
});
