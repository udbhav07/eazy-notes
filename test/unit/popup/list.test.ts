// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as db from '../../../src/shared/db.ts';
import { statusSlot } from '../../../src/popup/components/statusSlot.ts';
import { header } from '../../../src/popup/components/header.ts';
import { isOpenableUrl, noteRow, syncState } from '../../../src/popup/components/noteRow.ts';
import {
  countSync,
  emptyText,
  matchesQuery,
  parseChanged,
  renderList,
  visibleNotes,
} from '../../../src/popup/views/list.ts';
import type { Note } from '../../../src/shared/types.ts';

vi.mock('../../../src/shared/db.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof db>()),
  listNotes: vi.fn(),
  listFirstPage: vi.fn(() => Promise.resolve([])),
  listNotebooks: vi.fn(() => Promise.resolve([])),
  getNotebook: vi.fn(() => Promise.resolve(undefined)),
  getQueueHead: vi.fn(() => Promise.resolve(undefined)),
}));

const NOW = 1_000_000_000_000;
const MINUTE_MS = 60_000;

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    notebookId: 'inbox',
    type: 'text',
    plain: 'useEffect runs after render',
    title: 'React docs',
    url: 'https://react.dev/learn',
    createdAt: NOW - 5 * MINUTE_MS,
    sync: 'synced',
    ...overrides,
  };
}

describe('matchesQuery', () => {
  it('ignores case in text, title and address', () => {
    const target = note();
    expect(matchesQuery(target, 'useeffect')).toBe(true);
    expect(matchesQuery(target, 'react docs')).toBe(true);
    expect(matchesQuery(target, 'REACT.DEV')).toBe(true);
    expect(matchesQuery(target, 'vue')).toBe(false);
  });
});

describe('visibleNotes', () => {
  const inbox = note({ id: 'a' });
  const react = note({ id: 'b', notebookId: 'react', sync: 'failed' });
  const waiting = note({ id: 'c', notebookId: 'react', sync: 'pending', plain: 'Hooks' });
  const all = [inbox, react, waiting];

  it('keeps only the active notebook for "active"', () => {
    expect(visibleNotes(all, 'active', 'react', '')).toEqual([react, waiting]);
  });

  it('keeps every notebook for "all"', () => {
    expect(visibleNotes(all, 'all', 'react', '')).toEqual(all);
  });

  it('keeps only failed notes, in any notebook, for "failed"', () => {
    expect(visibleNotes(all, 'failed', 'inbox', '')).toEqual([react]);
  });

  it('searches within the filter and ignores surrounding spaces', () => {
    expect(visibleNotes(all, 'all', 'inbox', '  HOOKS ')).toEqual([waiting]);
    expect(visibleNotes(all, 'active', 'inbox', 'hooks')).toEqual([]);
  });
});

describe('countSync', () => {
  it('counts waiting and failed notes', () => {
    const notes = [note({ sync: 'pending' }), note({ sync: 'failed' }), note({ sync: 'failed' })];
    expect(countSync(notes)).toEqual({ waiting: 1, failed: 2 });
  });
});

describe('emptyText', () => {
  it('shows the user shortcut when nothing is saved yet', () => {
    expect(emptyText('active', '', 'Ctrl+Shift+X', 'other')).toBe(
      'No notes yet. Select text and press Ctrl+Shift+X.',
    );
  });

  it('shows "No notes match" for a search or the Didn\'t sync filter', () => {
    expect(emptyText('all', 'zzz', 'Ctrl+Shift+X', 'other')).toBe('No notes match');
    expect(emptyText('failed', '', 'Ctrl+Shift+X', 'other')).toBe('No notes match');
  });
});

describe('isOpenableUrl', () => {
  it('allows only http, https and file', () => {
    expect(isOpenableUrl('https://a.com')).toBe(true);
    expect(isOpenableUrl('http://a.com')).toBe(true);
    expect(isOpenableUrl('file:///tmp/a.pdf')).toBe(true);
    expect(isOpenableUrl('javascript:alert(1)')).toBe(false);
    expect(isOpenableUrl('chrome://settings')).toBe(false);
    expect(isOpenableUrl('not a url')).toBe(false);
  });
});

