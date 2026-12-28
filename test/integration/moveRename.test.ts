import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, INBOX_ID } from '../../src/shared/constants.ts';
import { getNote, getNotebook, openDb } from '../../src/shared/db.ts';
import { createNotebook, moveNote, renameNotebook, saveNote } from '../../src/shared/db.write.ts';
import type { Note, QueueOp } from '../../src/shared/types.ts';
import { batchUpdate, getRemoveState } from '../../src/sw/google/docs.ts';
import { runOp } from '../../src/sw/sync/ops.ts';
import { createGoogleFake, type GoogleFake } from '../fakes/googleFake.ts';

const alerts = vi.hoisted(() => ({
  alertSyncFailed: vi.fn(() => Promise.resolve()),
  alertDriveFull: vi.fn(() => Promise.resolve()),
  clearDriveFullAlert: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../src/sw/google/rateLimit.ts', () => ({
  acquire: vi.fn(() => Promise.resolve()),
  holdAll: vi.fn(),
}));
vi.mock('../../src/sw/alerts.ts', () => alerts);
vi.mock('../../src/sw/google/auth.ts', () => ({ checkAccount: vi.fn(() => Promise.resolve()) }));

const { kick, whenIdle } = await import('../../src/sw/sync/runner.ts');

const T0 = 1_700_000_000_000;
let fake: GoogleFake;
let storage: Map<string, unknown>;

const note = (id: string, plain: string, notebookId = 'A'): Note => ({
  id,
  notebookId,
  type: 'text',
  plain,
  title: 'T',
  url: 'https://example.com/',
  createdAt: T0,
  sync: 'pending',
});
const run = async (): Promise<void> => {
  kick();
  await whenIdle();
};
const queue = async (): Promise<QueueOp[]> => (await openDb()).getAll('queue');
const docOf = async (notebookId: string): Promise<string> =>
  (await getNotebook(notebookId))!.docId!;
/** Saves and syncs notes in notebook A, so each has a Doc position. */
const syncInA = async (...texts: string[]): Promise<void> => {
  for (const [i, text] of texts.entries()) await saveNote(note(`n${i}`, text));
  await run();
};

