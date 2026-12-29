import 'fake-indexeddb/auto';
import { deleteDB, openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION } from '../../../src/shared/constants.ts';
import { listFirstPage, migrations, openDb } from '../../../src/shared/db.ts';

beforeEach(async () => {
  await deleteDB(DB_NAME);
});

describe('schema', () => {
  it('has one migration per schema version', () => {
    expect(migrations).toHaveLength(DB_VERSION);
  });

  it('creates the six stores and their indexes (§5.2)', async () => {
    const db = await openDb();
    expect([...db.objectStoreNames].sort()).toEqual(
      ['images', 'notebooks', 'notes', 'pendingDriveFiles', 'queue', 'thumbs'].sort(),
    );
    const tx = db.transaction(['notebooks', 'notes', 'queue', 'thumbs', 'images']);
    const byNameKey = tx.objectStore('notebooks').index('byNameKey');
    expect(byNameKey.unique).toBe(true);
    expect(byNameKey.keyPath).toBe('nameKey');
    expect(tx.objectStore('notes').index('byNotebookCreated').keyPath).toEqual([
      'notebookId',
      'createdAt',
    ]);
    expect(tx.objectStore('notes').index('byCreated').keyPath).toBe('createdAt');
    expect(tx.objectStore('queue').keyPath).toBe('seq');
    expect(tx.objectStore('queue').autoIncrement).toBe(true);
    expect(tx.objectStore('thumbs').keyPath).toBe('noteId');
    expect(tx.objectStore('images').keyPath).toBe('noteId');
  });

  it('reuses one connection', async () => {
    expect(await openDb()).toBe(await openDb());
  });

  it('closes its connection so another context can upgrade (§5.6)', async () => {
    await openDb();
    const upgraded = await openDB(DB_NAME, DB_VERSION + 1);
    expect(upgraded.version).toBe(DB_VERSION + 1);
    upgraded.close();
  });
});

describe('listFirstPage', () => {
  const put = async (id: string, notebookId: string, createdAt: number, deletedAt?: number) => {
    const db = await openDb();
    await db.put('notes', {
      id,
      notebookId,
      createdAt,
      deletedAt,
      kind: 'text',
      body: id,
      sync: 'synced',
    } as never);
  };

  beforeEach(async () => {
    await put('a', 'x', 1);
    await put('b', 'y', 2);
    await put('c', 'x', 3, 99);
    await put('d', 'x', 4);
  });

  it('returns the newest live notes, skipping deleted ones', async () => {
    expect((await listFirstPage(2)).map((n) => n.id)).toEqual(['d', 'b']);
  });

  it('stays inside one notebook when given its id', async () => {
    expect((await listFirstPage(5, 'x')).map((n) => n.id)).toEqual(['d', 'a']);
  });
});