describe('syncState', () => {
  it('labels each state', () => {
    expect(syncState(note({ sync: 'synced' }))).toEqual({ icon: '✓', label: 'Synced' });
    expect(syncState(note({ sync: 'pending' }))).toEqual({ icon: '⏳', label: 'Waiting to sync' });
    expect(syncState(note({ sync: 'failed', syncReason: 'google-doc-too-big' }))).toEqual({
      icon: '⚠',
      label: 'Sync failed: The Doc is too big. Retry',
    });
  });
});

describe('noteRow', () => {
  it('renders snippet, source link, relative time and the sync label', () => {
    const row = noteRow(note(), NOW);
    expect(row.querySelector('.snippet')?.textContent).toBe('useEffect runs after render');
    const link = row.querySelector('a');
    expect(link?.textContent).toBe('React docs');
    expect(link?.getAttribute('href')).toBe('https://react.dev/learn');
    expect(link?.target).toBe('_blank');
    expect(row.querySelector('time')?.textContent).toBe('5 min ago');
    expect(row.querySelector('.label')?.textContent).toBe('Synced');
  });

  it('shows text, never markup, from a hostile note', () => {
    const row = noteRow(note({ plain: '<img src=x onerror=alert(1)>', title: '<b>t</b>' }), NOW);
    expect(row.querySelector('.snippet img')).toBeNull();
    expect(row.querySelector('.snippet')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(row.querySelector('.source')?.textContent).toBe('<b>t</b>');
  });

  it('does not link a non-web address and falls back to the address without a title', () => {
    const row = noteRow(note({ url: 'chrome://extensions', title: '' }), NOW);
    expect(row.querySelector('a')).toBeNull();
    expect(row.querySelector('.source')?.textContent).toBe('chrome://extensions');
  });

  it('cuts a very long snippet', () => {
    const row = noteRow(note({ plain: 'x'.repeat(1000) }), NOW);
    expect(row.querySelector('.snippet')?.textContent).toHaveLength(300);
  });

  it('renders an image note as a labelled picture', () => {
    const row = noteRow(note({ type: 'image', plain: '' }), NOW);
    expect(row.querySelector('img')?.alt).toBe('Screenshot');
    expect(row.querySelector('.snippet')).toBeNull();
  });
});

describe('noteRow actions', () => {
  it('has no buttons without handlers', () => {
    expect(noteRow(note(), NOW).querySelector('button')).toBeNull();
  });

  it('calls onMove with the note', () => {
    const onMove = vi.fn();
    const target = note();
    noteRow(target, NOW, { onMove, onDelete: vi.fn(), onRetry: vi.fn() })
      .querySelector<HTMLButtonElement>('.move-button')
      ?.click();
    expect(onMove).toHaveBeenCalledExactlyOnceWith(target);
  });

  it('disables both buttons until the delete reply is in', async () => {
    let reply: () => void = () => undefined;
    const onDelete = vi.fn(() => new Promise<void>((resolve) => (reply = resolve)));
    const row = noteRow(note(), NOW, { onMove: vi.fn(), onDelete, onRetry: vi.fn() });
    const remove = row.querySelector<HTMLButtonElement>('.delete-button');
    const move = row.querySelector<HTMLButtonElement>('.move-button');
    remove?.click();
    expect([remove?.disabled, move?.disabled]).toEqual([true, true]);
    remove?.click();
    expect(onDelete).toHaveBeenCalledOnce();
    reply();
    await Promise.resolve();
    await Promise.resolve();
    expect([remove?.disabled, move?.disabled]).toEqual([false, false]);
  });
});

describe('statusSlot', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is an empty status region until something is shown', () => {
    const slot = statusSlot();
    expect(slot.element.getAttribute('role')).toBe('status');
    expect(slot.element.textContent).toBe('');
  });

  it('shows a message and clears itself after the given time', () => {
    const slot = statusSlot();
    slot.show('Deleted.', { ms: 5000 });
    expect(slot.element.textContent).toBe('Deleted.');
    vi.advanceTimersByTime(4999);
    expect(slot.element.textContent).toBe('Deleted.');
    vi.advanceTimersByTime(1);
    expect(slot.element.textContent).toBe('');
  });

  it('runs the action, clears on success and keeps the button across setMessage', async () => {
    const slot = statusSlot();
    const run = vi.fn(() => Promise.resolve(undefined));
    slot.show('Deleted.', { action: { label: 'Undo', run } });
    const button = slot.element.querySelector('button');
    slot.setMessage('Deleted here. Still in Google Docs.');
    expect(slot.element.querySelector('button')).toBe(button);
    expect(slot.element.textContent).toBe('Deleted here. Still in Google Docs.Undo');
    button?.click();
    expect(button?.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledOnce();
    expect(slot.element.textContent).toBe('');
  });

  it('shows the error an action returns', async () => {
    const slot = statusSlot();
    slot.show('Deleted.', {
      action: { label: 'Undo', run: () => Promise.resolve('Too late to undo') },
    });
    slot.element.querySelector('button')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(slot.element.textContent).toBe('Too late to undo');
  });
});

