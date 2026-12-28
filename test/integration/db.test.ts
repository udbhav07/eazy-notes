import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, INBOX_ID, UNDO_DELETE_MS } from '../../src/shared/constants.ts';
import {
  countBySync,
  getImage,
  getNote,
  getNotebook,
  getQueueHead,
  getThumb,
  listNotebooks,
  listNotes,
  listNotesInNotebook,
  listPendingDriveFiles,
  openDb,
} from '../../src/shared/db.ts';
import {
  addPendingDriveFile,
  createNotebook,
  deleteNote,
  deleteNotebook,
  moveNote,
  parkOp,
  removePendingDriveFile,
  renameNotebook,
  requeueNote,
  saveNote,
  setNotebookDoc,
  settleOp,
  sweepDeleted,
  touchNotebook,
  undoDelete,
  updateOp,
} from '../../src/shared/db.write.ts';
import { AppError, type ErrorCode } from '../../src/shared/errors.ts';
import type { Note, Notebook, QueueOp } from '../../src/shared/types.ts';

const T0 = 1_700_000_000_000;

const notebook = (id: string, name: string): Notebook => ({
  id,
  name,
  nameKey: name.toLowerCase(),
  createdAt: T0,
  lastUsedAt: T0,
});

const note = (id: string, notebookId = INBOX_ID, createdAt = T0): Note => ({
  id,
  notebookId,
  type: 'text',
  plain: `text of ${id}`,
  title: 'Page',
  url: 'https://example.com/',
  createdAt,
  sync: 'pending',
});

const allOps = async (): Promise<QueueOp[]> => (await openDb()).getAll('queue');

async function expectCode(run: Promise<unknown>, code: ErrorCode): Promise<void> {
  const error: unknown = await run.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  await createNotebook(notebook(INBOX_ID, 'Inbox'));
  await createNotebook(notebook('react', 'React'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('saveNote', () => {
  it('commits the note, its append op and the notebook use together', async () => {
    const seq = await saveNote(note('n1', 'react', T0 + 5));
    expect(await getNote('n1')).toEqual(note('n1', 'react', T0 + 5));
    expect(await allOps()).toEqual([
      { seq, kind: 'append', noteId: 'n1', status: 'ready', attempts: 0, kills: 0, nextAt: 0 },
    ]);
    expect((await getNotebook('react'))?.lastUsedAt).toBe(T0 + 5);
  });

  it('writes the image and thumbnail of an image note', async () => {
    const image = new Blob(['full']);
    const thumb = new Blob(['small']);
    await saveNote({ ...note('img'), type: 'image', plain: '' }, { image, thumb });
    expect(await (await getImage('img'))?.text()).toBe('full');
    expect(await (await getThumb('img'))?.text()).toBe('small');
  });

  it('rolls back the note when the op write fails', async () => {
    const add = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'add')?.value as (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) => IDBRequest<IDBValidKey>;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      // A function can't be cloned, so the queue write throws DataCloneError.
      const poisoned = this.name === 'queue' ? { ...(value as object), bad: () => 0 } : value;
      return add.call(this, poisoned, key);
    });
    await expect(saveNote(note('n1'))).rejects.toThrow();
    vi.restoreAllMocks();
    expect(await getNote('n1')).toBeUndefined();
    expect(await allOps()).toEqual([]);
    expect((await getNotebook(INBOX_ID))?.lastUsedAt).toBe(T0);
  });

  it('rolls back everything when a request fails', async () => {
    await saveNote(note('n1'));
    await expect(saveNote(note('n1', INBOX_ID, T0 + 9))).rejects.toThrow();
    expect(await allOps()).toHaveLength(1);
    expect((await getNotebook(INBOX_ID))?.lastUsedAt).toBe(T0);
  });

  it('fails with notebook-not-found and writes nothing', async () => {
    await expectCode(saveNote(note('n1', 'gone')), 'notebook-not-found');
    expect(await getNote('n1')).toBeUndefined();
    expect(await allOps()).toEqual([]);
  });

  it('commits two concurrent saves with distinct seqs', async () => {
    const seqs = await Promise.all([saveNote(note('a')), saveNote(note('b'))]);
    expect(new Set(seqs).size).toBe(2);
    expect((await listNotes()).map((n) => n.id).sort()).toEqual(['a', 'b']);
    expect(await allOps()).toHaveLength(2);
  });
});

