// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as db from '../../../src/shared/db.ts';
import { statusSlot } from '../../../src/popup/components/statusSlot.ts';
import { header } from '../../../src/popup/components/header.ts';
import {
  isOpenableUrl,
  siteName,
  noteRow,
  syncState,
} from '../../../src/popup/components/noteRow.ts';
import {
  countSync,
  emptyText,
  matchesQuery,
  normalizeFilter,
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

  it('keeps waiting and failed notes, in any notebook, for "unsynced"', () => {
    expect(visibleNotes(all, 'unsynced', 'inbox', '')).toEqual([react, waiting]);
  });

  it('keeps one notebook, whichever is active, for "nb:<id>"', () => {
    expect(visibleNotes(all, 'nb:react', 'inbox', '')).toEqual([react, waiting]);
    expect(visibleNotes(all, 'nb:inbox', 'react', '')).toEqual([inbox]);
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
    expect(emptyText('unsynced', '', 'Ctrl+Shift+X', 'other')).toBe('No notes match');
  });
});

describe('normalizeFilter', () => {
  const ids = new Set(['inbox', 'react']);

  it('reads the old "Didn\'t sync" value as Not synced', () => {
    expect(normalizeFilter('failed', 'inbox', ids)).toBe('unsynced');
    expect(normalizeFilter('unsynced', 'inbox', ids)).toBe('unsynced');
  });

  it('keeps another notebook, and reads the current one as "active"', () => {
    expect(normalizeFilter('nb:react', 'inbox', ids)).toBe('nb:react');
    expect(normalizeFilter('nb:inbox', 'inbox', ids)).toBe('active');
  });

  it('falls back to "active" for a deleted notebook or anything unknown', () => {
    expect(normalizeFilter('nb:gone', 'inbox', ids)).toBe('active');
    expect(normalizeFilter(undefined, 'inbox', ids)).toBe('active');
    expect(normalizeFilter('all', 'inbox', ids)).toBe('all');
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

describe('siteName', () => {
  it('gives the host of web pages, without www', () => {
    expect(siteName('https://www.example.com/a?b')).toBe('example.com');
    expect(siteName('http://docs.example.org/')).toBe('docs.example.org');
  });

  it('gives nothing for other pages', () => {
    expect(siteName('file:///tmp/a.pdf')).toBeUndefined();
    expect(siteName('chrome://settings')).toBeUndefined();
    expect(siteName('')).toBeUndefined();
  });
});

describe('syncState', () => {
  it('labels each state', () => {
    expect(syncState(note({ sync: 'synced' }))).toEqual({ icon: '✓', label: 'Synced' });
    expect(syncState(note({ sync: 'pending' }))).toEqual({ icon: '⏳', label: 'Waiting to sync' });
    expect(syncState(note({ sync: 'failed', syncReason: 'google-doc-too-big' }))).toEqual({
      icon: '⚠',
      label: "Sync failed: The Doc reached Google's size limit. Move this note to a new notebook.",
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
    noteRow(target, NOW, { onMove, onDelete: vi.fn(), onRetry: vi.fn(), onCopy: vi.fn() })
      .querySelector<HTMLButtonElement>('.move-button')
      ?.click();
    expect(onMove).toHaveBeenCalledExactlyOnceWith(target);
  });

  it('disables both buttons until the delete reply is in', async () => {
    let reply: () => void = () => undefined;
    const onDelete = vi.fn(() => new Promise<void>((resolve) => (reply = resolve)));
    const row = noteRow(note(), NOW, {
      onMove: vi.fn(),
      onDelete,
      onRetry: vi.fn(),
      onCopy: vi.fn(),
    });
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
    expect(slot.element.textContent).toBe(
      'Something went wrong. Try again. If it keeps happening, use Copy debug info in Settings and contact Support.',
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(slot.element.textContent).toBe('');
  });
});

describe('header', () => {
  const handlers = () => ({
    onSettings: vi.fn(),
    onFailed: vi.fn(),
    onNotebook: vi.fn(),
    onConnect: vi.fn(),
    onRetryNow: vi.fn(),
    onDriveSync: vi.fn(),
    onCreateNotebook: vi.fn((): Promise<string | undefined> => Promise.resolve(undefined)),
  });
  const base = { notebookName: 'Inbox', waiting: 3, failed: 1, driveSync: true };
  const lineOf = (element: HTMLElement): string | null | undefined =>
    element.querySelector('.status-line')?.textContent;
  const actionOf = (element: HTMLElement): HTMLButtonElement | null =>
    element.querySelector('.status-action');
  const warningOf = (element: HTMLElement): string | undefined => {
    const bar = element.querySelector<HTMLElement>('.warn-bar');
    return bar?.hidden === false ? (bar.querySelector('.warn-text')?.textContent ?? '') : undefined;
  };

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('labels the notebook button and wires the failed count, Settings and the picker', () => {
    const h = handlers();
    const { element, update } = header(h);
    document.body.append(element);
    update({ ...base, google: { status: 'connected' } });
    const notebook = element.querySelector<HTMLButtonElement>('.notebook-button');
    expect(notebook?.textContent).toBe('Inbox');
    const labelIds = notebook?.getAttribute('aria-labelledby')?.split(' ') ?? [];
    expect(labelIds.map((id) => document.getElementById(id)?.textContent).join(' ')).toBe(
      'Current notebook Inbox',
    );
    element.querySelector<HTMLButtonElement>('.link-button')?.click();
    expect(h.onFailed).toHaveBeenCalledOnce();
    element.querySelector<HTMLButtonElement>('[aria-label="Settings"]')?.click();
    expect(h.onSettings).toHaveBeenCalledOnce();
    notebook?.click();
    expect(h.onNotebook).toHaveBeenCalledOnce();
  });

  it('keeps keyboard focus on the notebook button across updates', () => {
    const { element, update } = header(handlers());
    document.body.append(element);
    update({ ...base, waiting: 0, failed: 0 });
    const button = element.querySelector<HTMLButtonElement>('.notebook-button');
    button?.focus();
    update({ ...base, notebookName: 'React' });
    expect(document.activeElement).toBe(button);
    expect(button?.textContent).toBe('React');
  });

  it('creates a notebook from the + form, and shows its error', async () => {
    const h = handlers();
    h.onCreateNotebook.mockResolvedValueOnce('That name is taken');
    const { element, update } = header(h);
    document.body.append(element);
    update(base);
    const add = element.querySelector<HTMLButtonElement>('[aria-label="New notebook"]');
    const form = element.querySelector<HTMLElement>('.new-notebook');
    expect(form?.hidden).toBe(true);
    add?.click();
    expect(form?.hidden).toBe(false);
    expect(add?.getAttribute('aria-expanded')).toBe('true');
    const input = element.querySelector<HTMLInputElement>('[aria-label="New notebook name"]');
    expect(document.activeElement).toBe(input);
    if (input) input.value = 'React';
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() =>
      expect(element.querySelector('.new-notebook .field-error')?.textContent).toBe(
        'That name is taken',
      ),
    );
    expect(h.onCreateNotebook).toHaveBeenCalledWith('React');
    element.querySelector<HTMLButtonElement>('.new-notebook .primary')?.click();
    await vi.waitFor(() => expect(form?.hidden).toBe(true));
    expect(document.activeElement).toBe(add);
  });

  it('turns Drive sync on and off from the switch, and says when it is paused', () => {
    const h = handlers();
    const { element, update } = header(h);
    update({ ...base, google: { status: 'connected' }, driveSync: false });
    const toggle = element.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(lineOf(element)).toBe("Paused · notes are saved on this computer only · 1 didn't sync");
    expect(actionOf(element)?.hidden).toBe(true);
    toggle?.click();
    expect(h.onDriveSync).toHaveBeenCalledWith(true);
    update({ ...base, google: { status: 'connected' } });
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    toggle?.click();
    expect(h.onDriveSync).toHaveBeenLastCalledWith(false);
  });

  it('shows Saving while connected and online, and All synced with nothing waiting', () => {
    const { element, update } = header(handlers());
    update({ ...base, google: { status: 'connected' } });
    expect(lineOf(element)).toBe("Saving 3 notes to Google Docs… · 1 didn't sync");
    expect(actionOf(element)?.hidden).toBe(true);
    update({ ...base, waiting: 0, failed: 0, google: { status: 'connected' } });
    expect(lineOf(element)).toBe('Connected · all notes synced');
    expect(element.querySelector('.status-line')?.getAttribute('data-dot')).toBe('ok');
    expect(warningOf(element)).toBeUndefined();
  });

  it('warns that saving is queued while offline, with Retry now', () => {
    const h = handlers();
    const { element, update } = header(h);
    update({ ...base, failed: 0, google: { status: 'connected' }, offline: true });
    expect(lineOf(element)).toBe('Offline · 3 notes waiting');
    expect(warningOf(element)).toBe(
      'Saving to Google Docs is queued up. Please connect to the Internet.',
    );
    expect(actionOf(element)?.parentElement?.className).toBe('warn-bar');
    actionOf(element)?.click();
    expect(h.onRetryNow).toHaveBeenCalledOnce();
  });

  it('warns that saving is queued while not connected, with Connect', () => {
    const h = handlers();
    const { element, update } = header(h);
    update({ ...base, failed: 0 });
    expect(lineOf(element)).toBe('Not connected · 3 notes waiting');
    expect(warningOf(element)).toBe(
      'Saving to Google Docs is queued up. Please connect your Google account.',
    );
    expect(actionOf(element)?.classList.contains('primary')).toBe(true);
    actionOf(element)?.click();
    expect(h.onConnect).toHaveBeenCalledOnce();
  });

  it('offers Connect without a warning when nothing waits, and shows Connecting', () => {
    const { element, update } = header(handlers());
    update({ ...base, waiting: 0, failed: 0, google: { status: 'disconnected' } });
    expect(lineOf(element)).toBe('Not connected');
    expect(warningOf(element)).toBeUndefined();
    expect(actionOf(element)?.parentElement?.className).toBe('card-top');
    expect(actionOf(element)?.textContent).toBe('Connect');
    update({ ...base, google: { status: 'connecting' } });
    expect(lineOf(element)).toContain('Connecting to Google…');
    expect(actionOf(element)?.hidden).toBe(true);
  });

  it('offers Retry now when Drive is full', () => {
    const { element, update } = header(handlers());
    update({ ...base, google: { status: 'connected', pausedReason: 'driveFull' } });
    expect(warningOf(element)).toContain('Google Drive is full');
    expect(actionOf(element)?.textContent).toBe('Retry now');
  });

  it('offers Reconnect, with the wrong account named', () => {
    const h = handlers();
    const { element, update } = header(h);
    update({ ...base, failed: 0, google: { status: 'reconnect' } });
    expect(warningOf(element)).toBe('Reconnect Google');
    update({ ...base, google: { status: 'reconnect', wrongAccountEmail: 'b@example.com' } });
    expect(warningOf(element)).toMatch(/^Reconnect Google · .*b@example\.com/);
    actionOf(element)?.click();
    expect(h.onConnect).toHaveBeenCalledOnce();
  });

  it('greys out the Doc and Drive links until they have somewhere to go', () => {
    const { element, update } = header(handlers());
    const links = (): (string | null)[] =>
      Array.from(element.querySelectorAll('.big-link'), (a) => a.getAttribute('href'));
    const disabled = (): (string | null)[] =>
      Array.from(element.querySelectorAll('.big-link'), (a) => a.getAttribute('aria-disabled'));
    update({ ...base });
    expect(links()).toEqual([null, null]);
    expect(disabled()).toEqual(['true', 'true']);
    expect(element.querySelector('.big-link')?.textContent).toBe(
      'Open Inbox notebook in Google Docs',
    );
    update({ ...base, google: { status: 'connected', folderId: 'f1' } });
    expect(links()).toEqual([null, 'https://drive.google.com/drive/folders/f1']);
    update({ ...base, google: { status: 'connected', folderId: 'f1' }, docId: 'd1' });
    expect(links()).toEqual([
      'https://docs.google.com/document/d/d1',
      'https://drive.google.com/drive/folders/f1',
    ]);
    expect(disabled()).toEqual([null, null]);
    update({ ...base, google: { status: 'reconnect', folderId: 'f1' }, docId: 'd1' });
    expect(links()).toEqual([null, 'https://drive.google.com/drive/folders/f1']);
    update({
      ...base,
      google: { status: 'connected', folderId: 'f1' },
      docId: 'd1',
      driveSync: false,
    });
    expect(links()).toEqual([null, null]);
  });

  it('moves focus to the switch when the focused action disappears', () => {
    const { element, update } = header(handlers());
    document.body.append(element);
    const state = { ...base, google: { status: 'connected' as const }, offline: true };
    update(state);
    actionOf(element)?.focus();
    update({ ...state, offline: false });
    expect(document.activeElement).toBe(element.querySelector('[role="switch"]'));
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
  });
});

describe('row Copy', () => {
  it('copies a text note through onCopy, and offers no Copy on a screenshot', () => {
    const onCopy = vi.fn();
    const actions = { onMove: vi.fn(), onDelete: vi.fn(), onRetry: vi.fn(), onCopy };
    const target = note();
    const copy = noteRow(target, NOW, actions).querySelector<HTMLButtonElement>('.copy-button');
    expect(copy?.getAttribute('aria-label')).toBe('Copy this note as Markdown');
    copy?.click();
    expect(onCopy).toHaveBeenCalledExactlyOnceWith(target);
    const image = note({ type: 'image', plain: '' });
    expect(noteRow(image, NOW, actions).querySelector('.copy-button')).toBeNull();
  });
});

describe('failed row Retry', () => {
  it('shows Retry only on a failed note and calls onRetry with it', () => {
    const onRetry = vi.fn(() => Promise.resolve());
    const actions = { onMove: vi.fn(), onDelete: vi.fn(), onRetry, onCopy: vi.fn() };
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

describe('list view', () => {
  let googleState: { status: string } | undefined;

  function mockBrowser(): void {
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: (key: string) =>
            Promise.resolve(key === 'google' && googleState ? { google: googleState } : {}),
          set: () => Promise.resolve(),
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

    it('reads a stored "failed" filter as Not synced and shows it from the full list', async () => {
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

  it('shows the warning bar, not a banner, while disconnected with notes waiting', async () => {
    const { root } = await show([
      note({ id: 'a', sync: 'pending' }),
      note({ id: 'b', sync: 'pending' }),
    ]);
    expect(root.querySelector('.warn-bar .warn-text')?.textContent).toBe(
      'Saving to Google Docs is queued up. Please connect your Google account.',
    );
    expect(root.querySelectorAll('.banner')).toHaveLength(0);
  });

  it('shows no backup reminder: Download all notebooks covers it', async () => {
    const { root } = await show([note({ sync: 'synced' })]);
    expect(root.querySelector('.banner')).toBeNull();
    expect(root.textContent).not.toContain('Last backup');
  });

  it('shows the History count and one flat filter with counts per notebook', async () => {
    vi.mocked(db.listNotebooks).mockResolvedValue([
      { id: 'inbox', name: 'Inbox', nameKey: 'inbox', createdAt: 1, lastUsedAt: 1 },
      { id: 'react', name: 'React', nameKey: 'react', createdAt: 2, lastUsedAt: 2 },
    ]);
    const { root } = await show([
      note({ id: 'a', sync: 'pending' }),
      note({ id: 'b', notebookId: 'react' }),
      note({ id: 'c' }),
    ]);
    await vi.waitFor(() =>
      expect(root.querySelector('.history-head')?.textContent).toBe('History2 notes'),
    );
    const options = Array.from(root.querySelectorAll('select option'), (option) => [
      (option as HTMLOptionElement).value,
      option.textContent,
    ]);
    expect(options).toEqual([
      ['all', 'All notebooks (3)'],
      ['unsynced', 'Not synced (1)'],
      ['active', 'Inbox (2)'],
      ['nb:react', 'React (1)'],
    ]);
    vi.mocked(db.listNotebooks).mockResolvedValue([]);
  });

  it('shows "Download <notebook> notebook" only while a notebook is picked', async () => {
    const { root } = await show([note()]);
    const one = (): HTMLButtonElement | null => root.querySelector('.download-button');
    expect(one()?.textContent).toBe('Download Inbox notebook');
    expect(one()?.hidden).toBe(false);
    const select = root.querySelector('select');
    if (select) select.value = 'all';
    select?.dispatchEvent(new Event('change'));
    expect(one()?.hidden).toBe(true);
    expect(root.querySelectorAll('.download-button')[1]?.textContent).toBe(
      'Download all notebooks',
    );
  });
});