describe('statusSlot focus and errors', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  const undoAction = (run: () => Promise<string | undefined>) => ({ label: 'Undo', run });

  it('reports "done" with the focus state when the action succeeds', async () => {
    const slot = statusSlot();
    document.body.append(slot.element);
    const onClear = vi.fn();
    slot.show('Deleted.', { action: undoAction(() => Promise.resolve(undefined)), onClear });
    slot.focusAction();
    slot.element.querySelector('button')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(onClear).toHaveBeenCalledExactlyOnceWith({ reason: 'done', hadFocus: true });
  });

  it('reports "timeout" without focus when nothing in the slot had it', () => {
    const slot = statusSlot();
    document.body.append(slot.element);
    const onClear = vi.fn();
    slot.show('Deleted.', { ms: 5000, onClear });
    vi.advanceTimersByTime(5000);
    expect(onClear).toHaveBeenCalledExactlyOnceWith({ reason: 'timeout', hadFocus: false });
  });

  it('reports "replaced" when another message or clear() takes over', () => {
    const slot = statusSlot();
    const onClear = vi.fn();
    slot.show('Deleted.', { onClear });
    slot.show('Another');
    expect(onClear).toHaveBeenCalledExactlyOnceWith({ reason: 'replaced', hadFocus: false });
    slot.clear();
    expect(slot.element.textContent).toBe('');
  });

  it('gives an error from the action the same timeout', async () => {
    const slot = statusSlot();
    slot.show('Deleted.', {
      ms: 5000,
      action: undoAction(() => Promise.resolve('Too late to undo')),
    });
    slot.element.querySelector('button')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(slot.element.textContent).toBe('Too late to undo');
    await vi.advanceTimersByTimeAsync(5000);
    expect(slot.element.textContent).toBe('');
  });

  it('shows the generic error, with the timeout, when the action rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const slot = statusSlot();
    slot.show('Deleted.', {
      ms: 5000,
      action: undoAction(() => Promise.reject(new Error('port closed'))),
    });
    slot.element.querySelector('button')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(slot.element.textContent).toBe('Something went wrong. Try again.');
    await vi.advanceTimersByTimeAsync(5000);
    expect(slot.element.textContent).toBe('');
  });
});

describe('header', () => {
  it('joins the notebook with the counts and makes the failed count a button', () => {
    const onFailed = vi.fn();
    const onSettings = vi.fn();
    const onNotebook = vi.fn();
    const { element, update } = header({
      onSettings,
      onFailed,
      onNotebook,
      onConnect: vi.fn(),
      onRetryNow: vi.fn(),
    });
    update({ notebookName: 'React', waiting: 3, failed: 1 });
    expect(element.querySelector('.status-line')?.textContent).toBe(
      "React · Not connected · 3 will sync when you connect · 1 didn't sync",
    );
    element.querySelector<HTMLButtonElement>('.link-button')?.click();
    expect(onFailed).toHaveBeenCalledOnce();
    element.querySelector<HTMLButtonElement>('[aria-label="Settings"]')?.click();
    expect(onSettings).toHaveBeenCalledOnce();
    element.querySelector<HTMLButtonElement>('.notebook-button')?.click();
    expect(onNotebook).toHaveBeenCalledOnce();
  });

  it('keeps keyboard focus on the notebook button across updates', () => {
    const { element, update } = header({
      onSettings: vi.fn(),
      onFailed: vi.fn(),
      onNotebook: vi.fn(),
      onConnect: vi.fn(),
      onRetryNow: vi.fn(),
    });
    document.body.append(element);
    update({ notebookName: 'Inbox', waiting: 0, failed: 0 });
    const button = element.querySelector<HTMLButtonElement>('.notebook-button');
    button?.focus();
    update({ notebookName: 'React', waiting: 2, failed: 1 });
    expect(document.activeElement).toBe(button);
    expect(button?.textContent).toBe('React');
    element.remove();
  });

  it('shows only the notebook when nothing is waiting or failed', () => {
    const { element, update } = header({
      onSettings: vi.fn(),
      onFailed: vi.fn(),
      onNotebook: vi.fn(),
      onConnect: vi.fn(),
      onRetryNow: vi.fn(),
    });
    update({ notebookName: 'Inbox', waiting: 0, failed: 0, google: { status: 'connected' } });
    expect(element.querySelector('.status-line')?.textContent).toBe('Inbox');
    expect(element.querySelector<HTMLElement>('.link-button')?.hidden).toBe(true);
  });
});

