import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { probe, type ProbeFacts } from '../../src/page/probe.ts';
import { toast } from '../../src/page/ui.ts';
import { DB_NAME, INBOX_ID, PENDING_SAVE_MS } from '../../src/shared/constants.ts';
import { listNotes } from '../../src/shared/db.ts';
import { createNotebook } from '../../src/shared/db.write.ts';

vi.mock('../../src/sw/sync/runner.ts', () => ({ kick: vi.fn() }));
const host = vi.hoisted(() => ({
  clipboardRead: vi.fn<() => Promise<string>>(),
  clipboardWrite: vi.fn<(text: string) => Promise<void>>(),
  ensureOffscreen: vi.fn<() => Promise<void>>(),
}));
vi.mock('../../src/sw/offscreenHost.ts', () => host);

const { saveSelection } = await import('../../src/sw/save.ts');
const { onGrantPort, onPermissionsAdded, onPermissionsRemoved } =
  await import('../../src/sw/fallback.ts');

const TAB = { id: 7, url: 'https://x.org/paper.pdf', title: 'Paper', active: true };
const PDF: ProbeFacts = {
  hasFocus: true,
  selLen: 0,
  activeTag: 'BODY',
  isPassword: false,
  isCanvasLike: false,
  isPdf: true,
};
const CLIPBOARD_READ: chrome.permissions.Permissions = { permissions: ['clipboardRead'] };
const CANT_READ = "Can't read the selection here. Use right-click → Save to eazy-notes";

type Listener = (message?: unknown) => void;

function fakePort(senderUrl = 'chrome-extension://ext-id/popup.html') {
  const onMessage: Listener[] = [];
  const onDisconnect: Listener[] = [];
  const disconnect = vi.fn();
  return {
    disconnect,
    port: {
      sender: { id: 'ext-id', url: senderUrl },
      disconnect,
      onMessage: { addListener: (fn: Listener) => onMessage.push(fn) },
      onDisconnect: { addListener: (fn: Listener) => onDisconnect.push(fn) },
    } as unknown as chrome.runtime.Port,
    post: (message: unknown) => onMessage.forEach((fn) => fn(message)),
    close: () => onDisconnect.forEach((fn) => fn()),
  };
}

let session: Map<string, unknown>;
let localStore: Map<string, unknown>;
let toasts: string[];
let clipboard: string;
let tab: { id: number; url: string; title: string; active: boolean } | undefined;

