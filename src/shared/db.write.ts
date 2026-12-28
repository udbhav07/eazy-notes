import type { IDBPObjectStore, IDBPTransaction, StoreNames } from 'idb';
import { INBOX_ID, UNDO_DELETE_MS } from './constants.ts';
import { openDb, type EazyNotesDb } from './db.ts';
import { AppError } from './errors.ts';
import type { Note, Notebook, QueueOp } from './types.ts';

// Write helpers: imported by sw/ only (ESLint). Each helper is exactly one transaction (§6).

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** What an op acts on: a note (append, move) or a notebook (rename). */
export type OpTarget = DistributiveOmit<
  QueueOp,
  'seq' | 'status' | 'attempts' | 'kills' | 'firstTriedAt' | 'nextAt' | 'lastReason'
>;
export type NewQueueOp = DistributiveOmit<QueueOp, 'seq'>;
export type OpChanges = Partial<
  Pick<QueueOp, 'status' | 'attempts' | 'kills' | 'firstTriedAt' | 'nextAt' | 'lastReason'>
>;
export type NoteSyncChanges = Partial<
  Pick<Note, 'sync' | 'syncReason' | 'docId' | 'rangeName' | 'contentHash'>
>;

/** A fresh op that can run at once. */
export function newQueueOp(target: OpTarget): NewQueueOp {
  return { ...target, status: 'ready', attempts: 0, kills: 0, nextAt: 0 };
}

type StoreName = StoreNames<EazyNotesDb>;
type WriteTx<N extends StoreName> = IDBPTransaction<EazyNotesDb, N[], 'readwrite'>;
type Store<S extends StoreName> = Pick<
  IDBPObjectStore<EazyNotesDb, ArrayLike<StoreName>, S, 'readwrite'>,
  'get' | 'add' | 'put' | 'openCursor'
>;

/** Runs `work` in one readwrite transaction; resolves only after it commits (§10.4). */
async function write<N extends StoreName, T>(
  stores: N[],
  work: (tx: WriteTx<N>) => Promise<T>,
): Promise<T> {
  const tx = (await openDb()).transaction(stores, 'readwrite');
  // The abort reason reaches the caller through `work` or the `await tx.done` below.
  tx.done.catch(() => undefined);
  try {
    const result = await work(tx);
    await tx.done;
    return result;
  } catch (error) {
    // A failed request has already aborted the transaction and set tx.error. Anything else
    // `work` throws (a broken rule, a DataCloneError) must abort it here, or it would commit.
    if (!tx.error) abortQuietly(tx);
    throw error;
  }
}

/** Aborts without letting an abort failure replace the error the caller must see. */
function abortQuietly(tx: Pick<IDBTransaction, 'abort'>): void {
  try {
    tx.abort();
  } catch (abortError) {
    console.error('[db] transaction abort failed', abortError);
  }
}

const isConstraintError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'ConstraintError';

/** The unique `byNameKey` index rejects a duplicate name with a ConstraintError. */
async function rejectingDuplicateNames<T>(run: Promise<T>): Promise<T> {
  try {
    return await run;
  } catch (error) {
    throw isConstraintError(error) ? new AppError('name-taken') : error;
  }
}

function addOp(queue: Store<'queue'>, op: NewQueueOp): Promise<number> {
  // `seq` is assigned by the store's key generator.
  return queue.add(op as QueueOp);
}

async function liveNote(notes: Store<'notes'>, noteId: string): Promise<Note> {
  const note = await notes.get(noteId);
  if (!note || note.deletedAt !== undefined) throw new AppError('note-not-found');
  return note;
}

async function existingNotebook(
  notebooks: Store<'notebooks'>,
  notebookId: string,
): Promise<Notebook> {
  const notebook = await notebooks.get(notebookId);
  if (!notebook) throw new AppError('notebook-not-found');
  return notebook;
}

const isOpFor = (op: QueueOp, noteId: string): boolean => 'noteId' in op && op.noteId === noteId;