describe('notebook names', () => {
  it('rejects a duplicate name in any case', async () => {
    await expectCode(createNotebook({ ...notebook('x', 'REACT'), nameKey: 'react' }), 'name-taken');
    expect(await listNotebooks()).toHaveLength(2);
  });

  it('rejects a rename to a taken name and queues nothing', async () => {
    await expectCode(renameNotebook('react', 'Inbox', 'inbox'), 'name-taken');
    expect((await getNotebook('react'))?.name).toBe('React');
    expect(await allOps()).toEqual([]);
  });

  it('renames and queues a rename op', async () => {
    await renameNotebook('react', 'React 2', 'react 2');
    expect(await getNotebook('react')).toMatchObject({ name: 'React 2', nameKey: 'react 2' });
    expect(await allOps()).toMatchObject([{ kind: 'rename', notebookId: 'react' }]);
  });

  it('refuses to rename Inbox', async () => {
    await expectCode(renameNotebook(INBOX_ID, 'Other', 'other'), 'inbox-protected');
    expect((await getNotebook(INBOX_ID))?.name).toBe('Inbox');
    expect(await allOps()).toEqual([]);
  });

  it('fails a rename of a missing notebook', async () => {
    await expectCode(renameNotebook('gone', 'X', 'x'), 'notebook-not-found');
  });
});

describe('touchNotebook', () => {
  it('updates lastUsedAt', async () => {
    await touchNotebook('react', T0 + 100);
    expect((await getNotebook('react'))?.lastUsedAt).toBe(T0 + 100);
  });

  it('fails for a missing notebook', async () => {
    await expectCode(touchNotebook('gone', T0), 'notebook-not-found');
  });
});

describe('deleteNotebook', () => {
  it('refuses to delete Inbox', async () => {
    await saveNote(note('n1'));
    await expectCode(deleteNotebook(INBOX_ID), 'inbox-protected');
    expect(await getNotebook(INBOX_ID)).toBeDefined();
    expect((await getNote('n1'))?.notebookId).toBe(INBOX_ID);
  });

  it('moves its notes to Inbox, clears Doc links and drops its renames', async () => {
    await saveNote(note('n1', 'react'));
    const seq = await saveNote(note('n2', 'react'));
    await settleOp(seq, {
      op: 'remove',
      note: { sync: 'synced', docId: 'doc', rangeName: 'en_n2_2', contentHash: 'h' },
    });
    await createNotebook(notebook('vue', 'Vue'));
    await renameNotebook('react', 'React 2', 'react 2');
    await renameNotebook('vue', 'Vue 2', 'vue 2');

    expect((await deleteNotebook('react')).sort()).toEqual(['n1', 'n2']);

    expect(await getNotebook('react')).toBeUndefined();
    const n2 = await getNote('n2');
    expect(n2).toMatchObject({ notebookId: INBOX_ID, sync: 'synced' });
    expect(n2?.docId).toBeUndefined();
    expect(n2?.rangeName).toBeUndefined();
    expect(n2?.contentHash).toBeUndefined();
    expect((await getNote('n1'))?.notebookId).toBe(INBOX_ID);
    const ops = await allOps();
    expect(ops.filter((op) => op.kind === 'rename')).toMatchObject([{ notebookId: 'vue' }]);
    expect(ops.filter((op) => op.kind === 'append')).toHaveLength(1);
  });
});