describe('header sync states', () => {
  const handlers = () => ({
    onSettings: vi.fn(),
    onFailed: vi.fn(),
    onNotebook: vi.fn(),
    onConnect: vi.fn(),
    onRetryNow: vi.fn(),
  });
  const base = { notebookName: 'Inbox', waiting: 3, failed: 1 };
  const lineOf = (element: HTMLElement): string | null | undefined =>
    element.querySelector('.status-line')?.textContent;
  const actionOf = (element: HTMLElement): HTMLButtonElement | null =>
    element.querySelector('.status-action');

  it('shows Syncing while connected and online', () => {
    const { element, update } = header(handlers());
    update({ ...base, google: { status: 'connected' } });
    expect(lineOf(element)).toBe("Inbox · Syncing 3… · 1 didn't sync");
    expect(actionOf(element)?.hidden).toBe(true);
  });

  it('offers Retry now when offline', () => {
    const h = handlers();
    const { element, update } = header(h);
    update({ ...base, google: { status: 'connected' }, offline: true });
    expect(lineOf(element)).toBe("Inbox · Offline · 3 waiting · 1 didn't sync");
    actionOf(element)?.click();
    expect(h.onRetryNow).toHaveBeenCalledOnce();
  });

  it('offers Retry now when Drive is full', () => {
    const { element, update } = header(handlers());
    update({ ...base, google: { status: 'connected', pausedReason: 'driveFull' } });
    expect(lineOf(element)).toContain('Google Drive is full');
    expect(actionOf(element)?.textContent).toBe('Retry now');
  });

  it('offers Reconnect, with the wrong account named', () => {
    const h = handlers();
    const { element, update } = header(h);
    update({ ...base, google: { status: 'reconnect', wrongAccountEmail: 'b@example.com' } });
    expect(lineOf(element)).toContain('b@example.com');
    actionOf(element)?.click();
    expect(h.onConnect).toHaveBeenCalledOnce();
  });

  it('offers Connect even with nothing waiting, and shows Connecting', () => {
    const { element, update } = header(handlers());
    update({ ...base, waiting: 0, failed: 0, google: { status: 'disconnected' } });
    expect(lineOf(element)).toBe('Inbox · Not connected');
    expect(actionOf(element)?.textContent).toBe('Connect');
    update({ ...base, google: { status: 'connecting' } });
    expect(lineOf(element)).toContain('Connecting to Google…');
    expect(actionOf(element)?.hidden).toBe(true);
  });

  it('starts the reconnect line with Reconnect Google', () => {
    const { element, update } = header(handlers());
    update({ ...base, failed: 0, google: { status: 'reconnect' } });
    expect(lineOf(element)).toBe('Inbox · Reconnect Google');
    update({ ...base, failed: 0, google: { status: 'reconnect', wrongAccountEmail: 'b@x.com' } });
    expect(lineOf(element)).toMatch(/^Inbox · Reconnect Google · .*b@x\.com/);
  });

  it('links to the Doc only when connected and the Doc exists, and to the Drive folder', () => {
    const { element, update } = header(handlers());
    const links = (): (string | null)[] =>
      Array.from(element.querySelectorAll('a:not([hidden])'), (a) => a.getAttribute('href'));
    update({ ...base, google: { status: 'connected', folderId: 'f1' } });
    expect(links()).toEqual(['https://drive.google.com/drive/folders/f1']);
    update({ ...base, google: { status: 'connected', folderId: 'f1' }, docId: 'd1' });
    expect(links()).toEqual([
      'https://docs.google.com/document/d/d1',
      'https://drive.google.com/drive/folders/f1',
    ]);
    update({ ...base, google: { status: 'reconnect', folderId: 'f1' }, docId: 'd1' });
    expect(links()).toEqual(['https://drive.google.com/drive/folders/f1']);
  });

  it('moves focus to the notebook button when the focused action disappears', () => {
    const { element, update } = header(handlers());
    document.body.append(element);
    const state = { ...base, google: { status: 'connected' as const }, offline: true };
    update(state);
    actionOf(element)?.focus();
    update({ ...state, offline: false });
    expect(document.activeElement).toBe(element.querySelector('.notebook-button'));
    element.remove();
  });

  it('keeps focus on the action button across updates', () => {
    const { element, update } = header(handlers());
    document.body.append(element);
    const state = { ...base, google: { status: 'connected' as const }, offline: true };
    update(state);
    const button = actionOf(element);
    button?.focus();
    update({ ...state, waiting: 2 });
    expect(document.activeElement).toBe(button);
    element.remove();
  });
});

