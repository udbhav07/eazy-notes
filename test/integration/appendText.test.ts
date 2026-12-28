import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, INBOX_ID } from '../../src/shared/constants.ts';
import { getNotebook, getQueueHead } from '../../src/shared/db.ts';
import { createNotebook, saveNote } from '../../src/shared/db.write.ts';
import { sha256Hex } from '../../src/shared/hash.ts';
import type { Note, QueueOp } from '../../src/shared/types.ts';
import { buildRemove } from '../../src/sw/google/buildRemove.ts';
import { batchUpdate, getEndState, getRemoveState } from '../../src/sw/google/docs.ts';
import { runOp } from '../../src/sw/sync/ops.ts';
import { createGoogleFake, type GoogleFake } from '../fakes/googleFake.ts';

vi.mock('../../src/sw/google/rateLimit.ts', () => ({
  acquire: vi.fn(() => Promise.resolve()),
  holdAll: vi.fn(),
}));

const T0 = 1_700_000_000_000;
let fake: GoogleFake;
let storage: Map<string, unknown>;

const note = (id: string, plain: string, notebookId = INBOX_ID): Note => ({
  id,
  notebookId,
  type: 'text',
  plain,
  title: 'T',
  url: 'https://example.com/',
  createdAt: T0,
  sync: 'pending',
});

/** Saves a note and runs its queued op once, as the runner would. */
async function append(
  id: string,
  plain: string,
  notebookId = INBOX_ID,
  ctx = { checkedDocs: new Set<string>() },
) {
  await saveNote(note(id, plain, notebookId));
  const op = (await getQueueHead()) as QueueOp;
  const result = await runOp(op, note(id, plain, notebookId), ctx);
  const { openDb } = await import('../../src/shared/db.ts');
  await (await openDb()).delete('queue', op.seq);
  return { op, result };
}

const docOf = async (notebookId = INBOX_ID): Promise<string> =>
  (await getNotebook(notebookId))!.docId!;
const fullReads = (): number =>
  fake.calls.filter((c) => c.query.get('fields')?.includes('documentStyle')).length;

