import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureResult } from '../../../src/page/capture.ts';
import { probe, type ProbeFacts } from '../../../src/page/probe.ts';
import { toast } from '../../../src/page/ui.ts';
import { DB_NAME, ERROR_TOAST_MS, INBOX_ID } from '../../../src/shared/constants.ts';
import { errorMessage } from '../../../src/shared/copy.ts';
import { getQueueHead, listNotes } from '../../../src/shared/db.ts';
import { createNotebook } from '../../../src/shared/db.write.ts';
import type { Notebook } from '../../../src/shared/types.ts';

const runner = vi.hoisted(() => ({ kick: vi.fn() }));
vi.mock('../../../src/sw/sync/runner.ts', () => runner);
const menu = vi.hoisted(() => ({ refreshSaveMenuLater: vi.fn() }));
vi.mock('../../../src/sw/menu.ts', () => menu);

const { announceSaved, decide, saveFromMenu, saveSelection } =
  await import('../../../src/sw/save.ts');
type FrameFacts = Parameters<typeof decide>[0][number];

const NO_FACTS: ProbeFacts = {
  hasFocus: false,
  selLen: 0,
  activeTag: 'BODY',
  isPassword: false,
  isCanvasLike: false,
  isPdf: false,
};
const frame = (frameId: number, facts: Partial<ProbeFacts> = {}): FrameFacts => ({
  ...NO_FACTS,
  ...facts,
  frameId,
});

describe('decide', () => {
  it.each<[string, FrameFacts[], ReturnType<typeof decide>]>([
    ['selection in the top frame', [frame(0, { hasFocus: true, selLen: 5 })], capture(0)],
    [
      'focused child wins over a stale top selection (ancestors report focus too)',
      [frame(0, { hasFocus: true, selLen: 3 }), frame(4, { hasFocus: true, selLen: 2 })],
      capture(4),
    ],
    [
      'focused frame wins over an unfocused frame with a selection',
      [frame(0, { hasFocus: true, selLen: 3 }), frame(4, { selLen: 2 })],
      capture(0),
    ],
    [
      'unfocused same-origin frame with the only selection',
      [frame(0, { hasFocus: true, activeTag: 'IFRAME' }), frame(2, { selLen: 9 })],
      capture(2),
    ],
    ['nothing selected anywhere', [frame(0, { hasFocus: true })], { kind: 'nothing-selected' }],
    [
      'focused password field',
      [frame(0, { hasFocus: true, activeTag: 'INPUT', isPassword: true })],
      { kind: 'nothing-selected' },
    ],
    [
      'PDF viewer (injection works but sees no selection, R-18)',
      [frame(0, { hasFocus: true, activeTag: 'BODY', isPdf: true })],
      fallback('B', 0),
    ],
    [
      'Docs: focused about:blank child despite the top frame reporting IFRAME (R-8)',
      [
        frame(0, { hasFocus: true, activeTag: 'IFRAME' }),
        frame(7, { hasFocus: true, activeTag: 'DIV', isCanvasLike: true }),
      ],
      fallback('A', 7),
    ],
    [
      'nested frames: the canvas-like frame among the focused ones',
      [
        frame(0, { hasFocus: true, activeTag: 'IFRAME' }),
        frame(3, { hasFocus: true, activeTag: 'IFRAME' }),
        frame(8, { hasFocus: true, activeTag: 'CANVAS', isCanvasLike: true }),
      ],
      fallback('A', 8),
    ],
    [
      'focused child frame that is not canvas-like',
      [
        frame(0, { hasFocus: true, activeTag: 'IFRAME' }),
        frame(7, { hasFocus: true, activeTag: 'BODY' }),
      ],
      { kind: 'nothing-selected' },
    ],
    [
      'cross-site frame: top frame focuses an IFRAME and no reached frame has focus',
      [frame(0, { hasFocus: true, activeTag: 'IFRAME' })],
      fallback('B', 0),
    ],
    ['focused EMBED', [frame(0, { hasFocus: true, activeTag: 'EMBED' })], fallback('B', 0)],
    ['focused OBJECT', [frame(0, { hasFocus: true, activeTag: 'OBJECT' })], fallback('B', 0)],
    [
      'canvas app in the top frame',
      [frame(0, { hasFocus: true, activeTag: 'CANVAS', isCanvasLike: true })],
      fallback('A', 0),
    ],
    [
      'empty contenteditable on a normal page (Gmail, Notion)',
      [frame(0, { hasFocus: true, activeTag: 'DIV' })],
      { kind: 'nothing-selected' },
    ],
    ['no frame reported back', [], { kind: 'nothing-selected' }],
  ])('%s', (_name, frames, expected) => {
    expect(decide(frames)).toEqual(expected);
  });

  it('a selection wins over a PDF flag and a focused password field', () => {
    const frames = [frame(0, { isPdf: true }), frame(3, { hasFocus: true, isPassword: true })];
    expect(decide([...frames, frame(5, { selLen: 1 })])).toEqual(capture(5));
  });

  it('a password field without focus does not block the canvas rule', () => {
    const frames = [frame(0, { isPassword: true, activeTag: 'CANVAS', isCanvasLike: true })];
    expect(decide(frames)).toEqual(fallback('A', 0));
  });
});

