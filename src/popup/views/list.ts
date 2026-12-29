import { openDownloadDialog } from '../components/downloadDialog.ts';
import { header } from '../components/header.ts';
import { icon } from '../components/icons.ts';
import { notebookPicker } from '../components/notebookPicker.ts';
import { noteRow, type RowActions } from '../components/noteRow.ts';
import { statusSlot } from '../components/statusSlot.ts';
import {
  INBOX_ID,
  LIST_BATCH_SIZE,
  ROW_PREVIEW_CHARS,
  SEARCH_DEBOUNCE_MS,
  UNDO_DELETE_MS,
} from '../../shared/constants.ts';
import {
  copiedNotes,
  docAlmostFull,
  downloadNotebook,
  docRecreated,
  errorMessage,
  movedTo,
  noNotesYet,
  notesCount,
  sharingBlocked,
  text,
  type Platform,
} from '../../shared/copy.ts';
import {
  getNote,
  getNotebook,
  getQueueHead,
  getThumb,
  listNotebooks,
  listFirstPage,
  listNotes,
} from '../../shared/db.ts';
import { buildMarkdown, noteAsMarkdown } from '../../shared/markdown.ts';
import { request } from '../../shared/messages.ts';
import {
  local,
  session,
  type GoogleState,
  type ListFilter,
  type ListSnapshot,
  type Notice,
} from '../../shared/storage.ts';
import type { Note, Notebook } from '../../shared/types.ts';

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
    if (filter === 'unsynced' && note.sync === 'synced') return false;
    if (filter.startsWith('nb:') && note.notebookId !== filter.slice(3)) return false;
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
  return query.trim() !== '' || filter === 'unsynced'
    ? text.noMatches
    : noNotesYet(saveShortcut, platform);
}

/** What a row shows; equal signatures mean the existing row can stay as it is. */
function rowSignature(note: Note): string {
  return JSON.stringify([
    note.id,
    note.notebookId,
    note.type,
    note.plain.slice(0, ROW_PREVIEW_CHARS),
    note.title,
    note.url,
    note.createdAt,
    note.sync,
    note.syncReason,
  ]);
}

/** The snapshot rows for the view the popup opens into, or none when it is not that view. */
function snapshotRows(
  snapshot: ListSnapshot | undefined,
  filter: ListFilter,
  activeId: string,
): Note[] | undefined {
  // The header shows the snapshot's notebook name, so a snapshot of another notebook never paints.
  if (!snapshot || snapshot.notebookId !== activeId) return undefined;
  if (filter === 'all') return snapshot.all;
  return filter === 'active' ? snapshot.notebook : undefined;
}

