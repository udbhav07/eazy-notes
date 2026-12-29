import 'fake-indexeddb/auto';
import { deleteDB, openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION } from '../../src/shared/constants.ts';
import { migrations, openDb } from '../../src/shared/db.ts';
import fixture from '../fixtures/db-v1.json';

type Row = Record<string, unknown>;
type BlobJson = { $blob: string; type: string };

const isBlobJson = (value: unknown): value is BlobJson =>
  typeof value === 'object' && value !== null && '$blob' in value;

const toRow = (row: Row): Row =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      isBlobJson(value) ? new Blob([atob(value.$blob)], { type: value.type }) : value,
    ]),
  );

/** The version-1 schema, frozen here so a later change to `migrations[0]` cannot hide a break. */
async function loadV1Fixture(): Promise<void> {
  const old = await openDB(DB_NAME, 1, {
    upgrade(db) {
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
  });
  for (const [store, rows] of Object.entries(fixture.stores)) {
    for (const row of rows as Row[]) await old.put(store, toRow(row));
  }
  old.close();
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  await loadV1Fixture();
});

describe('upgrading a version 1 database', () => {
  it('has a migration for every version up to DB_VERSION', () => {
    expect(migrations).toHaveLength(DB_VERSION);
    expect(fixture.version).toBeLessThanOrEqual(DB_VERSION);
  });

  it.each(Object.keys(fixture.stores))('keeps every %s row', async (store) => {
    const db = await openDb();
    const rows = (await db.getAll(store as 'notes')) as Row[];
    const expected = (fixture.stores as Record<string, Row[]>)[store]!.map(toRow);
    // toEqual compares Blobs by size and type only, so compare their bytes too.
    const bytes = (list: Row[]) =>
      Promise.all(
        list.map((row) => Promise.resolve(row.blob instanceof Blob ? row.blob.text() : '')),
      );
    expect(await bytes(rows)).toEqual(await bytes(expected));
    expect(rows).toEqual(expected);
  });

  it('keeps the indexes working', async () => {
    const db = await openDb();
    const inInbox = await db.getAllFromIndex(
      'notes',
      'byNotebookCreated',
      IDBKeyRange.bound(['inbox', 0], ['inbox', Infinity]),
    );
    expect(inInbox.map((note) => note.id)).toEqual(['n2', 'n3']);
    const byCreated = await db.getAllFromIndex('notes', 'byCreated');
    expect(byCreated.map((note) => note.id)).toEqual(['n1', 'n2', 'n3', 'n4']);
    expect((await db.getFromIndex('notebooks', 'byNameKey', 'react'))?.id).toBe('nb-react');
  });

  it('reaches DB_VERSION', async () => {
    expect((await openDb()).version).toBe(DB_VERSION);
  });
});