function capture(frameId: number): ReturnType<typeof decide> {
  return { kind: 'capture', frameId };
}
function fallback(mode: 'A' | 'B', frameId: number): ReturnType<typeof decide> {
  return { kind: 'fallback', mode, frameId };
}

// --- Pipeline -------------------------------------------------------------------------------

const TAB_ID = 7;
const TAB = { id: TAB_ID, url: 'https://example.com/a', title: 'Example' } as chrome.tabs.Tab;
const T0 = 1_700_000_000_000;

type Injection = {
  target: chrome.scripting.InjectionTarget;
  files?: string[];
  func?: unknown;
  args?: unknown[];
};

let storage: Map<string, unknown>;
let probeFrames: FrameFacts[];
let captured: CaptureResult | undefined;
let probeFails: boolean;
let captureFails: boolean;
let toastFails: boolean;
let toasts: unknown[][];
let badges: chrome.action.BadgeTextDetails[];
let titles: chrome.action.TitleDetails[];
let notifications: string[];
let broadcasts: unknown[];
let executeScript: ReturnType<typeof vi.fn>;

const injections = (): Injection[] =>
  executeScript.mock.calls.map(([injection]) => injection as Injection);

function fakeExecuteScript(injection: Injection): Promise<unknown[]> {
  const { target } = injection;
  if ('files' in injection) {
    return captureFails ? Promise.reject(new Error('Frame removed')) : Promise.resolve([{}]);
  }
  if (injection.func === probe) {
    if (probeFails) return Promise.reject(new Error('Cannot access contents of the page'));
    const wanted = target.frameIds;
    const frames = wanted ? probeFrames.filter((f) => wanted.includes(f.frameId)) : probeFrames;
    return Promise.resolve(frames.map(({ frameId, ...result }) => ({ frameId, result })));
  }
  if (injection.func === toast) {
    if (toastFails) return Promise.reject(new Error('Cannot access a chrome:// URL'));
    toasts.push(injection.args ?? []);
    return Promise.resolve([{ frameId: 0, result: undefined }]);
  }
  return Promise.resolve([{ frameId: target.frameIds?.[0] ?? 0, result: captured }]);
}

function fakeChrome(): unknown {
  executeScript = vi.fn(fakeExecuteScript);
  return {
    scripting: { executeScript },
    extension: { isAllowedFileSchemeAccess: () => Promise.resolve(false) },
    action: {
      setBadgeText: (details: chrome.action.BadgeTextDetails) => {
        badges.push(details);
        return Promise.resolve();
      },
      setTitle: (details: chrome.action.TitleDetails) => {
        titles.push(details);
        return Promise.resolve();
      },
    },
    notifications: {
      create: (_id: string, options: chrome.notifications.NotificationOptions) => {
        notifications.push(options.message ?? '');
        return Promise.resolve('');
      },
    },
    runtime: { getPlatformInfo: () => Promise.resolve({ os: 'linux' }) },
    storage: {
      local: {
        get: (key: string) => Promise.resolve(storage.has(key) ? { [key]: storage.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) storage.set(key, value);
          return Promise.resolve();
        },
        remove: (key: string) => {
          storage.delete(key);
          return Promise.resolve();
        },
      },
    },
  };
}

class FakeBroadcastChannel {
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
  postMessage(message: unknown): void {
    broadcasts.push({ channel: this.name, message });
  }
  close(): void {}
}

const notebook = (id: string, name: string): Notebook => ({
  id,
  name,
  nameKey: name.toLowerCase(),
  createdAt: T0,
  lastUsedAt: T0,
});