beforeEach(async () => {
  await deleteDB(DB_NAME);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  fake = createGoogleFake();
  storage = new Map([['google', { status: 'connected', permissionId: 'perm-1' }]]);
  vi.stubGlobal('fetch', fake.fetch);
  vi.stubGlobal('chrome', {
    identity: fake.identity,
    alarms: { create: vi.fn(() => Promise.resolve()), clear: vi.fn(() => Promise.resolve()) },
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
  for (const [id, name] of [
    [INBOX_ID, 'Inbox'],
    ['A', 'Alpha'],
    ['B', 'Beta'],
  ] as const)
    await createNotebook({ id, name, nameKey: name.toLowerCase(), createdAt: T0, lastUsedAt: T0 });
});

afterEach(async () => {
  await whenIdle();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('move', () => {
  it('removes a synced note from the old Doc and appends it to the new one', async () => {
    await syncInA('one', 'two', 'three');
    const oldDoc = await docOf('A');
    const before = await getNote('n1');
    await moveNote('n1', 'B');
    expect(await queue()).toMatchObject([{ kind: 'move', noteId: 'n1' }]);
    await run();

    expect(fake.paragraphs(oldDoc)).toEqual(['one', '', 'three', '']);
    expect(fake.paragraphs(await docOf('B'))).toEqual(['two', '']);
    const after = await getNote('n1');
    expect(after).toMatchObject({ sync: 'synced', docId: await docOf('B') });
    expect(after?.rangeName).not.toBe(before?.rangeName);
    expect(await queue()).toEqual([]);
  });

  it('only changes the notebook of an unsynced note, which then syncs to the new Doc', async () => {
    await saveNote(note('a', 'one'));
    await moveNote('a', 'B');
    expect(await queue()).toMatchObject([{ kind: 'append', noteId: 'a' }]);
    await run();
    expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
    expect((await getNotebook('A'))?.docId).toBeUndefined();
  });

  it('removes the note from its old Doc when it moved while its append was in flight', async () => {
    await saveNote(note('a', 'one'));
    const op = (await queue())[0]!;
    const realFetch = fake.fetch;
    // The user moves the note while the write is on its way.
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if ((args[0] as string).endsWith(':batchUpdate')) {
        const db = await openDb();
        await db.put('notes', { ...note('a', 'one'), notebookId: 'B' });
      }
      return realFetch(...args);
    });
    const first = await runOp(op, note('a', 'one'), { checkedDocs: new Set() });
    expect(first.follow).toEqual([{ kind: 'move', noteId: 'a' }]);
    const db = await openDb();
    await db.put('notes', { ...note('a', 'one', 'B'), ...first.note });
    await db.delete('queue', op.seq);
    await db.add('queue', {
      kind: 'move',
      noteId: 'a',
      status: 'ready',
      attempts: 0,
      kills: 0,
      nextAt: 0,
    } as QueueOp);

    await run();
    expect(fake.paragraphs(await docOf('A'))).toEqual(['']);
    expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
  });

  it('leaves the old Doc alone when the user edited the note there', async () => {
    await syncInA('one', 'two');
    const oldDoc = await docOf('A');
    const range = (await getRemoveState(oldDoc)).namedRanges.find((r) =>
      r.name.startsWith('en_n0_'),
    )!;
    const { revisionId } = await getRemoveState(oldDoc);
    await batchUpdate(
      oldDoc,
      [{ insertText: { location: { index: range.startIndex + 1 }, text: 'EDIT' } }],
      revisionId,
    );
    const edited = fake.paragraphs(oldDoc);
    expect(edited.join('')).toContain('EDIT');
    await moveNote('n0', 'B');
    await run();

    expect(fake.paragraphs(oldDoc)).toEqual(edited);
    expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
    expect(await getNote('n0')).toMatchObject({ sync: 'synced' });
  });

  it('leaves the old Doc alone when the user deleted the note there', async () => {
    await syncInA('one', 'two');
    const oldDoc = await docOf('A');
    const { revisionId, namedRanges } = await getRemoveState(oldDoc);
    const range = namedRanges.find((r) => r.name.startsWith('en_n0_'))!;
    await batchUpdate(
      oldDoc,
      [
        {
          deleteContentRange: { range: { startIndex: range.startIndex, endIndex: range.endIndex } },
        },
      ],
      revisionId,
    );
    const after = fake.paragraphs(oldDoc);
    await moveNote('n0', 'B');
    await run();

    expect(fake.paragraphs(oldDoc)).toEqual(after);
    expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
  });

  it.each([
    ['appNotAuthorizedToFile', 'a Doc of another account'],
    ['insufficientFilePermissions', 'a Doc we may not touch'],
  ])(
    'skips the removal and still appends when the source Doc is off limits (%s)',
    async (reason) => {
      await syncInA('one');
      const oldDoc = await docOf('A');
      fake.denyFile(oldDoc, reason);
      const docsBefore = fake.docs.size;
      await moveNote('n0', 'B');
      await run();

      expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
      expect(await getNote('n0')).toMatchObject({ sync: 'synced' });
      // The old notebook keeps its Doc link and no replacement is created for it.
      expect(await docOf('A')).toBe(oldDoc);
      expect(fake.docs.size).toBe(docsBefore + 1);
      expect(storage.get('notices') ?? []).toEqual([]);
    },
  );

  it('leaves the old Doc alone when the user typed after the note in its paragraph', async () => {
    await syncInA('one', 'two');
    const oldDoc = await docOf('A');
    const { revisionId, namedRanges } = await getRemoveState(oldDoc);
    const range = namedRanges.find((r) => r.name.startsWith('en_n0_'))!;
    await batchUpdate(
      oldDoc,
      [{ insertText: { location: { index: range.endIndex }, text: 'X' } }],
      revisionId,
    );
    const typed = fake.paragraphs(oldDoc);
    await moveNote('n0', 'B');
    await run();

    expect(fake.paragraphs(oldDoc)).toEqual(typed);
    expect(typed.join('')).toContain('X');
    expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
  });

  it('skips the removal when the source Doc is gone (404)', async () => {
    await syncInA('one');
    const oldDoc = await docOf('A');
    fake.files.delete(oldDoc);
    await moveNote('n0', 'B');
    await run();
    expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
    expect(await docOf('A')).toBe(oldDoc);
  });

  it('rebuilds the removal when the revision went stale', async () => {
    await syncInA('one', 'two');
    const oldDoc = await docOf('A');
    fake.inject(
      {
        kind: 'status',
        status: 400,
        message: 'Precondition check failed: does not match the latest revision',
      },
      { method: 'POST', path: ':batchUpdate' },
    );
    await moveNote('n0', 'B');
    await run();
    expect(fake.paragraphs(oldDoc)).toEqual(['two', '']);
    expect(fake.paragraphs(await docOf('B'))).toEqual(['one', '']);
  });
});

describe('rename', () => {
  it.each([
    ['deleted', (id: string) => fake.files.delete(id)],
    ['denied', (id: string) => fake.denyFile(id)],
  ])('drops the op and forgets the Doc when it was %s, without a notice', async (_name, lose) => {
    await syncInA('one');
    const doc = await docOf('A');
    const docsBefore = fake.docs.size;
    lose(doc);
    await renameNotebook('A', 'Gamma', 'gamma');
    await run();

    expect(await queue()).toEqual([]);
    expect((await getNotebook('A'))?.docId).toBeUndefined();
    expect(storage.get('notices') ?? []).toEqual([]);
    expect(fake.docs.size).toBe(docsBefore);
  });

  it('renames the notebook Doc in Drive', async () => {
    await syncInA('one');
    const doc = await docOf('A');
    await renameNotebook('A', 'Gamma', 'gamma');
    await run();
    expect(fake.files.get(doc)?.name).toBe('Gamma');
    expect(await queue()).toEqual([]);
  });

  it('does nothing for a notebook without a Doc', async () => {
    await renameNotebook('A', 'Gamma', 'gamma');
    await run();
    expect(fake.calls.filter((c) => c.method === 'PATCH')).toEqual([]);
    expect(await queue()).toEqual([]);
  });
});