describe('failed row Retry', () => {
  it('shows Retry only on a failed note and calls onRetry with it', () => {
    const onRetry = vi.fn(() => Promise.resolve());
    const actions = { onMove: vi.fn(), onDelete: vi.fn(), onRetry };
    expect(noteRow(note(), NOW, actions).querySelector('.retry-button')).toBeNull();
    const failed = note({ sync: 'failed', syncReason: 'google-retry-limit' });
    noteRow(failed, NOW, actions).querySelector<HTMLButtonElement>('.retry-button')?.click();
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(failed);
  });
});

describe('parseChanged', () => {
  it('reads a list of note IDs', () => {
    expect(parseChanged({ changed: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(parseChanged({ changed: [] })).toEqual([]);
  });

  it('treats "all" and anything unexpected as a full refresh', () => {
    expect(parseChanged({ changed: 'all' })).toBe('all');
    expect(parseChanged({ changed: [1] })).toBe('all');
    expect(parseChanged(null)).toBe('all');
    expect(parseChanged('x')).toBe('all');
  });
});

describe('not-connected banner', () => {
  const WARNING = 'Please connect your Google account.';
  let googleState: { status: string } | undefined;

  function mockBrowser(): void {
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: (key: string) =>
            Promise.resolve(key === 'google' && googleState ? { google: googleState } : {}),
        },
        onChanged: { addListener: () => undefined, removeListener: () => undefined },
      },
      runtime: { getPlatformInfo: () => Promise.resolve({ os: 'linux' }) },
      commands: { getAll: () => Promise.resolve([]) },
    });
  }

  async function show(notes: Note[], google?: { status: string }) {
    googleState = google;
    vi.mocked(db.listNotes).mockResolvedValue(notes);
    vi.mocked(db.listFirstPage).mockResolvedValue(notes.slice(0, 100));
    const root = document.createElement('div');
    document.body.append(root);
    const view = renderList(root, { onSettings: () => undefined, onNotebook: () => undefined });
    await vi.waitFor(() => expect(root.querySelector('.status-line')).not.toBeNull());
    await vi.waitFor(() => expect(db.listNotes).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { root, view };
  }

  it('shows the first page before the full list loads, with no counts yet', async () => {
    googleState = undefined;
    const first = note({ id: 'first', sync: 'failed' });
    vi.mocked(db.listFirstPage).mockResolvedValue([first]);
    let release: (all: Note[]) => void = () => undefined;
    vi.mocked(db.listNotes).mockReturnValue(new Promise((resolve) => (release = resolve)));
    const root = document.createElement('div');
    document.body.append(root);
    renderList(root, { onSettings: () => undefined, onNotebook: () => undefined });
    await vi.waitFor(() => expect(root.querySelector('.note')).not.toBeNull());
    expect(root.querySelector('.link-button')?.hasAttribute('hidden')).toBe(true);
    release([first, note({ id: 'second', sync: 'failed', createdAt: 1 })]);
    await vi.waitFor(() => expect(root.querySelectorAll('.note')).toHaveLength(2));
    expect(root.querySelector('.link-button')?.hasAttribute('hidden')).toBe(false);
  });

  describe('snapshot first paint', () => {
    const snapshotRow = (id: string, plain: string) => ({
      id,
      notebookId: 'inbox',
      type: 'text' as const,
      plain,
      title: 'T',
      url: 'https://example.com',
      createdAt: NOW,
      sync: 'synced' as const,
    });
    let snapshot: unknown;

    beforeEach(() => {
      snapshot = {
        at: 1,
        notebookId: 'inbox',
        notebookName: 'Inbox',
        all: [snapshotRow('all-1', 'from all')],
        notebook: [snapshotRow('snap-1', 'from snapshot')],
      };
      vi.stubGlobal('chrome', {
        storage: {
          local: { get: () => Promise.resolve({}) },
          session: {
            get: () => Promise.resolve(snapshot === undefined ? {} : { listSnapshot: snapshot }),
          },
          onChanged: { addListener: () => undefined, removeListener: () => undefined },
        },
        runtime: { getPlatformInfo: () => Promise.resolve({ os: 'linux' }) },
        commands: { getAll: () => Promise.resolve([]) },
      });
    });

    function open(): HTMLElement {
      const root = document.createElement('div');
      document.body.append(root);
      renderList(root, { onSettings: () => undefined, onNotebook: () => undefined });
      return root;
    }

    it('paints the snapshot before IndexedDB answers, with no counts', async () => {
      vi.mocked(db.listFirstPage).mockReturnValue(new Promise(() => undefined));
      vi.mocked(db.listNotes).mockReturnValue(new Promise(() => undefined));
      const root = open();
      await vi.waitFor(() =>
        expect(root.querySelector('.snippet')?.textContent).toBe('from snapshot'),
      );
      expect(root.querySelector('.link-button')?.hasAttribute('hidden')).toBe(true);
    });

    it('paints the all-notebooks rows when the filter is "all"', async () => {
      vi.mocked(db.listFirstPage).mockReturnValue(new Promise(() => undefined));
      vi.mocked(db.listNotes).mockReturnValue(new Promise(() => undefined));
      vi.stubGlobal('chrome', {
        ...chrome,
        storage: {
          ...chrome.storage,
          local: {
            get: (key: string) =>
              Promise.resolve(key === 'listFilter' ? { listFilter: 'all' } : {}),
          },
        },
      });
      const root = open();
      await vi.waitFor(() => expect(root.querySelector('.snippet')?.textContent).toBe('from all'));
    });

    it('ignores a snapshot of another notebook and reads IndexedDB instead', async () => {
      snapshot = { ...(snapshot as object), notebookId: 'other' };
      vi.mocked(db.listFirstPage).mockResolvedValue([note({ id: 'db-1', plain: 'from db' })]);
      vi.mocked(db.listNotes).mockResolvedValue([note({ id: 'db-1', plain: 'from db' })]);
      const root = open();
      await vi.waitFor(() => expect(root.querySelector('.snippet')?.textContent).toBe('from db'));
      expect(root.querySelectorAll('.note')).toHaveLength(1);
    });

    it('renders from IndexedDB when there is no snapshot', async () => {
      snapshot = undefined;
      vi.mocked(db.listFirstPage).mockResolvedValue([note({ plain: 'from db' })]);
      vi.mocked(db.listNotes).mockResolvedValue([note({ plain: 'from db' })]);
      const root = open();
      await vi.waitFor(() => expect(root.querySelector('.snippet')?.textContent).toBe('from db'));
    });

    it('corrects a stale snapshot, keeping the rows IndexedDB confirms', async () => {
      const same = note({ id: 'snap-1', plain: 'from snapshot', createdAt: NOW });
      snapshot = { ...(snapshot as object), notebook: [{ ...same }] };
      const fresh = [note({ id: 'new', plain: 'new one', createdAt: NOW + 1 }), same];
      let release: (rows: Note[]) => void = () => undefined;
      vi.mocked(db.listFirstPage).mockReturnValue(new Promise((resolve) => (release = resolve)));
      vi.mocked(db.listNotes).mockResolvedValue(fresh);
      const root = open();
      await vi.waitFor(() => expect(root.querySelector('.note')).not.toBeNull());
      const kept = root.querySelector('[data-note-id="snap-1"]');
      release(fresh);
      await vi.waitFor(() => expect(root.querySelectorAll('.note')).toHaveLength(2));
      expect(root.querySelector('[data-note-id="snap-1"]')).toBe(kept);
    });

    it('removes a snapshot row that IndexedDB no longer has', async () => {
      const kept = note({ id: 'kept', plain: 'kept' });
      snapshot = {
        ...(snapshot as object),
        notebook: [snapshotRow('gone', 'gone'), snapshotRow('kept', 'kept')],
      };
      vi.mocked(db.listFirstPage).mockResolvedValue([kept]);
      vi.mocked(db.listNotes).mockResolvedValue([kept]);
      const root = open();
      await vi.waitFor(() => expect(root.querySelectorAll('.note')).toHaveLength(1));
      expect(root.querySelector('[data-note-id="gone"]')).toBeNull();
    });

    it('ignores the snapshot for "failed" and shows the failed notes from the full list', async () => {
      vi.stubGlobal('chrome', {
        ...chrome,
        storage: {
          ...chrome.storage,
          local: {
            get: (key: string) =>
              Promise.resolve(key === 'listFilter' ? { listFilter: 'failed' } : {}),
          },
        },
      });
      const failed = note({ id: 'bad', plain: 'failed one', sync: 'failed' });
      vi.mocked(db.listNotes).mockResolvedValue([failed, note({ id: 'ok' })]);
      const root = open();
      await vi.waitFor(() => expect(root.querySelectorAll('.note')).toHaveLength(1));
      expect(root.querySelector('.snippet')?.textContent).toBe('failed one');
      expect(db.listFirstPage).not.toHaveBeenCalled();
    });

    it('does not paint the snapshot when it is of another notebook, even for "all"', async () => {
      snapshot = { ...(snapshot as object), notebookId: 'other' };
      vi.stubGlobal('chrome', {
        ...chrome,
        storage: {
          ...chrome.storage,
          local: {
            get: (key: string) =>
              Promise.resolve(key === 'listFilter' ? { listFilter: 'all' } : {}),
          },
        },
      });
      vi.mocked(db.listFirstPage).mockReturnValue(new Promise(() => undefined));
      vi.mocked(db.listNotes).mockReturnValue(new Promise(() => undefined));
      const root = open();
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(root.querySelector('.note')).toBeNull();
    });

    it('survives a session read that throws', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.stubGlobal('chrome', {
        ...chrome,
        storage: { ...chrome.storage, session: { get: () => Promise.reject(new Error('no')) } },
      });
      vi.mocked(db.listFirstPage).mockResolvedValue([note({ plain: 'from db' })]);
      vi.mocked(db.listNotes).mockResolvedValue([note({ plain: 'from db' })]);
      const root = open();
      await vi.waitFor(() => expect(root.querySelector('.snippet')?.textContent).toBe('from db'));
    });
  });

  beforeEach(() => {
    mockBrowser();
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('shows with the plural count while disconnected', async () => {
    const { root } = await show([
      note({ id: 'a', sync: 'pending' }),
      note({ id: 'b', sync: 'pending' }),
    ]);
    expect(root.querySelector('.banner')?.textContent).toBe(
      `${WARNING} 2 notes are waiting to be saved to Google Docs.Connect`,
    );
  });

  it('uses the singular for one note and shows after access is lost', async () => {
    const { root } = await show([note({ sync: 'pending' })], { status: 'reconnect' });
    expect(root.querySelector('.banner span')?.textContent).toBe(
      `${WARNING} 1 note is waiting to be saved to Google Docs.`,
    );
  });

  it('has no Dismiss button', async () => {
    const { root } = await show([note({ sync: 'pending' })]);
    expect(root.querySelectorAll('.banner:first-child button')).toHaveLength(1);
  });

  it('stays hidden when nothing is waiting', async () => {
    const { root } = await show([note({ sync: 'synced' })]);
    expect(root.querySelector('.banner span')?.textContent).toBe('Last backup: Never');
    expect(root.querySelectorAll('.banner')).toHaveLength(1);
  });

  it('shows the backup reminder, due when never exported, with Export now', async () => {
    const { root } = await show([note({ sync: 'synced' })]);
    const banner = root.querySelector('.banner');
    expect(banner?.classList.contains('due')).toBe(true);
    expect(banner?.querySelector('button')?.textContent).toBe('Export now');
  });

  it('stays hidden while connected', async () => {
    const { root } = await show([note({ sync: 'pending' })], { status: 'connected' });
    expect(root.querySelector('.banner')).toBeNull();
  });

  it('is removed once Google connects, and moves focus to search', async () => {
    const { root, view } = await show([note({ sync: 'pending' })]);
    root.querySelector<HTMLElement>('.banner button')?.focus();
    googleState = { status: 'connected' };
    view.refresh();
    await vi.waitFor(() => expect(root.querySelector('.banner')).toBeNull());
    expect(document.activeElement).toBe(root.querySelector('.search'));
  });
});