/** Inbox can't be renamed or deleted (M-15). */
function guardInbox(notebookId: string): void {
  if (notebookId === INBOX_ID) throw new AppError('inbox-protected');
}

/** True when the note already has an append or move op that hasn't failed. */
async function hasLiveOp(queue: Store<'queue'>, noteId: string): Promise<boolean> {
  let cursor = await queue.openCursor();
  while (cursor) {
    if (isOpFor(cursor.value, noteId) && cursor.value.status !== 'failed') return true;
    cursor = await cursor.continue();
  }
  return false;
}

/** Image notes carry their full image and thumbnail, written with the note. */
export type NoteImages = { image: Blob; thumb: Blob };

/**
 * Saves a new note with its append op (and image + thumbnail) and marks its notebook used,
 * all in one transaction (§6.1 step 8). Resolves with the op's `seq` after commit.
 */
export function saveNote(note: Note, images?: NoteImages): Promise<number> {
  return write(['notes', 'notebooks', 'queue', 'images', 'thumbs'], async (tx) => {
    const notebook = await existingNotebook(tx.objectStore('notebooks'), note.notebookId);
    await tx.objectStore('notebooks').put({ ...notebook, lastUsedAt: note.createdAt });
    await tx.objectStore('notes').add(note);
    if (images) {
      await tx.objectStore('images').add({ noteId: note.id, blob: images.image });
      await tx.objectStore('thumbs').add({ noteId: note.id, blob: images.thumb });
    }
    return addOp(tx.objectStore('queue'), newQueueOp({ kind: 'append', noteId: note.id }));
  });
}

/** Adds a notebook; a duplicate name (any case) fails with `name-taken`. */
export function createNotebook(notebook: Notebook): Promise<void> {
  return rejectingDuplicateNames(
    write(['notebooks'], async (tx) => {
      await tx.objectStore('notebooks').add(notebook);
    }),
  );
}

/** Renames a notebook and queues a `rename` op for its Doc (M-20). */
export function renameNotebook(notebookId: string, name: string, nameKey: string): Promise<void> {
  return rejectingDuplicateNames(
    write(['notebooks', 'queue'], async (tx) => {
      guardInbox(notebookId);
      const notebook = await existingNotebook(tx.objectStore('notebooks'), notebookId);
      await tx.objectStore('notebooks').put({ ...notebook, name, nameKey });
      await addOp(tx.objectStore('queue'), newQueueOp({ kind: 'rename', notebookId }));
    }),
  );
}

/**
 * Deletes a notebook (M-21): its notes move to Inbox with their Doc links cleared, and its
 * queued renames are dropped. Resolves with the moved note IDs.
 */
