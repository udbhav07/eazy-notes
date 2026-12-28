import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, INBOX_ID, UNDO_DELETE_MS } from '../../src/shared/constants.ts';
import { getNote, getNotebook, listNotebooks, openDb } from '../../src/shared/db.ts';
import { saveNote } from '../../src/shared/db.write.ts';
import { ensureInbox } from '../../src/sw/install.ts';
import type { Note, QueueOp } from '../../src/shared/types.ts';

const kick = vi.hoisted(() => vi.fn());
vi.mock('../../src/sw/sync/runner.ts', () => ({ kick }));

const svc = await import('../../src/sw/notebooks.ts');

let storage: Map<string, unknown>;
const T0 = 1_700_000_000_000;
const ops = async (): Promise<QueueOp[]> => (await openDb()).getAll('queue');
const code = async (run: Promise<unknown>): Promise<unknown> =>
  run.then(
    () => 'ok',
    (error: { code?: string }) => error.code,
  );

const note = (id: string, notebookId = INBOX_ID): Note => ({
  id,
  notebookId,
  type: 'text',
  plain: id,
  title: 'T',
  url: 'https://example.com/',
  createdAt: T0,
  sync: 'pending',
});

/** Saves a note (queues an append) and marks it synced with its append removed, as after a sync. */
async function saveSynced(id: string, notebookId: string): Promise<void> {
  await saveNote({
    ...note(id, notebookId),
    sync: 'synced',
    docId: 'd',
    rangeName: 'r',
    contentHash: 'h',
  });
  const db = await openDb();
  for (const op of await db.getAll('queue')) await db.delete('queue', op.seq);
}

beforeEach(async () => {
  await deleteDB(DB_NAME);
  storage = new Map();
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: (key: string) => Promise.resolve(storage.has(key) ? { [key]: storage.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) storage.set(key, value);
          return Promise.resolve();
        },
      },
    },
  });
  kick.mockReset();
  await ensureInbox(T0);
  storage.set('activeNotebookId', INBOX_ID);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('names', () => {
  it('rejects empty, padded and too-long names', async () => {
    expect(await code(svc.createNotebook('', false))).toBe('name-empty');
    expect(await code(svc.createNotebook(' a', false))).toBe('name-spaces');
    expect(await code(svc.createNotebook('a'.repeat(61), false))).toBe('name-too-long');
    expect(await code(svc.createNotebook('a'.repeat(60), false))).toBe('ok');
  });

  it('rejects a duplicate in any case, on create and rename', async () => {
    const { notebookId } = await svc.createNotebook('React', false);
    expect(await code(svc.createNotebook('react', false))).toBe('name-taken');
    const other = await svc.createNotebook('Vue', false);
    expect(await code(svc.renameNotebook(other.notebookId, 'REACT'))).toBe('name-taken');
    expect(await code(svc.renameNotebook(notebookId, 'React'))).toBe('ok');
  });

  it('keeps Inbox from being renamed or deleted', async () => {
    expect(await code(svc.renameNotebook(INBOX_ID, 'X'))).toBe('inbox-protected');
    expect(await code(svc.deleteNotebook(INBOX_ID))).toBe('inbox-protected');
  });

  it('queues a rename op and kicks the runner', async () => {
    const { notebookId } = await svc.createNotebook('React', false);
    await svc.renameNotebook(notebookId, 'Reactive');
    expect((await getNotebook(notebookId))?.name).toBe('Reactive');
    expect(await ops()).toEqual([expect.objectContaining({ kind: 'rename', notebookId })]);
    expect(kick).toHaveBeenCalled();
  });
});

describe('active notebook', () => {
  it('makeActive switches it; a plain create does not', async () => {
    const a = await svc.createNotebook('A', false);
    expect(storage.get('activeNotebookId')).toBe(INBOX_ID);
    const b = await svc.createNotebook('B', true);
    expect(storage.get('activeNotebookId')).toBe(b.notebookId);
    vi.spyOn(Date, 'now').mockReturnValue(T0 + 5);
    await svc.setActive(a.notebookId);
    expect(storage.get('activeNotebookId')).toBe(a.notebookId);
    expect((await getNotebook(a.notebookId))?.lastUsedAt).toBe(T0 + 5);
  });

  it('moving a note never changes it', async () => {
    const { notebookId } = await svc.createNotebook('A', false);
    await saveNote(note('n1'));
    await svc.moveNote('n1', { notebookId });
    await svc.moveNote('n1', { newNotebookName: 'B' });
    expect(storage.get('activeNotebookId')).toBe(INBOX_ID);
  });

  it('deleting the active notebook makes Inbox active; another stays', async () => {
    const a = await svc.createNotebook('A', true);
    const b = await svc.createNotebook('B', false);
    await svc.deleteNotebook(b.notebookId);
    expect(storage.get('activeNotebookId')).toBe(a.notebookId);
    await svc.deleteNotebook(a.notebookId);
    expect(storage.get('activeNotebookId')).toBe(INBOX_ID);
  });
});

