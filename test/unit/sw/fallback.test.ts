import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../src/shared/errors.ts';

const host = vi.hoisted(() => ({
  clipboardRead: vi.fn<() => Promise<string>>(),
  clipboardWrite: vi.fn<(text: string) => Promise<void>>(),
  ensureOffscreen: vi.fn<() => Promise<void>>(),
}));
const save = vi.hoisted(() => ({
  CAPTURE_FILE: 'page/capture.js',
  showToast: vi.fn<(tabId: number, line: string) => Promise<boolean>>(),
}));
vi.mock('../../../src/sw/offscreenHost.ts', () => host);
vi.mock('../../../src/sw/save.ts', () => save);
vi.mock('../../../src/sw/badge.ts', () => ({ flashBadge: vi.fn() }));

const { readFallback, rememberFallback, warmUpOffscreen } =
  await import('../../../src/sw/fallback.ts');

const TAB_ID = 3;
const SELECTED = 'text from the canvas';

let clipboard: string;
let session: Map<string, unknown>;
let granted: boolean;
let pageCopies: boolean;
let openPopup: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clipboard = 'previous text';
  session = new Map();
  granted = true;
  pageCopies = true;
  host.clipboardRead.mockImplementation(() => Promise.resolve(clipboard));
  host.clipboardWrite.mockImplementation((value) => {
    clipboard = value;
    return Promise.resolve();
  });
  host.ensureOffscreen.mockResolvedValue();
  save.showToast.mockResolvedValue(true);
  openPopup = vi.fn(() => Promise.resolve());
  vi.stubGlobal('chrome', {
    permissions: { contains: () => Promise.resolve(granted) },
    action: { openPopup },
    scripting: {
      executeScript: (injection: { func?: () => unknown }) => {
        if (injection.func && pageCopies) clipboard = SELECTED;
        return Promise.resolve([{}]);
      },
    },
    storage: {
      local: { get: () => Promise.resolve({}) },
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
});

const codeOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.catch((error: unknown) => (error instanceof AppError ? error.code : error));

describe('mode A', () => {
  it('returns what the page copied and restores the previous clipboard text', async () => {
    expect(await readFallback(TAB_ID, 'A', 5)).toEqual({ plain: SELECTED, fromClipboard: true });
    expect(clipboard).toBe('previous text');
  });

  it('writes a random sentinel before the page copies', async () => {
    await readFallback(TAB_ID, 'A', 5);
    const [sentinel] = host.clipboardWrite.mock.calls[0] ?? [];
    expect(sentinel).toMatch(/^[0-9a-f-]{36}$/);
    expect(host.clipboardWrite.mock.calls[1]).toEqual(['previous text']);
  });

  it('restores an empty clipboard after an image or nothing', async () => {
    clipboard = '';
    await readFallback(TAB_ID, 'A', 5);
    expect(clipboard).toBe('');
    expect(host.clipboardWrite).toHaveBeenLastCalledWith('');
  });

  it('says the page did not copy when the sentinel is still there, and removes it', async () => {
    pageCopies = false;
    expect(await codeOf(readFallback(TAB_ID, 'A', 5))).toBe('clipboard-stale');
    expect(clipboard).toBe('previous text');
  });

  it('restores the clipboard even when the sentinel write reply is lost', async () => {
    host.clipboardWrite.mockImplementationOnce((value) => {
      clipboard = value;
      return Promise.reject(new Error('offscreen closed without a reply'));
    });
    await expect(readFallback(TAB_ID, 'A', 5)).rejects.toThrow('offscreen closed');
    expect(clipboard).toBe('previous text');
  });

  it('restores the clipboard when the frame refuses the script', async () => {
    vi.stubGlobal('chrome', {
      ...chrome,
      scripting: { executeScript: () => Promise.reject(new Error('Frame removed')) },
    });
    expect(await codeOf(readFallback(TAB_ID, 'A', 5))).toBe('capture-failed');
    expect(clipboard).toBe('previous text');
  });

  it('does not refuse a repeat of the last saved text', async () => {
    await rememberFallback(SELECTED);
    expect(await readFallback(TAB_ID, 'A', 5)).toEqual({ plain: SELECTED, fromClipboard: true });
  });
});

describe('mode B', () => {
  it('returns the copied text without touching the clipboard', async () => {
    clipboard = 'copied in a PDF';
    expect(await readFallback(TAB_ID, 'B', 0)).toEqual({
      plain: 'copied in a PDF',
      fromClipboard: true,
    });
    expect(host.clipboardWrite).not.toHaveBeenCalled();
  });

  it('refuses an empty clipboard', async () => {
    clipboard = '';
    expect(await codeOf(readFallback(TAB_ID, 'B', 0))).toBe('clipboard-stale');
  });

  it('refuses a repeat of the last saved text but accepts new text', async () => {
    await rememberFallback('previous text');
    expect(await codeOf(readFallback(TAB_ID, 'B', 0))).toBe('clipboard-stale');
    clipboard = 'new text';
    expect(await readFallback(TAB_ID, 'B', 0)).toEqual({ plain: 'new text', fromClipboard: true });
  });
});

describe('without the clipboardRead permission', () => {
  beforeEach(() => {
    granted = false;
  });

  it('reads nothing, stores the pending save and opens the grant view', async () => {
    expect(await readFallback(TAB_ID, 'B', 4)).toBeUndefined();
    expect(host.clipboardRead).not.toHaveBeenCalled();
    expect(session.get('pendingSave')).toMatchObject({ tabId: TAB_ID, frameId: 4, mode: 'B' });
    expect(session.get('popupIntent')).toMatchObject({ view: 'grant' });
    expect(save.showToast.mock.calls).toEqual([
      [
        TAB_ID,
        'One-time setup: allow eazy-notes to read what you copy, so it can save from this page',
      ],
    ]);
    expect(openPopup).toHaveBeenCalledOnce();
  });

  it('points at the icon when the popup cannot open', async () => {
    openPopup.mockRejectedValue(new Error('No focused window'));
    expect(await readFallback(TAB_ID, 'A', 0)).toBeUndefined();
    expect(save.showToast).toHaveBeenLastCalledWith(
      TAB_ID,
      'Click the eazy-notes icon to finish setup',
    );
    expect(session.get('popupIntent')).toMatchObject({ view: 'grant' });
  });
});

describe('warmUpOffscreen', () => {
  it.each(['https://docs.google.com/document/d/1/edit', 'https://x.org/paper.pdf?page=2'])(
    'starts the document for %s',
    (url) => {
      warmUpOffscreen(url);
      expect(host.ensureOffscreen).toHaveBeenCalledOnce();
    },
  );

  it.each([undefined, 'https://example.com/a'])('leaves it for %s', (url) => {
    warmUpOffscreen(url);
    expect(host.ensureOffscreen).not.toHaveBeenCalled();
  });
});