describe('moveNote', () => {
  it('only changes the notebook of an unsynced note', async () => {
    await saveNote(note('n1'));
    expect(await moveNote('n1', 'react')).toEqual({ queued: false });
    expect((await getNote('n1'))?.notebookId).toBe('react');
    expect(await allOps()).toHaveLength(1);
  });

  it('queues a move op for a synced note', async () => {
    const seq = await saveNote(note('n1'));
    await settleOp(seq, { op: 'remove', note: { sync: 'synced', docId: 'doc' } });
    expect(await moveNote('n1', 'react')).toEqual({ queued: true });
    expect(await allOps()).toMatchObject([{ kind: 'move', noteId: 'n1', status: 'ready' }]);
  });

  it('queues one move op when a synced note moves twice before sync', async () => {
    const seq = await saveNote(note('n1'));
    await settleOp(seq, { op: 'remove', note: { sync: 'synced', docId: 'doc' } });
    await createNotebook(notebook('vue', 'Vue'));
    expect(await moveNote('n1', 'react')).toEqual({ queued: true });
    expect(await moveNote('n1', 'vue')).toEqual({ queued: false });
    expect(await allOps()).toMatchObject([{ kind: 'move', noteId: 'n1' }]);
    expect((await getNote('n1'))?.notebookId).toBe('vue');
  });

  it('creates the new notebook in the same transaction', async () => {
    await saveNote(note('n1'));
    await moveNote('n1', 'vue', notebook('vue', 'Vue'));
    expect((await getNotebook('vue'))?.name).toBe('Vue');
    expect((await getNote('n1'))?.notebookId).toBe('vue');
  });

  it('leaves nothing half-done when the new name is taken', async () => {
    await saveNote(note('n1'));
    await expectCode(
      moveNote('n1', 'x', { ...notebook('x', 'React'), nameKey: 'react' }),
      'name-taken',
    );
    expect((await getNote('n1'))?.notebookId).toBe(INBOX_ID);
    expect(await getNotebook('x')).toBeUndefined();
  });

  it('rejects the current notebook', async () => {
    await saveNote(note('n1'));
    await expectCode(moveNote('n1', INBOX_ID), 'same-notebook');
  });

  it('rejects a missing note or notebook', async () => {
    await saveNote(note('n1'));
    await expectCode(moveNote('gone', 'react'), 'note-not-found');
    await expectCode(moveNote('n1', 'gone'), 'notebook-not-found');
  });

  it('rolls back a created notebook when the move fails', async () => {
    await expectCode(moveNote('gone', 'vue', notebook('vue', 'Vue')), 'note-not-found');
    expect(await getNotebook('vue')).toBeUndefined();
  });
});

describe('deleteNote and undoDelete', () => {
  it('hides the note and parks its op', async () => {
    await saveNote(note('n1'));
    await deleteNote('n1', T0 + 1);
    expect(await listNotes()).toEqual([]);
    expect(await allOps()).toEqual([]);
    expect((await getNote('n1'))?.deletedOp).toMatchObject({ kind: 'append', noteId: 'n1' });
  });

  it('keeps a running op in the queue', async () => {
    const seq = await saveNote(note('n1'));
    await updateOp(seq, { status: 'running' });
    await deleteNote('n1', T0 + 1);
    expect(await allOps()).toMatchObject([{ seq, status: 'running' }]);
    expect((await getNote('n1'))?.deletedOp).toBeUndefined();
  });

  it('restores the op with its original seq, ahead of later ops', async () => {
    const first = await saveNote(note('n1'));
    const second = await saveNote(note('n2'));
    await deleteNote('n1', T0 + 1);
    expect((await getQueueHead())?.seq).toBe(second);

    await undoDelete('n1', T0 + 1 + UNDO_DELETE_MS);

    expect((await allOps()).map((op) => op.seq)).toEqual([first, second]);
    expect((await getQueueHead())?.seq).toBe(first);
    const restored = await getNote('n1');
    expect(restored?.deletedAt).toBeUndefined();
    expect(restored?.deletedOp).toBeUndefined();
    expect((await listNotes()).map((n) => n.id).sort()).toEqual(['n1', 'n2']);
  });

  it('refuses undo after the window', async () => {
    await saveNote(note('n1'));
    await deleteNote('n1', T0);
    await expectCode(undoDelete('n1', T0 + UNDO_DELETE_MS + 1), 'undo-expired');
    expect((await getNote('n1'))?.deletedAt).toBe(T0);
  });

  it('rejects deleting a deleted note and undoing a live one', async () => {
    await saveNote(note('n1'));
    await expectCode(undoDelete('n1', T0), 'note-not-found');
    await deleteNote('n1', T0);
    await expectCode(deleteNote('n1', T0), 'note-not-found');
  });
});