describe('deleting a notebook', () => {
  it('moves notes to Inbox, clears Doc links, drops renames', async () => {
    const { notebookId } = await svc.createNotebook('A', false);
    await saveSynced('s', notebookId);
    await saveNote(note('u', notebookId));
    await svc.renameNotebook(notebookId, 'A2');
    await svc.deleteNotebook(notebookId);
    expect(await getNotebook(notebookId)).toBeUndefined();
    const synced = await getNote('s');
    expect(synced).toMatchObject({ notebookId: INBOX_ID, sync: 'synced' });
    expect(synced?.docId).toBeUndefined();
    expect(synced?.rangeName).toBeUndefined();
    expect(synced?.contentHash).toBeUndefined();
    expect((await getNote('u'))?.notebookId).toBe(INBOX_ID);
    expect((await ops()).some((op) => op.kind === 'rename')).toBe(false);
    expect((await listNotebooks()).map((n) => n.id)).toEqual([INBOX_ID]);
  });
});

describe('moving a note', () => {
  it('unsynced: only the notebook changes, no extra op', async () => {
    const { notebookId } = await svc.createNotebook('A', false);
    await saveNote(note('n'));
    await svc.moveNote('n', { notebookId });
    expect((await getNote('n'))?.notebookId).toBe(notebookId);
    expect(await ops()).toEqual([expect.objectContaining({ kind: 'append', noteId: 'n' })]);
  });

  it('synced: adds a move op and kicks', async () => {
    const { notebookId } = await svc.createNotebook('A', false);
    await saveSynced('n', INBOX_ID);
    kick.mockReset();
    await svc.moveNote('n', { notebookId });
    expect(await ops()).toEqual([expect.objectContaining({ kind: 'move', noteId: 'n' })]);
    expect(kick).toHaveBeenCalled();
  });

  it('rejects the same notebook', async () => {
    await saveNote(note('n'));
    expect(await code(svc.moveNote('n', { notebookId: INBOX_ID }))).toBe('same-notebook');
  });

  it('creates the new notebook with the move, or nothing on a name error', async () => {
    await saveNote(note('n'));
    await svc.moveNote('n', { newNotebookName: 'Fresh' });
    const fresh = (await listNotebooks()).find((nb) => nb.name === 'Fresh');
    expect((await getNote('n'))?.notebookId).toBe(fresh?.id);
    await saveNote(note('m'));
    expect(await code(svc.moveNote('m', { newNotebookName: 'fresh' }))).toBe('name-taken');
    expect((await getNote('m'))?.notebookId).toBe(INBOX_ID);
    expect(await code(svc.moveNote('m', { newNotebookName: ' x' }))).toBe('name-spaces');
  });
});

describe('deleting a note', () => {
  it('an unsynced note leaves the queue, and undo restores its op with the same seq', async () => {
    await saveNote(note('n'));
    const [before] = await ops();
    await svc.deleteNote('n');
    expect(await ops()).toEqual([]);
    expect((await getNote('n'))?.deletedAt).toBeDefined();
    await svc.undoDelete('n');
    expect(await ops()).toEqual([before]);
    expect((await getNote('n'))?.deletedAt).toBeUndefined();
  });

  it('a synced note keeps its Doc fields, so nothing reaches Docs', async () => {
    await saveSynced('n', INBOX_ID);
    await svc.deleteNote('n');
    expect(await getNote('n')).toMatchObject({ sync: 'synced', docId: 'd' });
    expect(await ops()).toEqual([]);
  });

  it('undo fails after the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    await saveNote(note('n'));
    await svc.deleteNote('n');
    vi.setSystemTime(T0 + UNDO_DELETE_MS + 1);
    expect(await code(svc.undoDelete('n'))).toBe('undo-expired');
  });

  it('sweep removes expired deletes with their images, keeps recent ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    await saveNote(note('old'), { image: new Blob(['i']), thumb: new Blob(['t']) });
    await saveNote(note('new'));
    await svc.deleteNote('old');
    vi.setSystemTime(T0 + UNDO_DELETE_MS + 1);
    await svc.deleteNote('new');
    await svc.sweep();
    const db = await openDb();
    expect(await getNote('old')).toBeUndefined();
    expect(await db.get('images', 'old')).toBeUndefined();
    expect(await db.get('thumbs', 'old')).toBeUndefined();
    expect(await getNote('new')).toBeDefined();
  });
});

describe('broadcast', () => {
  it('announces note IDs for note writes and "all" for notebook writes', async () => {
    const received: unknown[] = [];
    const listener = new BroadcastChannel('db');
    listener.onmessage = (event): void => void received.push(event.data);
    await saveNote(note('n'));
    await svc.deleteNote('n');
    await svc.createNotebook('Z', false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    listener.close();
    expect(received).toContainEqual({ changed: ['n'] });
    expect(received).toContainEqual({ changed: 'all' });
  });
});
