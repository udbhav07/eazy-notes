import { header } from '../components/header.ts';
import { noteRow } from '../components/noteRow.ts';
import { INBOX_ID, LIST_BATCH_SIZE, SEARCH_DEBOUNCE_MS } from '../../shared/constants.ts';
import { errorMessage, noNotesYet, showing, text, type Platform } from '../../shared/copy.ts';
import { getNote, getThumb, listNotebooks, listNotes } from '../../shared/db.ts';
import { local, type ListFilter } from '../../shared/storage.ts';
import type { Note } from '../../shared/types.ts';

const SAVE_COMMAND = 'save-selection';
const SCROLL_LOAD_MARGIN_PX = 200;

/** What a `{changed}` broadcast names: every row, or just these note IDs. */
export type ChangedNotes = 'all' | readonly string[];
export type ViewHandle = { refresh: (changed?: ChangedNotes) => void; dispose: () => void };

/** Reads a `BroadcastChannel(DB_CHANNEL)` payload; anything unexpected means "all". */
export function parseChanged(message: unknown): ChangedNotes {
  const changed =
    typeof message === 'object' && message !== null && 'changed' in message
      ? message.changed
      : undefined;
  return Array.isArray(changed) && changed.every((id) => typeof id === 'string') ? changed : 'all';
}

/** Case-insensitive match on text, page title and address (M-27). */
export function matchesQuery(note: Note, query: string): boolean {
  const needle = query.toLowerCase();
  return [note.plain, note.title, note.url].some((field) => field.toLowerCase().includes(needle));
}

/** Notes in the chosen filter (M-28) that match the search, in the order given. */
export function visibleNotes(
  notes: readonly Note[],
  filter: ListFilter,
  activeId: string,
  query: string,
): Note[] {
  const needle = query.trim();
  return notes.filter((note) => {
    if (filter === 'active' && note.notebookId !== activeId) return false;
    if (filter === 'failed' && note.sync !== 'failed') return false;
    return needle === '' || matchesQuery(note, needle);
  });
}

export function countSync(notes: readonly Note[]): { waiting: number; failed: number } {
  return {
    waiting: notes.filter((note) => note.sync === 'pending').length,
    failed: notes.filter((note) => note.sync === 'failed').length,
  };
}

/** The empty-state text for a list with no rows (M-31). */
export function emptyText(
  filter: ListFilter,
  query: string,
  saveShortcut: string,
  platform: Platform,
): string {
  return query.trim() !== '' || filter === 'failed'
    ? text.noMatches
    : noNotesYet(saveShortcut, platform);
}

async function readSaveShortcut(): Promise<string> {
  try {
    const commands = await chrome.commands.getAll();
    return commands.find((command) => command.name === SAVE_COMMAND)?.shortcut ?? '';
  } catch (error) {
    console.error('[popup] commands.getAll failed', error);
    return '';
  }
}

async function readPlatform(): Promise<Platform> {
  try {
    return (await chrome.runtime.getPlatformInfo()).os === 'mac' ? 'mac' : 'other';
  } catch (error) {
    console.error('[popup] getPlatformInfo failed', error);
    return 'other';
  }
}

async function readActive(): Promise<{ id: string; name: string }> {
  const [notebooks, stored] = await Promise.all([listNotebooks(), local.activeNotebookId.get()]);
  const id = stored ?? INBOX_ID;
  return { id, name: notebooks.find((notebook) => notebook.id === id)?.name ?? text.inboxName };
}

function filterOption(value: ListFilter): HTMLOptionElement {
  const option = document.createElement('option');
  option.value = value;
  return option;
}

const isListFilter = (value: string): value is ListFilter =>
  value === 'active' || value === 'all' || value === 'failed';

