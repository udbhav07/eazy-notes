import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { probe, type ProbeFacts } from '../../src/page/probe.ts';
import { toast } from '../../src/page/ui.ts';
import { DB_NAME, INBOX_ID } from '../../src/shared/constants.ts';
import { listNotes } from '../../src/shared/db.ts';
import { createNotebook } from '../../src/shared/db.write.ts';

vi.mock('../../src/sw/sync/runner.ts', () => ({ kick: vi.fn() }));
const host = vi.hoisted(() => ({
  clipboardRead: vi.fn<() => Promise<string>>(),
  clipboardWrite: vi.fn<(text: string) => Promise<void>>(),
  ensureOffscreen: vi.fn<() => Promise<void>>(),
}));
vi.mock('../../src/sw/offscreenHost.ts', () => host);

const { saveFromMenu, saveSelection } = await import('../../src/sw/save.ts');

const TAB = { id: 7, url: 'https://x.org/paper.pdf', title: 'Paper' } as chrome.tabs.Tab;
const PDF: ProbeFacts = {
  hasFocus: true,
  selLen: 0,
  activeTag: 'BODY',
  isPassword: false,
  isCanvasLike: false,
  isPdf: true,
};
const CANVAS: ProbeFacts = { ...PDF, activeTag: 'CANVAS', isPdf: false, isCanvasLike: true };

let facts: ProbeFacts | undefined;
let clipboard: string;
let pageCopies: string | undefined;
let os: string;
let session: Map<string, unknown>;
let toasts: string[];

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
  facts = PDF;
  clipboard = '';
  pageCopies = undefined;
  os = 'linux';
  session = new Map();
  toasts = [];
  host.clipboardRead.mockImplementation(() => Promise.resolve(clipboard));
  host.clipboardWrite.mockImplementation((value) => {
    clipboard = value;
    return Promise.resolve();
  });
  host.ensureOffscreen.mockResolvedValue();
  vi.stubGlobal('chrome', {
    permissions: { contains: () => Promise.resolve(true) },
    extension: { isAllowedFileSchemeAccess: () => Promise.resolve(false) },
    runtime: { getPlatformInfo: () => Promise.resolve({ os }) },
    action: { setBadgeText: () => Promise.resolve() },
    scripting: {
      executeScript: (injection: { func?: unknown; args?: unknown[]; files?: string[] }) => {
        if (injection.func === probe) {
          return facts
            ? Promise.resolve([{ frameId: 0, result: facts }])
            : Promise.reject(new Error('Cannot access contents of the page'));
        }
        if (injection.func === toast) {
          toasts.push(String(injection.args?.[0]));
        } else if (injection.func && pageCopies !== undefined) {
          clipboard = pageCopies;
        }
        return Promise.resolve([{ frameId: 0, result: undefined }]);
      },
    },
    storage: {
      local: {
        get: (key: string) =>
          Promise.resolve(key === 'google' ? { google: { status: 'connected' } } : {}),
        set: () => Promise.resolve(),
      },
      session: {
        get: (key: string) => Promise.resolve(session.has(key) ? { [key]: session.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) session.set(key, value);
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
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('fallback save', () => {
  it('mode B saves what the user copied and shows its first words', async () => {
    clipboard = 'Attention is all you need, said the authors of the paper';
    await saveSelection(TAB);
    expect((await listNotes())[0]).toMatchObject({
      plain: 'Attention is all you need, said the authors of the paper',
      url: TAB.url,
    });
    expect(toasts[0]).toMatch(/^Added to Inbox notes: "Attention is all…"$/);
  });

  it('mode B refuses a second save of the same copy and names the platform key', async () => {
    clipboard = 'same text';
    await saveSelection(TAB);
    await saveSelection(TAB);
    expect(await listNotes()).toHaveLength(1);
    expect(toasts[1]).toBe(
      'This page hides selected text from extensions. To save it, press Ctrl+C to copy it, then press the save shortcut again. Or right-click → Save to eazy-notes.',
    );
    os = 'mac';
    await saveSelection(TAB);
    expect(toasts[2]).toBe(
      'This page hides selected text from extensions. To save it, press ⌘C to copy it, then press the save shortcut again. Or right-click → Save to eazy-notes.',
    );
  });

  it('mode B says "Nothing selected" for a whitespace-only copy and keeps no hash', async () => {
    clipboard = '  \n ';
    await saveSelection(TAB);
    expect(toasts).toEqual([
      'Nothing selected. Highlight some text first, then press the shortcut.',
    ]);
    expect(session.has('lastFallbackHash')).toBe(false);
  });

  it('mode A saves the page copy, restores an image-time empty clipboard and shows a preview', async () => {
    facts = CANVAS;
    pageCopies = 'from the canvas';
    await saveSelection({ ...TAB, url: 'https://docs.google.com/document/d/1/edit' });
    expect((await listNotes())[0]?.plain).toBe('from the canvas');
    expect(clipboard).toBe('');
    expect(toasts[0]).toBe('Added to Inbox notes: "from the canvas"');
  });

  it('mode A may save the same text twice', async () => {
    facts = CANVAS;
    pageCopies = 'again';
    await saveSelection(TAB);
    await saveSelection(TAB);
    expect(await listNotes()).toHaveLength(2);
  });

  it('mode A reports a page that did not copy and leaves the clipboard as it was', async () => {
    facts = CANVAS;
    clipboard = 'mine';
    await saveSelection(TAB);
    expect(await listNotes()).toEqual([]);
    expect(toasts).toEqual([
      'This page hides selected text from extensions. To save it, press Ctrl+C to copy it, then press the save shortcut again. Or right-click → Save to eazy-notes.',
    ]);
    expect(clipboard).toBe('mine');
  });

  it('never reads the clipboard for a right-click save', async () => {
    await saveFromMenu(
      { frameId: 0, selectionText: 'chosen' } as chrome.contextMenus.OnClickData,
      TAB,
    );
    expect(host.clipboardRead).not.toHaveBeenCalled();
    expect((await listNotes())[0]?.plain).toBe('chosen');
  });

  it('mode B saves the copied text when injection fails on a known page', async () => {
    facts = undefined;
    clipboard = 'copied where scripts cannot run';
    await saveSelection({ ...TAB, url: 'https://example.com/viewer' });
    expect((await listNotes())[0]?.plain).toBe('copied where scripts cannot run');
  });

  it('reads no clipboard when injection fails and the tab has no URL', async () => {
    facts = undefined;
    clipboard = 'must stay unread';
    await saveSelection({ id: 7 } as chrome.tabs.Tab);
    expect(host.clipboardRead).not.toHaveBeenCalled();
    expect(await listNotes()).toEqual([]);
  });
});