beforeEach(async () => {
  await deleteDB(DB_NAME);
  fake = createGoogleFake();
  storage = new Map([['google', { status: 'connected', permissionId: 'perm-1' }]]);
  vi.stubGlobal('fetch', fake.fetch);
  vi.stubGlobal('chrome', {
    identity: fake.identity,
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
  await createNotebook({
    id: INBOX_ID,
    name: 'Inbox',
    nameKey: 'inbox',
    createdAt: T0,
    lastUsedAt: T0,
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('buildRemove against the fake', () => {
  it('removes the middle note and its separator but keeps the final newline', async () => {
    const a = await append('a', 'one');
    const b = await append('b', 'two');
    await append('c', 'three');
    const docId = await docOf();
    const { revisionId, namedRanges, body } = await getRemoveState(docId);
    const range = namedRanges.find((r) => r.name === b.result.note.rangeName)!;
    const { contentWidthPt } = await getEndState(docId);
    expect(contentWidthPt).toBe(468);
    await batchUpdate(docId, buildRemove(range, body), revisionId);
    expect(fake.paragraphs(docId)).toEqual(['one', '', 'three', '']);
    expect(fake.rangeText(docId, a.result.note.rangeName!)).toBe('one');
    expect(fake.namedRanges(docId).map((r) => r.name)).not.toContain(b.result.note.rangeName);
    // The Doc still ends with exactly one empty paragraph, and the next append lands after it.
    await append('d', 'four');
    expect(fake.paragraphs(docId)).toEqual(['one', '', 'three', '', 'four', '']);
  });

  it('removes the last note and leaves an empty Doc ending', async () => {
    await append('a', 'one');
    const b = await append('b', 'two');
    const docId = await docOf();
    const { revisionId, namedRanges, body } = await getRemoveState(docId);
    const range = namedRanges.find((r) => r.name === b.result.note.rangeName)!;
    await batchUpdate(docId, buildRemove(range, body), revisionId);
    expect(fake.paragraphs(docId)).toEqual(['one', '']);
  });
});

describe('text append', () => {
  it('creates the folder and a Doc named after the notebook, then writes the note', async () => {
    const { op, result } = await append('n1', 'hello');
    const docId = await docOf();
    const folder = [...fake.files.values()].find((f) => f.appProperties.eazyNotes === 'root')!;
    expect(fake.files.get(docId)).toMatchObject({ name: 'Inbox', parents: [folder.id] });
    expect((storage.get('google') as { folderId: string }).folderId).toBe(folder.id);
    expect(fake.paragraphs(docId)).toEqual(['hello', '']);
    expect(result.note).toEqual({
      sync: 'synced',
      syncReason: undefined,
      docId,
      rangeName: `en_n1_${op.seq}`,
      contentHash: await sha256Hex('hello'),
    });
    expect(result.follow).toBeUndefined();
  });

  it('lays notes out as [note][empty] and each named range covers exactly its note', async () => {
    const a = await append('a', 'one');
    const b = await append('b', 'two\nlines');
    const c = await append('c', 'three');
    const docId = await docOf();
    expect(fake.paragraphs(docId)).toEqual(['one', '', 'two', 'lines', '', 'three', '']);
    expect(fake.rangeText(docId, a.result.note.rangeName!)).toBe('one');
    expect(fake.rangeText(docId, b.result.note.rangeName!)).toBe('two\nlines');
    expect(fake.rangeText(docId, c.result.note.rangeName!)).toBe('three');
  });

  it('appends after text the user typed, and rebuilds from a full read after the Doc changed', async () => {
    await append('a', 'one');
    const docId = await docOf();
    expect(fullReads()).toBe(1);
    fake.userEdit(docId, 'mine');
    await append('b', 'two');
    expect(fake.paragraphs(docId)).toEqual(['one', 'mine', '', 'two', '']);
    expect(fullReads()).toBe(2);
  });

  it('uses the cached end state while the revision is unchanged (one cheap read, no full read)', async () => {
    await append('a', 'one');
    await append('b', 'two');
    await append('c', 'three');
    expect(fullReads()).toBe(1);
    const cheap = fake.calls.filter((c) => c.query.get('fields') === 'revisionId');
    expect(cheap).toHaveLength(2);
  });

  it('starts a Doc that already holds user text on a new paragraph', async () => {
    await append('a', 'one');
    const docId = await docOf();
    fake.userEdit(docId, 'x');
    fake.userEdit(docId, 'y');
    await append('b', 'two');
    expect(fake.paragraphs(docId).slice(-3)).toEqual(['', 'two', '']);
  });

  it('sanitises the text before writing and hashing', async () => {
    const { result } = await append('a', 'a\r\nb\u0001c');
    expect(fake.paragraphs(await docOf())).toEqual(['a', 'bc', '']);
    expect(result.note.contentHash).toBe(await sha256Hex('a\nbc'));
  });

  it('keeps one Doc per notebook, found again by name when the notebook has no docId', async () => {
    await createNotebook({
      id: 'nb',
      name: "Bob's 'React'",
      nameKey: "bob's 'react'",
      createdAt: T0,
      lastUsedAt: T0,
    });
    await append('a', 'one', 'nb');
    const first = await docOf('nb');
    expect(first).not.toBe(await docOf());
    const { openDb } = await import('../../src/shared/db.ts');
    const db = await openDb();
    await db.put('notebooks', { ...(await getNotebook('nb'))!, docId: undefined });
    await append('b', 'two', 'nb');
    expect(await docOf('nb')).toBe(first);
    expect(fake.paragraphs(first)).toEqual(['one', '', 'two', '']);
  });

  it('checks the Doc for the trash once per run, not once per op', async () => {
    const ctx = { checkedDocs: new Set<string>() };
    await append('a', 'one', INBOX_ID, ctx);
    await append('b', 'two', INBOX_ID, ctx);
    await append('c', 'three', INBOX_ID, ctx);
    const trashChecks = fake.calls.filter((c) => c.query.get('fields') === 'trashed');
    expect(trashChecks.length).toBeLessThanOrEqual(1);
  });

  it('after an earlier try, finds its named range and writes nothing again (lost reply)', async () => {
    const first = await append('a', 'one');
    const docId = await docOf();
    const writes = (): number => fake.calls.filter((c) => c.path.endsWith(':batchUpdate')).length;
    const before = writes();
    const op = { ...first.op, attempts: 1, lastReason: 'connection' };
    const result = await runOp(op, note('a', 'one'), { checkedDocs: new Set() });
    expect(writes()).toBe(before);
    expect(result.note).toMatchObject({ sync: 'synced', rangeName: `en_a_${op.seq}`, docId });
    expect(fake.paragraphs(docId)).toEqual(['one', '']);
    expect(storage.get('docCache')).toEqual({});
  });

  it('does not look for a named range on a first attempt', async () => {
    await append('a', 'one');
    expect(fake.calls.some((c) => c.query.get('fields') === 'namedRanges')).toBe(false);
  });

  it('warns once the Doc is past 80% of the size limit (M-47)', async () => {
    await append('a', 'one');
    fake.userEdit(await docOf(), 'x'.repeat(815_000));
    await append('b', 'y'.repeat(2000));
    expect(storage.get('notices')).toMatchObject([{ kind: 'docAlmostFull', notebookId: INBOX_ID }]);
  });

  it('warns once: only the append that crosses 80% adds a notice, later ones add none', async () => {
    await append('a', 'one');
    fake.userEdit(await docOf(), 'x'.repeat(815_000));
    await append('b', 'y'.repeat(2000));
    await append('c', 'y'.repeat(2000));
    await append('d', 'two');
    expect(storage.get('notices')).toHaveLength(1);
  });

  it('asks for a move when the note changed notebook during the write', async () => {
    await createNotebook({
      id: 'nb',
      name: 'Other',
      nameKey: 'other',
      createdAt: T0,
      lastUsedAt: T0,
    });
    const { openDb } = await import('../../src/shared/db.ts');
    await saveNote(note('a', 'one'));
    const op = (await getQueueHead())!;
    const realFetch = fake.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if ((args[0] as string).endsWith(':batchUpdate')) {
        const db = await openDb();
        await db.put('notes', { ...note('a', 'one'), notebookId: 'nb' });
      }
      return realFetch(...args);
    });
    const result = await runOp(op, note('a', 'one'), { checkedDocs: new Set() });
    expect(result.follow).toEqual([{ kind: 'move', noteId: 'a' }]);
  });

  it('throws notebook-not-found for a missing notebook and internal for ops not built yet', async () => {
    await saveNote(note('a', 'one'));
    const op = (await getQueueHead())!;
    await expect(
      runOp(op, note('a', 'one', 'gone'), { checkedDocs: new Set() }),
    ).rejects.toMatchObject({
      code: 'notebook-not-found',
    });
    await expect(
      runOp({ ...op, kind: 'move', noteId: 'a' }, note('a', 'one'), { checkedDocs: new Set() }),
    ).rejects.toMatchObject({ code: 'internal' });
  });

  it('forgets a trashed Doc, makes a new one in the same folder and adds a notice (M-46)', async () => {
    await append('a', 'one');
    const old = await docOf();
    fake.trashFile(old);
    await append('b', 'two');
    const fresh = await docOf();
    expect(fresh).not.toBe(old);
    expect(fake.files.get(fresh)?.parents).toEqual(fake.files.get(old)?.parents);
    expect(fake.paragraphs(old)).toEqual(['one', '']);
    expect(fake.paragraphs(fresh)).toEqual(['two', '']);
    expect(storage.get('notices')).toMatchObject([{ kind: 'docRecreated', notebookId: INBOX_ID }]);
  });

  it('treats a Doc deleted in Drive the same way', async () => {
    await append('a', 'one');
    const old = await docOf();
    fake.files.delete(old);
    fake.docs.delete(old);
    await append('b', 'two');
    expect(fake.paragraphs(await docOf())).toEqual(['two', '']);
  });

  it('makes a new folder when the stored one is trashed, only when a Doc must be created', async () => {
    await append('a', 'one');
    const google = storage.get('google') as { folderId: string };
    const oldFolder = google.folderId;
    fake.trashFile(oldFolder);
    await append('b', 'two'); // The Doc is fine, so the folder is not looked at.
    expect((storage.get('google') as { folderId: string }).folderId).toBe(oldFolder);
    fake.trashFile(await docOf());
    await append('c', 'three');
    const folderId = (storage.get('google') as { folderId: string }).folderId;
    expect(folderId).not.toBe(oldFolder);
    expect(fake.files.get(await docOf())?.parents).toEqual([folderId]);
  });
});