describe('sweepDeleted', () => {
  it('removes notes deleted longer ago than the window, with image and thumbnail', async () => {
    await saveNote(
      { ...note('old'), type: 'image' },
      { image: new Blob(['i']), thumb: new Blob(['t']) },
    );
    await saveNote(note('recent'));
    await saveNote(note('live'));
    await deleteNote('old', T0);
    await deleteNote('recent', T0 + 3000);

    expect(await sweepDeleted(T0 + UNDO_DELETE_MS + 1)).toEqual(['old']);

    expect(await getNote('old')).toBeUndefined();
    expect(await getImage('old')).toBeUndefined();
    expect(await getThumb('old')).toBeUndefined();
    expect(await getNote('recent')).toBeDefined();
    expect(await getNote('live')).toBeDefined();
  });
});

describe('queue op updates', () => {
  it('updates run state', async () => {
    const seq = await saveNote(note('n1'));
    await updateOp(seq, { status: 'running', attempts: 1, firstTriedAt: T0 });
    expect(await allOps()).toMatchObject([
      { seq, status: 'running', attempts: 1, firstTriedAt: T0 },
    ]);
  });

  it('fails for a missing op', async () => {
    await expectCode(updateOp(999, { status: 'running' }), 'internal');
  });

  it('settles an op with its note and queues a follow-up', async () => {
    const seq = await saveNote(note('n1'));
    await settleOp(seq, {
      op: 'remove',
      note: { sync: 'synced', docId: 'doc', rangeName: `en_n1_${seq}`, contentHash: 'h' },
      follow: [{ kind: 'move', noteId: 'n1' }],
    });
    expect(await getNote('n1')).toMatchObject({ sync: 'synced', docId: 'doc', contentHash: 'h' });
    expect(await allOps()).toMatchObject([{ kind: 'move', noteId: 'n1', status: 'ready' }]);
  });

  it('marks a failed op and its note together', async () => {
    const seq = await saveNote(note('n1'));
    await settleOp(seq, {
      op: { status: 'failed', lastReason: 'google-retry-limit' },
      note: { sync: 'failed', syncReason: 'google-retry-limit' },
    });
    expect(await allOps()).toMatchObject([{ seq, status: 'failed' }]);
    expect(await getNote('n1')).toMatchObject({ sync: 'failed', syncReason: 'google-retry-limit' });
    expect(await getQueueHead()).toBeUndefined();
  });

  it('drops an op whose note is gone', async () => {
    const seq = await saveNote(note('n1'));
    await deleteNote('n1', T0);
    await undoDelete('n1', T0);
    await (await openDb()).delete('notes', 'n1');
    await settleOp(seq, { op: 'remove', note: { sync: 'synced' } });
    expect(await allOps()).toEqual([]);
    expect(await getNote('n1')).toBeUndefined();
  });

  it('parks the op of a deleted note', async () => {
    const seq = await saveNote(note('n1'));
    await updateOp(seq, { status: 'running' });
    await deleteNote('n1', T0);
    await updateOp(seq, { status: 'ready' });
    await parkOp(seq);
    expect(await allOps()).toEqual([]);
    expect((await getNote('n1'))?.deletedOp).toMatchObject({ seq });
  });

  it('requeues a failed note at the end with a new seq', async () => {
    const failedSeq = await saveNote(note('n1'));
    await settleOp(failedSeq, {
      op: { status: 'failed' },
      note: { sync: 'failed', syncReason: 'google-bad-image' },
    });
    const laterSeq = await saveNote(note('n2'));

    await requeueNote('n1');

    const ops = await allOps();
    expect(ops.map((op) => op.seq)).toEqual([laterSeq, expect.any(Number)]);
    expect(ops[1]).toMatchObject({ kind: 'append', noteId: 'n1', status: 'ready', attempts: 0 });
    expect(ops[1]?.seq).toBeGreaterThan(laterSeq);
    const n1 = await getNote('n1');
    expect(n1?.sync).toBe('pending');
    expect(n1?.syncReason).toBeUndefined();
  });

  it('requeues an append when the failed note has no op left', async () => {
    const seq = await saveNote(note('n1'));
    await settleOp(seq, { op: 'remove', note: { sync: 'failed', syncReason: 'google-bad-image' } });
    await requeueNote('n1');
    expect(await allOps()).toMatchObject([{ kind: 'append', noteId: 'n1' }]);
  });

  it('queues one op when Retry is pressed twice', async () => {
    const seq = await saveNote(note('n1'));
    await settleOp(seq, { op: { status: 'failed' }, note: { sync: 'failed' } });
    await requeueNote('n1');
    await requeueNote('n1');
    expect(await allOps()).toMatchObject([{ kind: 'append', noteId: 'n1', status: 'ready' }]);
  });

  it('leaves a note that is not failed alone', async () => {
    const seq = await saveNote(note('n1'));
    await requeueNote('n1');
    expect(await allOps()).toMatchObject([{ seq, kind: 'append' }]);
  });
});