/** The note list (M-24..M-31): reads IndexedDB directly; its only write is `listFilter`. */
export function renderList(
  root: HTMLElement,
  handlers: { onSettings: () => void; onNotebook: () => void },
): ViewHandle {
  let loaded = false;
  let disposed = false;
  let notes: Note[] = [];
  let active: { id: string; name: string } = { id: INBOX_ID, name: text.inboxName };
  let filter: ListFilter = 'active';
  let query = '';
  let matches: Note[] = [];
  let shown = LIST_BATCH_SIZE;
  let saveShortcut = '';
  let platform: Platform = 'other';
  let rows = new Map<string, { signature: string; li: HTMLLIElement }>();
  const thumbUrls = new Map<string, string>();
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();

  const head = header({
    onSettings: handlers.onSettings,
    onNotebook: handlers.onNotebook,
    onFailed: () => selectFilter('failed'),
  });
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'search';
  search.setAttribute('aria-label', text.searchNotes);
  const filterSelect = document.createElement('select');
  filterSelect.setAttribute('aria-label', text.filterNotes);
  const activeOption = filterOption('active');
  const allOption = filterOption('all');
  allOption.textContent = text.allNotebooks;
  const failedOption = filterOption('failed');
  failedOption.textContent = text.didntSyncFilter;
  filterSelect.append(activeOption, allOption, failedOption);
  const controls = document.createElement('div');
  controls.className = 'controls';
  controls.append(search, filterSelect);
  const results = document.createElement('div');
  results.className = 'results';
  const list = document.createElement('ul');
  list.className = 'notes';
  const empty = document.createElement('p');
  empty.className = 'empty';
  root.replaceChildren(head.element, controls, results);

  const dropThumbsExcept = (keep: ReadonlyMap<string, unknown>): void => {
    for (const [id, url] of thumbUrls) {
      if (keep.has(id)) continue;
      URL.revokeObjectURL(url);
      thumbUrls.delete(id);
    }
  };

  const loadThumb = (li: HTMLLIElement, image: HTMLImageElement, noteId: string): void => {
    getThumb(noteId)
      .then((blob) => {
        // The row may have been replaced or removed while the read ran.
        if (!blob || disposed || rows.get(noteId)?.li !== li || thumbUrls.has(noteId)) return;
        const url = URL.createObjectURL(blob);
        thumbUrls.set(noteId, url);
        image.src = url;
      })
      .catch((error: unknown) => {
        console.error('[popup] thumbnail read failed', error);
      });
  };

  const buildRow = (note: Note, now: number): HTMLLIElement => {
    const li = noteRow(note, now);
    const image = li.querySelector('img');
    if (image) {
      const url = thumbUrls.get(note.id);
      if (url === undefined) loadThumb(li, image, note.id);
      else image.src = url;
    }
    return li;
  };

  // Re-inserting rows drops keyboard focus to <body>. Focus returns to the same control, in the
  // rebuilt row if the row changed, or to the search box if the row left the list.
  const rememberFocus = (): (() => void) => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) return () => undefined;
    const row = focused.closest('li');
    const noteId = row?.dataset.noteId;
    const controlIndex = Array.from(row?.querySelectorAll('a, button') ?? []).indexOf(focused);
    return () => {
      if (document.activeElement === focused) return;
      if (noteId === undefined) {
        if (focused.isConnected) focused.focus({ preventScroll: true });
        return;
      }
      const rebuilt = rows.get(noteId)?.li.querySelectorAll<HTMLElement>('a, button')[controlIndex];
      (rebuilt ?? search).focus({ preventScroll: true });
    };
  };

  // Keeps rows whose data is unchanged, so their thumbnails and the scroll position survive.
  const reconcile = (resetScroll: boolean): void => {
    matches = visibleNotes(notes, filter, active.id, query);
    const visible = matches.slice(0, shown);
    if (visible.length === 0) {
      rows = new Map();
      dropThumbsExcept(rows);
      empty.textContent = emptyText(filter, query, saveShortcut, platform);
      results.replaceChildren(empty);
      return;
    }
    const now = Date.now();
    const next = new Map<string, { signature: string; li: HTMLLIElement }>();
    for (const note of visible) {
      const signature = JSON.stringify(note);
      const old = rows.get(note.id);
      next.set(
        note.id,
        old?.signature === signature ? old : { signature, li: buildRow(note, now) },
      );
    }
    const scrollTop = results.scrollTop;
    const restoreFocus = rememberFocus();
    rows = next;
    dropThumbsExcept(next);
    list.replaceChildren(...Array.from(next.values(), (row) => row.li));
    if (list.parentNode !== results) results.replaceChildren(list);
    restoreFocus();
    results.scrollTop = resetScroll ? 0 : scrollTop;
  };

  const readChanged = async (changed: ChangedNotes): Promise<void> => {
    if (changed === 'all' || !loaded) {
      notes = await listNotes();
      return;
    }
    const fetched = await Promise.all(changed.map((id) => getNote(id)));
    const ids = new Set(changed);
    notes = notes.filter((note) => !ids.has(note.id));
    for (const note of fetched) {
      if (note !== undefined && note.deletedAt === undefined) notes.push(note);
    }
    notes.sort((a, b) => b.createdAt - a.createdAt);
  };

  const apply = async (changed: ChangedNotes): Promise<void> => {
    if (!loaded) {
      [saveShortcut, platform] = await Promise.all([readSaveShortcut(), readPlatform()]);
      filter = (await local.listFilter.get()) ?? 'active';
    }
    active = await readActive();
    await readChanged(changed);
    if (disposed) return;
    loaded = true;
    activeOption.textContent = showing(active.name);
    filterSelect.value = filter;
    head.update({ notebookName: active.name, ...countSync(notes) });
    reconcile(false);
  };

  const showError = (error: unknown): void => {
    console.error('[popup] list read failed', error);
    empty.textContent = errorMessage('internal', 'other');
    results.replaceChildren(empty);
  };

  // One refresh at a time, in arrival order, so an ID update never lands on stale rows.
  const refresh = (changed: ChangedNotes = 'all'): void => {
    queue = queue.then(() => apply(changed)).catch(showError);
  };

  function selectFilter(next: ListFilter): void {
    filter = next;
    filterSelect.value = next;
    shown = LIST_BATCH_SIZE;
    reconcile(true);
    local.listFilter.set(next).catch((error: unknown) => {
      console.error('[popup] listFilter write failed', error);
    });
  }

  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = search.value;
      shown = LIST_BATCH_SIZE;
      reconcile(true);
    }, SEARCH_DEBOUNCE_MS);
  });
  filterSelect.addEventListener('change', () => {
    if (isListFilter(filterSelect.value)) selectFilter(filterSelect.value);
  });
  results.addEventListener('scroll', () => {
    const nearEnd =
      results.scrollTop + results.clientHeight >= results.scrollHeight - SCROLL_LOAD_MARGIN_PX;
    if (!nearEnd || shown >= matches.length) return;
    shown += LIST_BATCH_SIZE;
    reconcile(false);
  });

  refresh();
  return {
    refresh,
    dispose: () => {
      disposed = true;
      clearTimeout(searchTimer);
      dropThumbsExcept(new Map());
    },
  };
}