beforeEach(async () => {
  await deleteDB(DB_NAME);
  await createNotebook(notebook(INBOX_ID, 'Inbox'));
  storage = new Map<string, unknown>([
    ['activeNotebookId', INBOX_ID],
    ['google', { status: 'connected' }],
  ]);
  probeFrames = [frame(0, { hasFocus: true, selLen: 5 })];
  captured = { plain: 'Hello world', markdown: '**Hello** world' };
  probeFails = false;
  captureFails = false;
  toastFails = false;
  toasts = [];
  badges = [];
  titles = [];
  notifications = [];
  broadcasts = [];
  runner.kick.mockReset();
  vi.useFakeTimers({ now: T0, toFake: ['Date', 'setTimeout'] });
  vi.stubGlobal('chrome', fakeChrome());
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
  vi.stubGlobal('navigator', { onLine: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('saveSelection', () => {
  it('saves a pending note with its append op, then toasts, broadcasts and kicks sync', async () => {
    await saveSelection(TAB);

    const [note] = await listNotes();
    expect(note).toMatchObject({
      notebookId: INBOX_ID,
      type: 'text',
      plain: 'Hello world',
      markdown: '**Hello** world',
      title: 'Example',
      url: 'https://example.com/a',
      createdAt: T0,
      sync: 'pending',
    });
    expect(await getQueueHead()).toMatchObject({ kind: 'append', noteId: note?.id });
    expect(toasts).toEqual([['Added to Inbox notes']]);
    expect(broadcasts).toEqual([{ channel: 'db', message: { changed: [note?.id] } }]);
    expect(runner.kick).toHaveBeenCalledOnce();
    expect(badges).toEqual([]);
  });

  it('injects capture by file in the chosen frame, then calls it there', async () => {
    probeFrames = [frame(0, { activeTag: 'IFRAME' }), frame(3, { hasFocus: true, selLen: 4 })];
    await saveSelection(TAB);
    const inFrame = injections().filter((injection) => injection.target.frameIds?.[0] === 3);
    expect(inFrame.map((injection) => injection.files ?? typeof injection.func)).toEqual([
      ['page/capture.js'],
      'function',
    ]);
  });

  it('saves to the active notebook', async () => {
    await createNotebook(notebook('nb-react', 'React'));
    storage.set('activeNotebookId', 'nb-react');
    await saveSelection(TAB);
    expect((await listNotes())[0]?.notebookId).toBe('nb-react');
    expect(toasts).toEqual([['Added to React notes']]);
  });

  it('falls back to Inbox when the active notebook is gone', async () => {
    storage.set('activeNotebookId', 'nb-deleted');
    await saveSelection(TAB);
    expect((await listNotes())[0]?.notebookId).toBe(INBOX_ID);
  });

  it('adds pending sync alerts as a second toast line, then clears them', async () => {
    storage.set('pendingAlerts', { syncFailed: 2 });
    await saveSelection(TAB);
    expect(toasts).toEqual([
      ['Added to Inbox notes', "2 notes didn't sync. Open eazy-notes to retry."],
    ]);
    expect(storage.has('pendingAlerts')).toBe(false);
  });

  it('keeps pending alerts and shows ✓ when the toast cannot be shown', async () => {
    storage.set('pendingAlerts', { driveFull: true });
    toastFails = true;
    await saveSelection(TAB);
    expect(await listNotes()).toHaveLength(1);
    expect(badges).toEqual([{ text: '✓', tabId: TAB_ID }]);
    expect(storage.get('pendingAlerts')).toEqual({ driveFull: true });
  });

  it('clears the badge after 2 s', async () => {
    toastFails = true;
    await saveSelection(TAB);
    await vi.advanceTimersByTimeAsync(2000);
    expect(badges).toEqual([{ text: '✓', tabId: TAB_ID }, { tabId: TAB_ID }]);
  });

  it('sanitises the text before saving', async () => {
    captured = { plain: 'a\r\nb\u0007c' };
    await saveSelection(TAB);
    expect((await listNotes())[0]).toMatchObject({ plain: 'a\nbc' });
    expect((await listNotes())[0]).not.toHaveProperty('markdown');
  });

  it.each([
    ['empty', ''],
    ['spaces and no-break spaces', '  \n\t '],
    ['only control characters', '\u0007\u0008'],
  ])('says "Nothing selected" and saves nothing for %s text', async (_name, plain) => {
    captured = { plain };
    await saveSelection(TAB);
    expect(await listNotes()).toEqual([]);
    expect(toasts).toEqual([
      ['Nothing selected. Highlight some text first, then press the shortcut.', '', ERROR_TOAST_MS],
    ]);
    expect(runner.kick).not.toHaveBeenCalled();
  });

  it('says "Nothing selected" without capturing when the probe finds no selection', async () => {
    probeFrames = [frame(0, { hasFocus: true, isPassword: true, activeTag: 'INPUT' })];
    await saveSelection(TAB);
    expect(injections().some((injection) => injection.files)).toBe(false);
    expect(toasts).toEqual([
      ['Nothing selected. Highlight some text first, then press the shortcut.', '', ERROR_TOAST_MS],
    ]);
  });

  it('shows the "!" badge with the reason on a restricted page and injects nothing', async () => {
    await saveSelection({ ...TAB, url: 'chrome://settings/' });
    expect(executeScript).not.toHaveBeenCalled();
    expect(badges).toEqual([{ text: '!', tabId: TAB_ID }]);
    const reason = errorMessage('restricted-page', 'other');
    expect(reason).toContain("can't save on this page");
    expect(titles).toEqual([{ title: reason, tabId: TAB_ID }]);
    expect(notifications).toEqual([reason]);
  });

  it('shows the "!" badge when injection fails on a tab with no known URL', async () => {
    probeFails = true;
    await saveSelection({ id: TAB_ID } as chrome.tabs.Tab);
    expect(toasts).toEqual([]);
    expect(badges).toEqual([{ text: '!', tabId: TAB_ID }]);
  });

  it('reports a capture that fails between probe and capture', async () => {
    captureFails = true;
    await saveSelection(TAB);
    expect(await listNotes()).toEqual([]);
    expect(toasts).toEqual([["Couldn't read the selection. Try again.", '', ERROR_TOAST_MS]]);
  });

  it('shows the error toast and rethrows an unexpected failure, reporting no success', async () => {
    const failure = new Error('disk full');
    chrome.storage.local.get = () => Promise.reject(failure);
    await expect(saveSelection(TAB)).rejects.toBe(failure);
    expect(toasts).toEqual([
      [
        'Something went wrong. Try again. If it keeps happening, use Copy debug info in Settings and contact Support.',
        '',
        ERROR_TOAST_MS,
      ],
    ]);
    expect(runner.kick).not.toHaveBeenCalled();
  });
});

describe('error reporting', () => {
  it('still shows the error toast when the platform lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    chrome.runtime.getPlatformInfo = () => Promise.reject(new Error('no platform'));
    captured = { plain: ' ' };
    await saveSelection(TAB);
    expect(toasts).toEqual([
      ['Nothing selected. Highlight some text first, then press the shortcut.', '', ERROR_TOAST_MS],
    ]);
  });

  it('does nothing for a tab without an ID', async () => {
    await saveSelection({ url: TAB.url } as chrome.tabs.Tab);
    expect(executeScript).not.toHaveBeenCalled();
    expect(badges).toEqual([]);
  });
});

describe('saveFromMenu', () => {
  const info = (extra: Partial<chrome.contextMenus.OnClickData> = {}) =>
    ({ menuItemId: 'save-selection', editable: false, pageUrl: TAB.url, ...extra }) as const;

  it('captures with formatting in the clicked frame', async () => {
    probeFrames = [frame(0), frame(5, { selLen: 3 })];
    await saveFromMenu(info({ frameId: 5, selectionText: 'Hello world' }), TAB);
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: TAB_ID, frameIds: [5] },
      files: ['page/capture.js'],
    });
    expect((await listNotes())[0]).toMatchObject({ markdown: '**Hello** world' });
    expect(toasts).toEqual([['Added to Inbox notes']]);
  });

  it('saves to the notebook picked under "Save to ▸", leaving the active one alone', async () => {
    await createNotebook(notebook('nb-react', 'React'));
    probeFrames = [frame(0, { selLen: 3 })];
    await saveFromMenu(info({ frameId: 0, selectionText: 'Hello world' }), TAB, 'nb-react');
    expect((await listNotes())[0]?.notebookId).toBe('nb-react');
    expect(toasts).toEqual([['Added to React notes']]);
    expect(storage.get('activeNotebookId')).toBe(INBOX_ID);
  });

  it('refuses a "Save to ▸" pick whose notebook was deleted, and refreshes the menu', async () => {
    probeFrames = [frame(0, { selLen: 3 })];
    await saveFromMenu(info({ frameId: 0, selectionText: 'Hello world' }), TAB, 'nb-gone');
    expect(await listNotes()).toEqual([]);
    expect(toasts).toEqual([['This notebook no longer exists', '', ERROR_TOAST_MS]]);
    expect(menu.refreshSaveMenuLater).toHaveBeenCalledOnce();
  });

  it("saves Chrome's selectionText when the frame can't be scripted", async () => {
    probeFails = true;
    captureFails = true;
    await saveFromMenu(info({ frameId: 0, selectionText: 'From the PDF' }), TAB);
    const [note] = await listNotes();
    expect(note).toMatchObject({ plain: 'From the PDF' });
    expect(note).not.toHaveProperty('markdown');
  });

  it('saves selectionText when capture sees no selection (PDF viewer)', async () => {
    captured = { plain: '' };
    await saveFromMenu(info({ selectionText: 'PDF words' }), TAB);
    expect((await listNotes())[0]).toMatchObject({ plain: 'PDF words' });
  });

  it('never reads a focused password field', async () => {
    probeFrames = [frame(0, { hasFocus: true, isPassword: true, activeTag: 'INPUT' })];
    await saveFromMenu(info({ selectionText: 'hunter2' }), TAB);
    expect(await listNotes()).toEqual([]);
    expect(toasts).toEqual([
      ['Nothing selected. Highlight some text first, then press the shortcut.', '', ERROR_TOAST_MS],
    ]);
  });
});