describe('notebook Doc', () => {
  it('sets and clears the docId', async () => {
    await setNotebookDoc({ notebookId: 'react', docId: 'doc1' });
    expect((await getNotebook('react'))?.docId).toBe('doc1');
    await setNotebookDoc({ notebookId: 'react', docId: undefined });
    expect((await getNotebook('react'))?.docId).toBeUndefined();
  });

  it('fails for a missing notebook', async () => {
    await expectCode(setNotebookDoc({ notebookId: 'gone', docId: 'doc1' }), 'notebook-not-found');
  });

  it('drops a rename op and clears the Doc in one transaction', async () => {
    await setNotebookDoc({ notebookId: 'react', docId: 'doc1' });
    await renameNotebook('react', 'React 2', 'react 2');
    const [rename] = await allOps();
    await settleOp(rename?.seq ?? -1, {
      op: 'remove',
      notebookDoc: { notebookId: 'react', docId: undefined },
    });
    expect(await allOps()).toEqual([]);
    expect((await getNotebook('react'))?.docId).toBeUndefined();
  });

  it('records the Doc created by a note append with the note', async () => {
    const seq = await saveNote(note('n1', 'react'));
    await settleOp(seq, {
      op: 'remove',
      note: { sync: 'synced', docId: 'doc1' },
      notebookDoc: { notebookId: 'react', docId: 'doc1' },
    });
    expect((await getNotebook('react'))?.docId).toBe('doc1');
    expect((await getNote('n1'))?.docId).toBe('doc1');
  });

  it('settles the op even if the notebook was deleted meanwhile', async () => {
    const seq = await saveNote(note('n1', 'react'));
    await deleteNotebook('react');
    await settleOp(seq, { op: 'remove', notebookDoc: { notebookId: 'react', docId: 'doc1' } });
    expect(await allOps()).toEqual([]);
    expect(await getNotebook('react')).toBeUndefined();
  });
});

describe('pendingDriveFiles', () => {
  it('adds and removes a file', async () => {
    await addPendingDriveFile('f1', T0);
    expect(await listPendingDriveFiles()).toEqual([{ fileId: 'f1', createdAt: T0 }]);
    await removePendingDriveFile('f1');
    expect(await listPendingDriveFiles()).toEqual([]);
  });
});

describe('reads', () => {
  it('lists non-deleted notes newest first, overall and per notebook', async () => {
    await saveNote(note('a', 'react', T0 + 1));
    await saveNote(note('b', INBOX_ID, T0 + 2));
    await saveNote(note('c', 'react', T0 + 3));
    await saveNote(note('d', 'react', T0 + 4));
    await deleteNote('d', T0 + 5);
    expect((await listNotes()).map((n) => n.id)).toEqual(['c', 'b', 'a']);
    expect((await listNotesInNotebook('react')).map((n) => n.id)).toEqual(['c', 'a']);
  });

  it('counts non-deleted notes by sync state', async () => {
    const seq = await saveNote(note('a'));
    await saveNote(note('b'));
    await saveNote(note('c'));
    await settleOp(seq, { op: 'remove', note: { sync: 'synced' } });
    await deleteNote('c', T0);
    expect(await countBySync()).toEqual({ pending: 1, synced: 1, failed: 0 });
  });

  it('returns the lowest non-failed op as the queue head', async () => {
    expect(await getQueueHead()).toBeUndefined();
    const first = await saveNote(note('a'));
    const second = await saveNote(note('b'));
    await updateOp(first, { status: 'failed' });
    expect((await getQueueHead())?.seq).toBe(second);
    await updateOp(second, { status: 'waiting', nextAt: T0 });
    expect(await getQueueHead()).toMatchObject({ seq: second, status: 'waiting' });
  });
});
