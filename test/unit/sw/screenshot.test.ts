import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { overlay, toast } from '../../../src/page/ui.ts';
import { DB_NAME, ERROR_TOAST_MS, INBOX_ID } from '../../../src/shared/constants.ts';
import { getQueueHead, listNotes } from '../../../src/shared/db.ts';
import { createNotebook } from '../../../src/shared/db.write.ts';

const runner = vi.hoisted(() => ({ kick: vi.fn() }));
vi.mock('../../../src/sw/sync/runner.ts', () => runner);

const { takeScreenshot } = await import('../../../src/sw/screenshot.ts');

const TAB_ID = 7;
const WINDOW_ID = 3;
const TAB = {
  id: TAB_ID,
  windowId: WINDOW_ID,
  url: 'https://example.com/a',
  title: 'Example',
} as chrome.tabs.Tab;
const T0 = 1_700_000_000_000;
const PICKED = { rect: { x: 10, y: 20, width: 100, height: 50 }, innerWidth: 800 };

let picked: typeof PICKED | null;
let captureError: Error | undefined;
let toasts: unknown[][];
let badges: chrome.action.BadgeTextDetails[];
let drawn: unknown[][];
let canvases: { width: number; height: number }[];
let activeTabId: number;
let overlayError: string | undefined;
let bitmapClosed: ReturnType<typeof vi.fn>;
let captureVisibleTab: ReturnType<typeof vi.fn>;

class FakeCanvas {
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    canvases.push({ width, height });
  }
  getContext() {
    return { drawImage: (...args: unknown[]) => drawn.push(args) };
  }
  convertToBlob() {
    return Promise.resolve(new Blob([`${this.width}x${this.height}`], { type: 'image/png' }));
  }
}

class FakeBroadcastChannel {
  postMessage(): void {}
  close(): void {}
}

function fakeExecuteScript(injection: { func?: unknown; args?: unknown[] }): Promise<unknown[]> {
  if (injection.func === overlay && overlayError) return Promise.reject(new Error(overlayError));
  if (injection.func === overlay) return Promise.resolve([{ result: picked }]);
  if (injection.func === toast) {
    toasts.push(injection.args ?? []);
    return Promise.resolve([{}]);
  }
  return Promise.reject(new Error('unexpected injection'));
}

const STORED = { activeNotebookId: INBOX_ID, google: { status: 'connected' } };

beforeEach(async () => {
  await deleteDB(DB_NAME);
  await createNotebook({
    id: INBOX_ID,
    name: 'Inbox',
    nameKey: 'inbox',
    createdAt: T0,
    lastUsedAt: T0,
  });
  picked = PICKED;
  activeTabId = TAB_ID;
  overlayError = undefined;
  bitmapClosed = vi.fn();
  captureError = undefined;
  toasts = [];
  badges = [];
  drawn = [];
  canvases = [];
  runner.kick.mockReset();
  captureVisibleTab = vi.fn(() =>
    captureError ? Promise.reject(captureError) : Promise.resolve('data:image/png;base64,AAAA'),
  );
  vi.useFakeTimers({ now: T0, toFake: ['Date', 'setTimeout'] });
  vi.stubGlobal('chrome', {
    scripting: { executeScript: vi.fn(fakeExecuteScript) },
    tabs: { captureVisibleTab, query: () => Promise.resolve([{ id: activeTabId }]) },
    extension: { isAllowedFileSchemeAccess: () => Promise.resolve(false) },
    action: {
      setBadgeText: (details: chrome.action.BadgeTextDetails) => {
        badges.push(details);
        return Promise.resolve();
      },
    },
    runtime: { getPlatformInfo: () => Promise.resolve({ os: 'linux' }) },
    storage: {
      local: {
        get: (key: string) =>
          Promise.resolve(key in STORED ? { [key]: STORED[key as keyof typeof STORED] } : {}),
        remove: () => Promise.resolve(),
      },
    },
  });
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  // The captured bitmap is 1600 device px wide for an 800 CSS px viewport: scale 2.
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(() => Promise.resolve({ width: 1600, height: 1200, close: bitmapClosed })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ blob: () => Promise.resolve(new Blob(['png'])) })),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('takeScreenshot', () => {
  it('crops at the device scale, saves note, image and thumb with one op, then toasts and kicks', async () => {
    await takeScreenshot(TAB);

    expect(captureVisibleTab).toHaveBeenCalledWith(WINDOW_ID, { format: 'png' });
    expect(drawn[0]).toEqual([expect.anything(), 20, 40, 200, 100, 0, 0, 200, 100]);
    expect(canvases).toEqual([
      { width: 200, height: 100 },
      { width: 200, height: 100 },
    ]);
    const [note] = await listNotes();
    expect(note).toMatchObject({
      notebookId: INBOX_ID,
      type: 'image',
      plain: '',
      title: 'Example',
      url: 'https://example.com/a',
      imageWidthCss: 100,
      sync: 'pending',
    });
    expect(await getQueueHead()).toMatchObject({ kind: 'append', noteId: note?.id });
    expect(toasts).toEqual([['Added to Inbox notes']]);
    expect(runner.kick).toHaveBeenCalledOnce();
  });

  it('shrinks the thumbnail to 240 px on its longest side and keeps the full image', async () => {
    picked = { rect: { x: 0, y: 0, width: 400, height: 100 }, innerWidth: 800 };

    await takeScreenshot(TAB);

    expect(canvases).toEqual([
      { width: 800, height: 200 },
      { width: 240, height: 60 },
    ]);
  });

  it('closes the captured bitmap', async () => {
    await takeScreenshot(TAB);

    expect(bitmapClosed).toHaveBeenCalledOnce();
  });

  it('cancels silently when the user switched tabs mid-drag', async () => {
    activeTabId = 99;

    await takeScreenshot(TAB);

    expect(captureVisibleTab).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(badges).toEqual([]);
  });

  it('cancels silently when the page goes away mid-drag', async () => {
    overlayError = 'The frame was removed.';

    await takeScreenshot(TAB);

    expect(captureVisibleTab).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(badges).toEqual([]);
  });

  it('shows "!" when the overlay never ran (for example a Chrome error page)', async () => {
    overlayError = 'Frame with ID 0 is showing error page';

    await takeScreenshot(TAB);

    expect(badges).toMatchObject([{ text: '!', tabId: TAB_ID }]);
    expect(toasts).toEqual([]);
  });

  it('does nothing when the user cancels', async () => {
    picked = null;

    await takeScreenshot(TAB);

    expect(captureVisibleTab).not.toHaveBeenCalled();
    expect(await listNotes()).toEqual([]);
    expect(toasts).toEqual([]);
    expect(badges).toEqual([]);
  });

  it('says "Too fast, try again" when Chrome rate-limits the capture', async () => {
    captureError = new Error(
      'This request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota.',
    );

    await takeScreenshot(TAB);

    expect(toasts).toEqual([
      [
        'Chrome allows about 2 screenshots a second. Wait a moment and try again.',
        '',
        ERROR_TOAST_MS,
      ],
    ]);
    expect(await listNotes()).toEqual([]);
  });

  it('shows only the "!" badge on a restricted page', async () => {
    await takeScreenshot({ ...TAB, url: 'chrome://settings/' });

    expect(badges).toMatchObject([{ text: '!', tabId: TAB_ID }]);
    expect(toasts).toEqual([]);
  });

  it('ignores a tab without an id', async () => {
    await takeScreenshot({ url: TAB.url } as chrome.tabs.Tab);

    expect(captureVisibleTab).not.toHaveBeenCalled();
  });
});
