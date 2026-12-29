import {
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  type StoreNames,
} from 'idb';
import { DB_NAME, DB_VERSION } from './constants.ts';
import type { Note, Notebook, PendingDriveFile, QueueOp, SyncStatus } from './types.ts';

export type BlobRow = { noteId: string; blob: Blob };

/** IndexedDB `eazy-notes` (Architecture §5.2). */
export interface EazyNotesDb extends DBSchema {
  notebooks: { key: string; value: Notebook; indexes: { byNameKey: string } };
  notes: {
    key: string;
    value: Note;
    indexes: { byNotebookCreated: [string, number]; byCreated: number };
  };
  thumbs: { key: string; value: BlobRow };
  images: { key: string; value: BlobRow };
  queue: { key: number; value: QueueOp };
  pendingDriveFiles: { key: string; value: PendingDriveFile };
}

export type Db = IDBPDatabase<EazyNotesDb>;
type UpgradeTransaction = IDBPTransaction<EazyNotesDb, StoreNames<EazyNotesDb>[], 'versionchange'>;
type Migration = (db: Db, tx: UpgradeTransaction) => void;

/**
 * `migrations[v]` upgrades schema version v to v + 1 (§5.6). Steps are idempotent and never
 * delete user data. Append only; DB_VERSION must equal the list length.
 */
export const migrations: readonly Migration[] = [
  (db) => {
    const notebooks = db.createObjectStore('notebooks', { keyPath: 'id' });
    notebooks.createIndex('byNameKey', 'nameKey', { unique: true });
    const notes = db.createObjectStore('notes', { keyPath: 'id' });
    notes.createIndex('byNotebookCreated', ['notebookId', 'createdAt']);
    notes.createIndex('byCreated', 'createdAt');
    db.createObjectStore('thumbs', { keyPath: 'noteId' });
    db.createObjectStore('images', { keyPath: 'noteId' });
    db.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true });
    db.createObjectStore('pendingDriveFiles', { keyPath: 'fileId' });
  },
];

// One connection per context; dropped when another context upgrades or deletes the DB.
let connection: Promise<Db> | undefined;

/** Opens (and migrates) the database, reusing this context's connection. */
export function openDb(): Promise<Db> {
  connection ??= openDB<EazyNotesDb>(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion, newVersion, tx) {
      for (let version = oldVersion; version < (newVersion ?? DB_VERSION); version++) {
        migrations[version]?.(db, tx);
      }
    },
    // onversionchange → close, so an open page never blocks an upgrade (§5.6).
    blocking() {
      void connection?.then((db) => db.close());
      connection = undefined;
    },
    terminated() {
      connection = undefined;
    },
  });
  return connection;
}

const isLive = (note: Note): boolean => note.deletedAt === undefined;

export async function getNote(id: string): Promise<Note | undefined> {
  return (await openDb()).get('notes', id);
}

export async function getNotebook(id: string): Promise<Notebook | undefined> {
  return (await openDb()).get('notebooks', id);
}

/** Every notebook (the list is small, so it is loaded whole). */
export async function listNotebooks(): Promise<Notebook[]> {
  return (await openDb()).getAll('notebooks');
}

/** Non-deleted notes in all notebooks, newest first. */
export async function listNotes(): Promise<Note[]> {
  const notes = await (await openDb()).getAllFromIndex('notes', 'byCreated');
  return notes.filter(isLive).reverse();
}

/** Non-deleted notes in one notebook, newest first. */
export async function listNotesInNotebook(notebookId: string): Promise<Note[]> {
  const range = IDBKeyRange.bound([notebookId, -Infinity], [notebookId, Infinity]);
  const notes = await (await openDb()).getAllFromIndex('notes', 'byNotebookCreated', range);
  return notes.filter(isLive).reverse();
}

/**
 * The newest `limit` non-deleted notes, in one notebook or (when `notebookId` is omitted) in all,
 * read with a reverse cursor so a large library is not loaded whole.
 */
export async function listFirstPage(limit: number, notebookId?: string): Promise<Note[]> {
  const db = await openDb();
  const notes: Note[] = [];
  let cursor =
    notebookId === undefined
      ? await db.transaction('notes').store.index('byCreated').openCursor(null, 'prev')
      : await db
          .transaction('notes')
          .store.index('byNotebookCreated')
          .openCursor(IDBKeyRange.bound([notebookId, -Infinity], [notebookId, Infinity]), 'prev');
  while (cursor && notes.length < limit) {
    if (isLive(cursor.value)) notes.push(cursor.value);
    cursor = await cursor.continue();
  }
  return notes;
}

/** How many non-deleted notes are in each sync state. */
export async function countBySync(): Promise<Record<SyncStatus, number>> {
  const counts: Record<SyncStatus, number> = { pending: 0, synced: 0, failed: 0 };
  for (const note of await (await openDb()).getAll('notes')) {
    if (isLive(note)) counts[note.sync]++;
  }
  return counts;
}

export async function getThumb(noteId: string): Promise<Blob | undefined> {
  return (await (await openDb()).get('thumbs', noteId))?.blob;
}

export async function getImage(noteId: string): Promise<Blob | undefined> {
  return (await (await openDb()).get('images', noteId))?.blob;
}

/** The op that runs next: the lowest `seq` that is ready, waiting or running (§6.4). */
export async function getQueueHead(): Promise<QueueOp | undefined> {
  let cursor = await (await openDb()).transaction('queue').store.openCursor();
  while (cursor) {
    if (cursor.value.status !== 'failed') return cursor.value;
    cursor = await cursor.continue();
  }
  return undefined;
}

export async function listPendingDriveFiles(): Promise<PendingDriveFile[]> {
  return (await openDb()).getAll('pendingDriveFiles');
}