/** The snapshot is a cache: a missing or unreadable one just means the IndexedDB path. */
async function readSnapshot(): Promise<ListSnapshot | undefined> {
  try {
    return await session.listSnapshot.get();
  } catch (error) {
    console.error('[popup] listSnapshot read failed', error);
    return undefined;
  }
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

function readBannerState(): Promise<[GoogleState | undefined, Notice[], boolean]> {
  return Promise.all([
    local.google.get(),
    local.notices.get().then((value) => value ?? []),
    local.driveSync.get().then((value) => value !== false),
  ]);
}

/**
 * The stored filter, made valid: the old "Didn't sync" value reads as Not synced, a deleted
 * notebook falls back to the current one, and the current notebook by ID reads as 'active'.
 */
export function normalizeFilter(
  stored: string | undefined,
  activeId: string,
  notebookIds: ReadonlySet<string>,
): ListFilter {
  if (stored === 'failed' || stored === 'unsynced') return 'unsynced';
  if (stored === 'all') return 'all';
  if (stored?.startsWith('nb:') === true) {
    const id = stored.slice(3);
    if (id !== activeId && notebookIds.has(id)) return `nb:${id}`;
  }
  return 'active';
}

/** Inbox first, then by name, as in the picker. */
function byName(notebooks: readonly Notebook[]): Notebook[] {
  return [...notebooks].sort((a, b) =>
    a.id === INBOX_ID ? -1 : b.id === INBOX_ID ? 1 : a.name.localeCompare(b.name),
  );
}

async function readActive(): Promise<{ id: string; name: string }> {
  const [notebooks, stored] = await Promise.all([listNotebooks(), local.activeNotebookId.get()]);
  const id = stored ?? INBOX_ID;
  return { id, name: notebooks.find((notebook) => notebook.id === id)?.name ?? text.inboxName };
}

function filterOption(value: ListFilter, label: string): HTMLOptionElement {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = label;
  return option;
}

const isListFilter = (value: string): value is ListFilter =>
  value === 'active' || value === 'all' || value === 'unsynced' || value.startsWith('nb:');

/** The note list (M-24..M-31): reads IndexedDB directly; its only write is `listFilter`. */
export function renderList(
  root: HTMLElement,
  handlers: { onSettings: () => void; onNotebook: () => void },
): ViewHandle {
  let loaded = false;
  // False while `notes` holds only the first page: search, filters and counts wait for the rest.
  let complete = false;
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
  let undoNoteId: string | undefined;
  let focusRowAfterUndo: string | undefined;
  let google: GoogleState | undefined;
  let docId: string | undefined;
  let driveSync = true;
  let backoffOffline = false;
  let noticeList: Notice[] = [];
  let notebookList: Notebook[] = [];
  const notebookNames = new Map<string, string>();

  const head = header({
    onSettings: handlers.onSettings,
    onNotebook: handlers.onNotebook,
    onFailed: () => selectFilter('unsynced'),
    onConnect: () => void send({ type: 'connectGoogle' }),
    onRetryNow: () => void send({ type: 'retryNow' }),
    onDriveSync: (on) => void send({ type: 'setDriveSync', on }),
    onCreateNotebook: async (name) => {
      const reply = await request({ type: 'createNotebook', name, makeActive: true });
      return reply.ok ? undefined : reply.error.message;
    },
  });
  const banners = document.createElement('div');
  banners.className = 'banners';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'search';
  search.setAttribute('aria-label', text.searchNotes);
  search.placeholder = `🔍 ${text.searchNotes}`;
  const filterSelect = document.createElement('select');
  filterSelect.setAttribute('aria-label', text.filterNotes);
  const historyCount = document.createElement('span');
  historyCount.className = 'count';
  const historyTitle = document.createElement('h2');
  historyTitle.textContent = text.history;
  const history = document.createElement('div');
  history.className = 'history-head';
  history.append(historyTitle, historyCount);
  const controls = document.createElement('div');
  controls.className = 'controls';
  controls.append(search, filterSelect);
  const listButton = (label: string, className: string): HTMLButtonElement => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className;
    node.textContent = label;
    return node;
  };
  const copyShown = listButton(text.copyShownMarkdown, 'copy-shown');
  const downloadOne = listButton('', 'download-button');
  const downloadOneLabel = document.createElement('span');
  downloadOne.append(icon('download'), downloadOneLabel);
  const downloadAll = listButton('', 'download-button');
  const downloadAllLabel = document.createElement('span');
  downloadAllLabel.textContent = text.downloadAll;
  downloadAll.append(icon('download'), downloadAllLabel);
  const listActions = document.createElement('div');
  listActions.className = 'list-actions';
  listActions.append(downloadOne, downloadAll, copyShown);
  const results = document.createElement('div');
  results.className = 'results';
  const list = document.createElement('ul');
  list.className = 'notes';
  const empty = document.createElement('p');
  empty.className = 'empty';
  // Before the rows, so Tab reaches Undo after the filters and not after 100 rows.
  const status = statusSlot();
  root.replaceChildren(
    head.element,
    banners,
    history,
    controls,
    status.element,
    listActions,
    results,
  );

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

  const moveNoteTo = async (
    note: Note,
    target: { notebookId: string } | { newNotebookName: string },
    close: () => void,
  ): Promise<string | undefined> => {
    const reply = await request({ type: 'moveNote', noteId: note.id, ...target });
    if (!reply.ok) return reply.error.message;
    const name =
      'newNotebookName' in target
        ? target.newNotebookName
        : (await listNotebooks()).find((notebook) => notebook.id === target.notebookId)?.name;
    status.show(movedTo(name ?? text.inboxName), { ms: UNDO_DELETE_MS });
    close();
    return undefined;
  };

  // The picker takes the popup's place until it is picked or dismissed; the list keeps updating.
  const openMove = (note: Note): void => {
    const saved = Array.from(root.childNodes);
    const scrollTop = root.scrollTop;
    const close = (): void => {
      root.replaceChildren(...saved);
      root.scrollTop = scrollTop;
      const button = rows.get(note.id)?.li.querySelector<HTMLElement>('.move-button');
      (button ?? search).focus({ preventScroll: true });
    };
    const picker = notebookPicker({
      mode: 'move',
      current: note.notebookId,
      onPick: (notebookId) => moveNoteTo(note, { notebookId }, close),
      onCreate: (name) => moveNoteTo(note, { newNotebookName: name }, close),
      onExit: close,
    });
    root.replaceChildren(picker.element);
    picker.focus();
  };

  const deleteRow = async (note: Note): Promise<void> => {
    const reply = await request({ type: 'deleteNote', noteId: note.id });
    if (!reply.ok) return status.show(reply.error.message, { ms: UNDO_DELETE_MS });
    undoNoteId = note.id;
    status.show(note.sync === 'synced' ? text.deletedStillInDocs : text.deleted, {
      ms: UNDO_DELETE_MS,
      action: {
        label: text.undo,
        run: async () => {
          const undone = await request({ type: 'undoDelete', noteId: note.id });
          return undone.ok ? undefined : undone.error.message;
        },
      },
      onClear: ({ reason, hadFocus }) => {
        undoNoteId = undefined;
        // Undo disables its button while the reply is pending, and Chrome may drop focus to <body>
        // before the slot clears, so after Undo that counts as "had focus" too.
        const focusLost =
          hadFocus || (reason === 'done' && document.activeElement === document.body);
        if (disposed || !focusLost) return;
        // After Undo the row is back once the broadcast is read; until then the search box holds focus.
        search.focus({ preventScroll: true });
        if (reason !== 'done') return;
        focusRowAfterUndo = note.id;
        // Re-read the restored note now instead of waiting for its broadcast, so the row exists
        // before focus moves; the broadcast later re-applies the same row.
        queue = queue
          .then(() => apply([note.id]))
          .then(focusRestoredRow)
          .catch(showError);
      },
    });
    status.focusAction();
  };

  // A note deleted mid-sync can still turn synced while Undo is on screen (M-26).
  const syncUndoText = async (): Promise<void> => {
    if (undoNoteId === undefined) return;
    const deleted = await getNote(undoNoteId);
    if (deleted?.deletedAt !== undefined && deleted.sync === 'synced') {
      status.setMessage(text.deletedStillInDocs);
    }
  };

  function send(message: Parameters<typeof request>[0]): Promise<void> {
    return request(message).then(
      (reply) => {
        if (!reply.ok) status.show(reply.error.message, { ms: UNDO_DELETE_MS });
      },
      (error: unknown) => {
        console.error('[popup] request failed', error);
        status.show(errorMessage('internal', platform), { ms: UNDO_DELETE_MS });
      },
    );
  }

  const copyText = (markdown: string, done: string): void => {
    navigator.clipboard.writeText(markdown).then(
      () => status.show(done, { ms: UNDO_DELETE_MS }),
      (error: unknown) => {
        console.error('[popup] clipboard write failed', error);
        status.show(errorMessage('internal', platform), { ms: UNDO_DELETE_MS });
      },
    );
  };

  // Copies what the list shows now: the filter and the search both apply.
  copyShown.addEventListener('click', () => {
    if (matches.length === 0) {
      status.show(text.nothingToCopy, { ms: UNDO_DELETE_MS });
      return;
    }
    const shownNotes = matches;
    listNotebooks().then(
      (notebooks) =>
        copyText(buildMarkdown(notebooks, shownNotes, new Set()), copiedNotes(shownNotes.length)),
      showError,
    );
  });

  const rowActions: RowActions = {
    onMove: openMove,
    onDelete: deleteRow,
    onRetry: (note) => send({ type: 'retryNote', noteId: note.id }),
    onCopy: (note) => copyText(noteAsMarkdown(note), text.copied),
  };

  const noticeText = (notice: Notice): string => {
    const name = notebookNames.get(notice.notebookId ?? '') ?? text.inboxName;
    if (notice.kind === 'docRecreated') return docRecreated(name);
    return notice.kind === 'docAlmostFull' ? docAlmostFull(name) : sharingBlocked(name);
  };

  const bannerById = new Map<string, HTMLElement>();

  const buildBanner = (notice: Notice): HTMLElement => {
    const banner = document.createElement('div');
    banner.className = 'banner';
    banner.setAttribute('role', 'status');
    const message = document.createElement('span');
    message.textContent = noticeText(notice);
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.textContent = text.dismiss;
    dismiss.addEventListener('click', () => {
      dismiss.disabled = true;
      void send({ type: 'dismissNotice', noticeId: notice.id }).then(() => {
        dismiss.disabled = false;
      });
    });
    banner.append(message, dismiss);
    return banner;
  };

  // One-time banners (M-46, M-47). Only the changed ones are added or removed, so focus stays put;
  // Dismiss goes through the SW, which owns `notices`.
  const renderBanners = (): void => {
    const shown = noticeList.filter(
      (notice) => notice.notebookId === undefined || notebookNames.has(notice.notebookId),
    );
    const keep = new Set(shown.map((notice) => notice.id));
    for (const [id, banner] of bannerById) {
      if (keep.has(id)) continue;
      const hadFocus =
        banner.contains(document.activeElement) || document.activeElement === document.body;
      const next = banner.nextElementSibling ?? banner.previousElementSibling;
      banner.remove();
      bannerById.delete(id);
      if (!hadFocus || disposed) continue;
      (next?.querySelector('button') ?? search).focus({ preventScroll: true });
    }
    for (const notice of shown) {
      if (bannerById.has(notice.id)) continue;
      const banner = buildBanner(notice);
      bannerById.set(notice.id, banner);
      banners.append(banner);
    }
  };

  const buildRow = (note: Note, now: number): HTMLLIElement => {
    const li = noteRow(note, now, rowActions);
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

  // Moves focus to the restored row only if it is still on the search box, so typing or any
  // other focus move since Undo wins.
  const focusRestoredRow = (): void => {
    const id = focusRowAfterUndo;
    focusRowAfterUndo = undefined;
    if (id === undefined || document.activeElement !== search) return;
    rows.get(id)?.li.querySelector<HTMLElement>('.delete-button')?.focus({ preventScroll: true });
  };

  // Keeps rows whose data is unchanged, so their thumbnails and the scroll position survive.
  const reconcile = (resetScroll: boolean): void => {
    matches = visibleNotes(notes, filter, active.id, query);
    renderListActions();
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
      const signature = rowSignature(note);
      const old = rows.get(note.id);
      next.set(
        note.id,
        old?.signature === signature ? old : { signature, li: buildRow(note, now) },
      );
    }
    // The whole view scrolls, header included.
    const scrollTop = root.scrollTop;
    const restoreFocus = rememberFocus();
    rows = next;
    dropThumbsExcept(next);
    list.replaceChildren(...Array.from(next.values(), (row) => row.li));
    if (list.parentNode !== results) results.replaceChildren(list);
    restoreFocus();
    // A new search or filter starts at the first row, but never scrolls back past the History heading.
    root.scrollTop = resetScroll
      ? Math.min(scrollTop, history.offsetTop - root.offsetTop)
      : scrollTop;
  };

  const readChanged = async (changed: ChangedNotes): Promise<void> => {
    if (changed === 'all' || !complete) {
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
    const firstLoad = !loaded;
    // Everything the first paint needs is read at once; the note read is the slow one.
    const settings = firstLoad
      ? Promise.all([readSaveShortcut(), readPlatform()])
      : Promise.resolve(undefined);
    // Started now so the database's cold first read overlaps the storage reads below.
    const notebooksRead = listNotebooks();
    const queueRead = getQueueHead();
    const snapshotRead = firstLoad ? readSnapshot() : Promise.resolve(undefined);
    const [storedFilter, storedActive, snapshot] = await Promise.all([
      firstLoad ? local.listFilter.get() : Promise.resolve(filter),
      local.activeNotebookId.get(),
      snapshotRead,
    ]);
    const notebookIds = new Set(notebookNames.keys());
    // Before the notebooks are read, a stored nb: filter is kept as it is.
    filter =
      firstLoad && storedFilter?.startsWith('nb:') === true
        ? storedFilter
        : normalizeFilter(storedFilter, storedActive ?? INBOX_ID, notebookIds);
    const viewFilter = filter;
    const early = snapshotRows(snapshot, filter, storedActive ?? INBOX_ID);
    if (firstLoad && snapshot && early) {
      // First paint, before IndexedDB answers; counts and thumbnails wait for it.
      [google, noticeList, driveSync] = await readBannerState();
      notes = early;
      active = { id: snapshot.notebookId, name: snapshot.notebookName };
      complete = false;
      loaded = true;
      paint({ waiting: 0, failed: 0 }, false, viewFilter);
    }
    active = await readActive();
    const pageNotebook =
      filter === 'active' ? active.id : filter.startsWith('nb:') ? filter.slice(3) : undefined;
    const firstPage =
      firstLoad && filter !== 'unsynced' ? listFirstPage(LIST_BATCH_SIZE, pageNotebook) : undefined;
    const [stored, notebook, head0, allNotebooks] = await Promise.all([
      readBannerState(),
      getNotebook(active.id),
      queueRead,
      notebooksRead,
      settings.then((pair) => {
        if (pair) [saveShortcut, platform] = pair;
      }),
    ]);
    [google, noticeList, driveSync] = stored;
    docId = notebook?.docId;
    backoffOffline = head0?.lastReason === 'offline';
    notebookNames.clear();
    for (const item of allNotebooks) notebookNames.set(item.id, item.name);
    notebookList = byName(allNotebooks);
    filter = normalizeFilter(filter, active.id, new Set(notebookNames.keys()));
    if (firstPage) {
      notes = await firstPage;
      complete = false;
      await syncUndoText();
      if (disposed) return;
      loaded = true;
      // Counts need every note, so they stay hidden until the full list has loaded.
      paint({ waiting: 0, failed: 0 }, false, viewFilter);
    }
    await readChanged(changed);
    await syncUndoText();
    if (disposed) return;
    loaded = true;
    complete = true;
    paint(countSync(notes), true, filter);
  };

  const paint = (
    sync: { waiting: number; failed: number },
    full: boolean,
    viewFilter: ListFilter,
  ): void => {
    renderFilterOptions(full);
    head.update({
      notebookName: active.name,
      ...sync,
      google,
      docId,
      driveSync,
      offline: !navigator.onLine || backoffOffline,
    });
    renderBanners();
    // A partial list only fits the view it was read for; a search or a changed filter waits for the full list.
    if (full || (query.trim() === '' && filter === viewFilter)) reconcile(false);
  };

  // One flat list: All notebooks, Not synced, then each notebook, with counts once all notes are read.
  const renderFilterOptions = (full: boolean): void => {
    const countOf = (predicate: (note: Note) => boolean): string =>
      full ? ` (${notes.filter(predicate).length})` : '';
    const group = document.createElement('optgroup');
    group.label = text.notebooksGroup;
    const names = notebookList.length > 0 ? notebookList : [{ id: active.id, name: active.name }];
    group.append(
      ...names.map((notebook) =>
        filterOption(
          notebook.id === active.id ? 'active' : `nb:${notebook.id}`,
          `${notebook.name}${countOf((note) => note.notebookId === notebook.id)}`,
        ),
      ),
    );
    const options = [
      filterOption('all', `${text.allNotebooks}${countOf(() => true)}`),
      filterOption('unsynced', `${text.notSynced}${countOf((note) => note.sync !== 'synced')}`),
      group,
    ];
    // Rebuilt only when the labels change, so an open or focused select is left alone.
    const signature = JSON.stringify(
      [...options, ...Array.from(group.children)].map((node) => [
        (node as HTMLOptionElement).value,
        node.textContent,
      ]),
    );
    if (filterSelect.dataset.signature !== signature) {
      filterSelect.replaceChildren(...options);
      filterSelect.dataset.signature = signature;
    }
    filterSelect.value = filter;
  };

  /** The notebook the filter shows, or undefined for All notebooks and Not synced. */
  const shownNotebook = (): { id: string; name: string } | undefined => {
    if (filter === 'active') return active;
    if (!filter.startsWith('nb:')) return undefined;
    const id = filter.slice(3);
    return { id, name: notebookNames.get(id) ?? text.inboxName };
  };

  const renderListActions = (): void => {
    const notebook = shownNotebook();
    downloadOne.hidden = notebook === undefined;
    if (notebook) downloadOneLabel.textContent = downloadNotebook(notebook.name);
    // Alone, "Download all notebooks" is the main action.
    downloadAll.classList.toggle('primary', notebook === undefined);
    historyCount.textContent = complete ? notesCount(matches.length) : '';
  };

  const openDownload = (
    opener: HTMLButtonElement,
    notebook?: { id: string; name: string },
  ): void => {
    openDownloadDialog({
      opener,
      notebook,
      onStarted: () => status.show(text.downloadStarted, { ms: UNDO_DELETE_MS }),
    }).catch(showError);
  };
  downloadOne.addEventListener('click', () => {
    const notebook = shownNotebook();
    if (notebook) openDownload(downloadOne, notebook);
  });
  downloadAll.addEventListener('click', () => openDownload(downloadAll));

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
    if (complete) reconcile(true);
    local.listFilter.set(next).catch((error: unknown) => {
      console.error('[popup] listFilter write failed', error);
    });
  }

  search.addEventListener('input', () => {
    focusRowAfterUndo = undefined;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = search.value;
      shown = LIST_BATCH_SIZE;
      if (complete) reconcile(true);
    }, SEARCH_DEBOUNCE_MS);
  });
  filterSelect.addEventListener('change', () => {
    if (isListFilter(filterSelect.value)) selectFilter(filterSelect.value);
  });
  const onScroll = (): void => {
    // The Move picker takes the view's place for a while; its scrolling loads nothing.
    if (!results.isConnected) return;
    const nearEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - SCROLL_LOAD_MARGIN_PX;
    if (!nearEnd || shown >= matches.length) return;
    shown += LIST_BATCH_SIZE;
    reconcile(false);
  };
  root.addEventListener('scroll', onScroll);

  const onStorage: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area === 'local' && ('google' in changes || 'notices' in changes || 'driveSync' in changes))
      refresh();
  };
  // Back online: the header drops its Retry now button, so sync is kicked here instead.
  // Not while paused: Retry now would end a Drive-full pause and raise a second alert.
  const onOnline = (): void => {
    if (google?.status === 'connected' && google.pausedReason === undefined) {
      void send({ type: 'retryNow' });
    }
    refresh();
  };
  const onOffline = (): void => refresh();
  chrome.storage.onChanged.addListener(onStorage);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  refresh();
  return {
    refresh,
    dispose: () => {
      disposed = true;
      root.removeEventListener('scroll', onScroll);
      chrome.storage.onChanged.removeListener(onStorage);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      focusRowAfterUndo = undefined;
      status.clear();
      clearTimeout(searchTimer);
      dropThumbsExcept(new Map());
    },
  };
}