/** Runs a save that stops at the missing permission, like a hotkey press on a PDF. */
async function saveWithoutPermission(): Promise<void> {
  await saveSelection(TAB as chrome.tabs.Tab);
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  const now = Date.now();
  await createNotebook({
    id: INBOX_ID,
    name: 'Inbox',
    nameKey: 'inbox',
    createdAt: now,
    lastUsedAt: now,
  });
  session = new Map();
  localStore = new Map([['google', { status: 'connected' }]]);
  toasts = [];
  clipboard = '';
  tab = { ...TAB };
  let granted = false;
  host.clipboardRead.mockImplementation(() => Promise.resolve(clipboard));
  host.clipboardWrite.mockResolvedValue();
  host.ensureOffscreen.mockResolvedValue();
  vi.stubGlobal('chrome', {
    permissions: {
      contains: () => Promise.resolve(granted),
      // Test hook: the user pressed Allow in Chrome's prompt.
      grant: () => {
        granted = true;
      },
    },
    extension: { isAllowedFileSchemeAccess: () => Promise.resolve(false) },
    runtime: {
      id: 'ext-id',
      getURL: () => 'chrome-extension://ext-id/',
      getPlatformInfo: () => Promise.resolve({ os: 'linux' }),
    },
    action: { setBadgeText: () => Promise.resolve(), openPopup: () => Promise.resolve() },
    tabs: {
      get: () => (tab ? Promise.resolve(tab) : Promise.reject(new Error('No tab with id'))),
    },
    scripting: {
      executeScript: (injection: { func?: unknown; args?: unknown[] }) => {
        if (injection.func === probe) return Promise.resolve([{ frameId: 0, result: PDF }]);
        if (injection.func === toast) toasts.push(String(injection.args?.[0]));
        return Promise.resolve([{ frameId: 0, result: undefined }]);
      },
    },
    storage: {
      local: {
        get: (key: string) =>
          Promise.resolve(localStore.has(key) ? { [key]: localStore.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) localStore.set(key, value);
          return Promise.resolve();
        },
      },
      session: {
        get: (key: string) => Promise.resolve(session.has(key) ? { [key]: session.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) session.set(key, value);
          return Promise.resolve();
        },
        remove: (key: string) => {
          session.delete(key);
          return Promise.resolve();
        },
      },
    },
  });
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      postMessage(): void {}
      close(): void {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function grantClipboard(): void {
  (chrome.permissions as unknown as { grant: () => void }).grant();
}

describe('hand-off start', () => {
  it('keeps the save, asks for the grant view and tells the user', async () => {
    await saveWithoutPermission();
    expect(session.get('pendingSave')).toMatchObject({ tabId: 7, mode: 'B', frameId: 0 });
    expect(session.get('popupIntent')).toMatchObject({ view: 'grant' });
    expect(toasts).toEqual([
      'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
    ]);
    expect(await listNotes()).toEqual([]);
  });
});

describe('Allow', () => {
  it('finishes the save after onAdded when the popup closed on the prompt', async () => {
    clipboard = 'Text copied in the PDF viewer';
    await saveWithoutPermission();
    const grant = fakePort();
    onGrantPort(grant.port);
    grant.post({ type: 'requesting' });
    grant.close();
    grantClipboard();
    await onPermissionsAdded(CLIPBOARD_READ);
    expect((await listNotes())[0]).toMatchObject({ plain: 'Text copied in the PDF viewer' });
    expect(toasts[1]).toMatch(/^Added to Inbox notes/);
    expect(session.has('pendingSave')).toBe(false);
  });

  it('ignores a grant for another permission', async () => {
    await saveWithoutPermission();
    await onPermissionsAdded({ permissions: ['tabs'] });
    expect(session.has('pendingSave')).toBe(true);
    expect(await listNotes()).toEqual([]);
  });

  it('drops a save older than 60 seconds without a toast', async () => {
    clipboard = 'too late';
    await saveWithoutPermission();
    session.set('pendingSave', {
      ...(session.get('pendingSave') as object),
      at: Date.now() - PENDING_SAVE_MS,
    });
    grantClipboard();
    await onPermissionsAdded(CLIPBOARD_READ);
    expect(await listNotes()).toEqual([]);
    expect(toasts).toEqual([
      'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
    ]);
  });

  it('drops the save when its tab is no longer active', async () => {
    clipboard = 'elsewhere';
    await saveWithoutPermission();
    if (tab) tab.active = false;
    grantClipboard();
    await onPermissionsAdded(CLIPBOARD_READ);
    expect(await listNotes()).toEqual([]);
    expect(session.has('pendingSave')).toBe(false);
  });

  it('drops the save when its tab was closed', async () => {
    clipboard = 'gone';
    await saveWithoutPermission();
    tab = undefined;
    grantClipboard();
    await onPermissionsAdded(CLIPBOARD_READ);
    expect(await listNotes()).toEqual([]);
  });
});

describe('Not now, denial and expiry', () => {
  it('Not now toasts once in the saving tab and clears the save', async () => {
    await saveWithoutPermission();
    const grant = fakePort();
    onGrantPort(grant.port);
    grant.post({ type: 'denied' });
    grant.close();
    await vi.waitFor(() =>
      expect(toasts).toEqual([
        'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
        CANT_READ,
      ]),
    );
    expect(session.has('pendingSave')).toBe(false);
  });

  it('Not now leaves the switch alone, so the next fallback hotkey prompts again', async () => {
    await saveWithoutPermission();
    const grant = fakePort();
    onGrantPort(grant.port);
    grant.post({ type: 'denied' });
    grant.close();
    await vi.waitFor(() => expect(toasts).toContain(CANT_READ));
    expect(localStore.has('fallbackEnabled')).toBe(false);
    await saveWithoutPermission();
    expect(session.get('pendingSave')).toMatchObject({ tabId: 7 });
    expect(session.get('popupIntent')).toMatchObject({ view: 'grant' });
    expect(toasts.at(-1)).toBe(
      'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
    );
  });

  it('a popup closed before Allow counts as Not now', async () => {
    await saveWithoutPermission();
    const grant = fakePort();
    onGrantPort(grant.port);
    grant.close();
    await vi.waitFor(() =>
      expect(toasts).toEqual([
        'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
        CANT_READ,
      ]),
    );
    expect(session.has('pendingSave')).toBe(false);
  });

  it('keeps waiting after Allow, then toasts and clears at 60 seconds', async () => {
    await saveWithoutPermission();
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const grant = fakePort();
    onGrantPort(grant.port);
    grant.post({ type: 'requesting' });
    grant.close();
    await vi.advanceTimersByTimeAsync(PENDING_SAVE_MS - 1000);
    expect(toasts).toEqual([
      'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
    ]);
    expect(session.has('pendingSave')).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(toasts).toEqual([
      'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
      CANT_READ,
    ]);
    expect(session.has('pendingSave')).toBe(false);
  });

  it('expiry stays silent when onAdded already finished the save', async () => {
    clipboard = 'saved in time';
    await saveWithoutPermission();
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const grant = fakePort();
    onGrantPort(grant.port);
    grant.post({ type: 'requesting' });
    grant.close();
    grantClipboard();
    await onPermissionsAdded(CLIPBOARD_READ);
    await vi.advanceTimersByTimeAsync(PENDING_SAVE_MS);
    expect(toasts.filter((line) => line === CANT_READ)).toEqual([]);
    expect(await listNotes()).toHaveLength(1);
  });
});

describe('copy fallback switch', () => {
  it('turned off: the hotkey shows the cannot-read toast with no prompt and no read', async () => {
    localStore.set('fallbackEnabled', false);
    await saveWithoutPermission();
    expect(toasts).toEqual([CANT_READ]);
    expect(session.has('pendingSave')).toBe(false);
    expect(host.clipboardRead).not.toHaveBeenCalled();
  });

  it('records a removed clipboardRead as off, and ignores other permissions', async () => {
    await onPermissionsRemoved({ permissions: ['tabs'] });
    expect(localStore.has('fallbackEnabled')).toBe(false);
    await onPermissionsRemoved(CLIPBOARD_READ);
    expect(localStore.get('fallbackEnabled')).toBe(false);
  });

  it('records a granted clipboardRead as on', async () => {
    await onPermissionsAdded(CLIPBOARD_READ);
    expect(localStore.get('fallbackEnabled')).toBe(true);
  });
});

describe('grant port sender', () => {
  it('disconnects a port that is not from an extension page', async () => {
    await saveWithoutPermission();
    const grant = fakePort('https://evil.example/');
    onGrantPort(grant.port);
    expect(grant.disconnect).toHaveBeenCalledOnce();
    grant.post({ type: 'denied' });
    expect(session.has('pendingSave')).toBe(true);
  });
});