describe('announceSaved offline wording', () => {
  const nb = (name: string) => ({ id: 'nb', name }) as Notebook;
  const offline = () => vi.stubGlobal('navigator', { onLine: false });

  it('says the note stays on this computer while Drive sync is off', async () => {
    storage.set('driveSync', false);
    storage.set('google', { status: 'disconnected' });
    await announceSaved(TAB_ID, nb('React'), 'n1');
    expect(toasts).toEqual([
      ["Added to React notes. Google Drive sync is off, so it's saved on this computer."],
    ]);
  });

  it('says it is queued when offline', async () => {
    offline();
    await announceSaved(TAB_ID, nb('React'), 'n1');
    expect(toasts).toEqual([
      ['Added to React notes. Saving to Google Docs is queued up. Please connect to the Internet.'],
    ]);
  });

  it('adds the preview for copy-fallback saves when offline', async () => {
    offline();
    await announceSaved(TAB_ID, nb('React'), 'n1', 'useEffect');
    expect(toasts).toEqual([
      [
        'Added to React notes: "useEffect". Saving to Google Docs is queued up. Please connect to the Internet.',
      ],
    ]);
  });

  it('never says "notes notes" offline', async () => {
    offline();
    await announceSaved(TAB_ID, nb('Meeting notes'), 'n1');
    expect(toasts).toEqual([
      [
        'Added to Meeting notes. Saving to Google Docs is queued up. Please connect to the Internet.',
      ],
    ]);
  });

  it('keeps the online wording when online', async () => {
    await announceSaved(TAB_ID, nb('React'), 'n1');
    expect(toasts).toEqual([['Added to React notes']]);
  });

  it('asks to connect Google when not connected', async () => {
    storage.set('google', { status: 'reconnect' });
    await announceSaved(TAB_ID, nb('React'), 'n1', 'useEffect');
    expect(toasts).toEqual([
      [
        'Added to React notes: "useEffect". Saving to Google Docs is queued up. Please connect your Google account.',
      ],
    ]);
  });

  it('treats a missing Google state as not connected', async () => {
    storage.delete('google');
    await announceSaved(TAB_ID, nb('Meeting notes'), 'n1');
    expect(toasts).toEqual([
      [
        'Added to Meeting notes. Saving to Google Docs is queued up. Please connect your Google account.',
      ],
    ]);
  });

  it('prefers the not-connected text over the offline text', async () => {
    storage.set('google', { status: 'disconnected' });
    offline();
    await announceSaved(TAB_ID, nb('React'), 'n1');
    expect(toasts).toEqual([
      [
        'Added to React notes. Saving to Google Docs is queued up. Please connect your Google account.',
      ],
    ]);
  });
});
