import { DB_CHANNEL, INBOX_ID, LIST_BATCH_SIZE, ROW_PREVIEW_CHARS } from '../shared/constants.ts';
import { text } from '../shared/copy.ts';
import { getNotebook, listFirstPage } from '../shared/db.ts';
import { local, session, type ListSnapshot, type SnapshotNote } from '../shared/storage.ts';
import type { Note } from '../shared/types.ts';

const REFRESH_DEBOUNCE_MS = 300;
// A steady stream of writes (a busy sync) still refreshes this often.
const REFRESH_MAX_WAIT_MS = 2000;

/** Only what a row renders, with the text cut to what a row shows. */
export function toSnapshotNote(note: Note): SnapshotNote {
  return {
    id: note.id,
    notebookId: note.notebookId,
    type: note.type,
    plain: note.plain.slice(0, ROW_PREVIEW_CHARS),
    title: note.title,
    url: note.url,
    createdAt: note.createdAt,
    sync: note.sync,
    ...(note.syncReason === undefined ? {} : { syncReason: note.syncReason }),
  };
}

/** Rewrites `listSnapshot` from IndexedDB: the newest live notes overall and in the active notebook. */
export async function writeListSnapshot(): Promise<void> {
  const notebookId = (await local.activeNotebookId.get()) ?? INBOX_ID;
  const [all, notebook, active] = await Promise.all([
    listFirstPage(LIST_BATCH_SIZE),
    listFirstPage(LIST_BATCH_SIZE, notebookId),
    getNotebook(notebookId),
  ]);
  const snapshot: ListSnapshot = {
    at: Date.now(),
    notebookId,
    notebookName: active?.name ?? text.inboxName,
    all: all.map(toSnapshotNote),
    notebook: notebook.map(toSnapshotNote),
  };
  await session.listSnapshot.set(snapshot);
}

/**
 * Keeps `listSnapshot` fresh: at worker start, then shortly after every DB write and every active
 * notebook change, at least every `REFRESH_MAX_WAIT_MS` during a stream of writes. Refreshes run
 * one after another so an older read never overwrites a newer one. A refresh lost to a worker
 * kill only leaves a stale snapshot, which the popup corrects from IndexedDB. Call at top level.
 */
export function watchListSnapshot(): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waitingSince: number | undefined;
  let writes: Promise<void> = Promise.resolve();
  const refresh = (): void => {
    waitingSince = undefined;
    writes = writes.then(writeListSnapshot).catch((error: unknown) => {
      console.error('[sw] list snapshot write failed', error);
    });
  };
  const schedule = (): void => {
    waitingSince ??= Date.now();
    clearTimeout(timer);
    const left = waitingSince + REFRESH_MAX_WAIT_MS - Date.now();
    timer = setTimeout(refresh, Math.max(0, Math.min(REFRESH_DEBOUNCE_MS, left)));
  };
  new BroadcastChannel(DB_CHANNEL).onmessage = schedule;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && 'activeNotebookId' in changes) schedule();
  });
  refresh();
}
