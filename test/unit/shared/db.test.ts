import 'fake-indexeddb/auto';
import { deleteDB, openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION } from '../../../src/shared/constants.ts';
import { migrations, openDb } from '../../../src/shared/db.ts';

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