export function deleteNotebook(notebookId: string): Promise<string[]> {
  return write(['notebooks', 'notes', 'queue'], async (tx) => {
    guardInbox(notebookId);
    await existingNotebook(tx.objectStore('notebooks'), notebookId);
    const notes = tx.objectStore('notes');
    const range = IDBKeyRange.bound([notebookId, -Infinity], [notebookId, Infinity]);
    const moved = await notes.index('byNotebookCreated').getAll(range);
    for (const note of moved) {
      await notes.put({
        ...note,
        notebookId: INBOX_ID,
        docId: undefined,
        rangeName: undefined,
        contentHash: undefined,
      });
    }
    let cursor = await tx.objectStore('queue').openCursor();
    while (cursor) {
      const op = cursor.value;
      if (op.kind === 'rename' && op.notebookId === notebookId) await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.objectStore('notebooks').delete(notebookId);
    return moved.map((note) => note.id);
  });
}

/** Marks a notebook as just used when it becomes active (M-17, M-18). */
export function touchNotebook(notebookId: string, now: number): Promise<void> {
  return write(['notebooks'], async (tx) => {
    const notebook = await existingNotebook(tx.objectStore('notebooks'), notebookId);
    await tx.objectStore('notebooks').put({ ...notebook, lastUsedAt: now });
  });
}

/**
 * Moves a note (§6.2). `newNotebook` is created in the same transaction, so a name error
 * leaves nothing half-done. A synced note also gets a `move` op unless one is already queued
 * (it reads the notebook when it runs); resolves with whether an op was added.
 */
export function moveNote(
  noteId: string,
  notebookId: string,
  newNotebook?: Notebook,
): Promise<{ queued: boolean }> {
  return rejectingDuplicateNames(
    write(['notes', 'notebooks', 'queue'], async (tx) => {
      if (newNotebook) await tx.objectStore('notebooks').add(newNotebook);
      await existingNotebook(tx.objectStore('notebooks'), notebookId);
      const note = await liveNote(tx.objectStore('notes'), noteId);
      if (note.notebookId === notebookId) throw new AppError('same-notebook');
      await tx.objectStore('notes').put({ ...note, notebookId });
      const queued = note.sync === 'synced' && !(await hasLiveOp(tx.objectStore('queue'), noteId));
      if (queued) await addOp(tx.objectStore('queue'), newQueueOp({ kind: 'move', noteId }));
      return { queued };
    }),
  );
}

/**
 * Soft-deletes a note for the undo window (M-26). Its queued op, unless running (it may still
 * reach the Doc), leaves the queue and is kept on the note so undo can restore its `seq`.
 */
export function deleteNote(noteId: string, now: number): Promise<void> {
  return write(['notes', 'queue'], async (tx) => {
    const note = await liveNote(tx.objectStore('notes'), noteId);
    let deletedOp: QueueOp | undefined;
    let cursor = await tx.objectStore('queue').openCursor();
    while (cursor && !deletedOp) {
      if (isOpFor(cursor.value, noteId) && cursor.value.status !== 'running') {
        deletedOp = cursor.value;
        await cursor.delete();
      }
      cursor = await cursor.continue();
    }
    await tx.objectStore('notes').put({ ...note, deletedAt: now, deletedOp });
  });
}

/** Restores a deleted note within the undo window, with its op back at its original `seq`. */
export function undoDelete(noteId: string, now: number): Promise<void> {
  return write(['notes', 'queue'], async (tx) => {
    const note = await tx.objectStore('notes').get(noteId);
    if (!note || note.deletedAt === undefined) throw new AppError('note-not-found');
    if (now - note.deletedAt > UNDO_DELETE_MS) throw new AppError('undo-expired');
    if (note.deletedOp) await tx.objectStore('queue').add(note.deletedOp);
    await tx.objectStore('notes').put({ ...note, deletedAt: undefined, deletedOp: undefined });
  });
}

/** Removes notes deleted longer ago than the undo window, with their images and thumbnails. */
export function sweepDeleted(now: number): Promise<string[]> {
  return write(['notes', 'images', 'thumbs'], async (tx) => {
    const removed: string[] = [];
    let cursor = await tx.objectStore('notes').openCursor();
    while (cursor) {
      const { id, deletedAt } = cursor.value;
      if (deletedAt !== undefined && now - deletedAt > UNDO_DELETE_MS) {
        await cursor.delete();
        await tx.objectStore('images').delete(id);
        await tx.objectStore('thumbs').delete(id);
        removed.push(id);
      }
      cursor = await cursor.continue();
    }
    return removed;
  });
}

/** Updates one op's run state (e.g. `running` before any network call, §6.4). */
export function updateOp(seq: number, changes: OpChanges): Promise<void> {
  return write(['queue'], async (tx) => {
    const op = await tx.objectStore('queue').get(seq);
    if (!op) throw new AppError('internal');
    await tx.objectStore('queue').put({ ...op, ...changes });
  });
}

export type OpOutcome = {
  /** Remove the op (done or dropped), or update its state. */
  op: 'remove' | OpChanges;
  /** Sync fields to update on the op's note; skipped if the note no longer exists. */
  note?: NoteSyncChanges;
  /** Ops to queue behind it (e.g. a `move` when the notebook changed mid-write). */
  follow?: readonly OpTarget[];
  /** The notebook's Doc: set on first sync, cleared when found trashed or gone (§10.2). */
  notebookDoc?: NotebookDoc;
};

export type NotebookDoc = { notebookId: string; docId: string | undefined };

async function putNotebookDoc(
  notebooks: Store<'notebooks'>,
  { notebookId, docId }: NotebookDoc,
): Promise<boolean> {
  const notebook = await notebooks.get(notebookId);
  if (notebook) await notebooks.put({ ...notebook, docId });
  return notebook !== undefined;
}

/** Sets or clears a notebook's Doc (§6.4 ensureDoc, M-46). */
export function setNotebookDoc(notebookDoc: NotebookDoc): Promise<void> {
  return write(['notebooks'], async (tx) => {
    if (!(await putNotebookDoc(tx.objectStore('notebooks'), notebookDoc)))
      throw new AppError('notebook-not-found');
  });
}

/** Records an op's result together with its note's sync fields, in one transaction (§6.4). */
export function settleOp(seq: number, outcome: OpOutcome): Promise<void> {
  return write(['queue', 'notes', 'notebooks'], async (tx) => {
    const queue = tx.objectStore('queue');
    const op = await queue.get(seq);
    if (!op) throw new AppError('internal');
    if (outcome.op === 'remove') await queue.delete(seq);
    else await queue.put({ ...op, ...outcome.op });
    const note = 'noteId' in op ? await tx.objectStore('notes').get(op.noteId) : undefined;
    if (note && outcome.note) await tx.objectStore('notes').put({ ...note, ...outcome.note });
    for (const target of outcome.follow ?? [])
      await addOp(tx.objectStore('queue'), newQueueOp(target));
    // A deleted notebook has no Doc to record, so its absence is not an error here.
    if (outcome.notebookDoc) await putNotebookDoc(tx.objectStore('notebooks'), outcome.notebookDoc);
  });
}

/** Moves the op of a deleted note into `note.deletedOp`, so undo can put it back (§6.4). */
export function parkOp(seq: number): Promise<void> {
  return write(['queue', 'notes'], async (tx) => {
    const op = await tx.objectStore('queue').get(seq);
    if (!op || !('noteId' in op)) throw new AppError('internal');
    const note = await tx.objectStore('notes').get(op.noteId);
    if (!note || note.deletedAt === undefined) throw new AppError('internal');
    await tx.objectStore('queue').delete(seq);
    await tx.objectStore('notes').put({ ...note, deletedOp: op });
  });
}

/**
 * Retries a ⚠ note (M-42): its failed ops are queued again with new `seq`s (an append if none
 * is left), and the note shows ⏳ at once. A note that isn't ⚠ is left alone, so a double
 * Retry queues nothing twice.
 */
export function requeueNote(noteId: string): Promise<void> {
  return write(['notes', 'queue'], async (tx) => {
    const note = await liveNote(tx.objectStore('notes'), noteId);
    if (note.sync !== 'failed') return;
    const targets: OpTarget[] = [];
    let cursor = await tx.objectStore('queue').openCursor();
    while (cursor) {
      const op = cursor.value;
      if (isOpFor(op, noteId) && op.status === 'failed' && op.kind !== 'rename') {
        targets.push({ kind: op.kind, noteId });
        await cursor.delete();
      }
      cursor = await cursor.continue();
    }
    if (targets.length === 0) targets.push({ kind: 'append', noteId });
    for (const target of targets) await addOp(tx.objectStore('queue'), newQueueOp(target));
    await tx.objectStore('notes').put({ ...note, sync: 'pending', syncReason: undefined });
  });
}

/** Records a Drive file before it is uploaded, so a crash can't leave it public (NFR-12). */
export function addPendingDriveFile(fileId: string, now: number): Promise<void> {
  return write(['pendingDriveFiles'], async (tx) => {
    await tx.objectStore('pendingDriveFiles').put({ fileId, createdAt: now });
  });
}

/** Forgets a Drive file once it has been deleted. */
export function removePendingDriveFile(fileId: string): Promise<void> {
  return write(['pendingDriveFiles'], async (tx) => {
    await tx.objectStore('pendingDriveFiles').delete(fileId);
  });
}
