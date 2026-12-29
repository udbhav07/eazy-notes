import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DAY_MS,
  DB_NAME,
  DRIVE_FULL_RECHECK_MS,
  INBOX_ID,
  MINUTE_MS,
  SECOND_MS,
} from '../../src/shared/constants.ts';
import { getNote, getNotebook, listPendingDriveFiles, openDb } from '../../src/shared/db.ts';
import {
  addPendingDriveFile,
  createNotebook,
  moveNote,
  saveNote,
  updateOp,
} from '../../src/shared/db.write.ts';
import type { Note, QueueOp } from '../../src/shared/types.ts';
import { createGoogleFake, type GoogleFake } from '../fakes/googleFake.ts';

const alerts = vi.hoisted(() => ({
  alertSyncFailed: vi.fn(() => Promise.resolve()),
  alertDriveFull: vi.fn(() => Promise.resolve()),
  clearDriveFullAlert: vi.fn(() => Promise.resolve()),
}));
const auth = vi.hoisted(() => ({ checkAccount: vi.fn(() => Promise.resolve()) }));

vi.mock('../../src/sw/google/rateLimit.ts', () => ({
  acquire: vi.fn(() => Promise.resolve()),
  holdAll: vi.fn(),
}));
vi.mock('../../src/sw/alerts.ts', () => alerts);
vi.mock('../../src/sw/google/auth.ts', () => auth);

const { kick, retryNote, retryNow, setDriveSync, whenIdle } =
  await import('../../src/sw/sync/runner.ts');

const T0 = 1_700_000_000_000;
let fake: GoogleFake;
let storage: Map<string, unknown>;
let alarms: { create: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> };

const note = (id: string, plain = id, notebookId = INBOX_ID): Note => ({
  id,
  notebookId,
  type: 'text',
  plain,
  title: 'T',
  url: 'https://example.com/',
  createdAt: T0,
  sync: 'pending',
});

const save = (id: string, plain = id, notebookId = INBOX_ID): Promise<number> =>
  saveNote(note(id, plain, notebookId));
const ops = async (): Promise<QueueOp[]> => (await openDb()).getAll('queue');
const head = async (): Promise<QueueOp> => (await ops())[0]!;
const run = async (): Promise<void> => {
  kick();
  await whenIdle();
};
const advance = (ms: number): void => void vi.setSystemTime(Date.now() + ms);
const google = (): { status: string; pausedReason?: string; folderId?: string } =>
  storage.get('google') as { status: string };
const docId = async (notebookId = INBOX_ID): Promise<string> =>
  (await getNotebook(notebookId))!.docId!;
const writes = (): number => fake.calls.filter((c) => c.path.endsWith(':batchUpdate')).length;
const onWrite = { method: 'POST', path: ':batchUpdate' };

beforeEach(async () => {
  await deleteDB(DB_NAME);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  fake = createGoogleFake();
  storage = new Map([['google', { status: 'connected', permissionId: 'perm-1' }]]);
  alarms = { create: vi.fn(() => Promise.resolve()), clear: vi.fn(() => Promise.resolve()) };
  for (const fn of [...Object.values(alerts), auth.checkAccount]) fn.mockClear();
  vi.stubGlobal('fetch', fake.fetch);
  vi.stubGlobal('chrome', {
    identity: fake.identity,
    alarms,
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

afterEach(async () => {
  await whenIdle();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ordering', () => {
  it('writes notes in save order, marks them synced and empties the queue', async () => {
    const seqs = [await save('a'), await save('b'), await save('c')];
    await run();
    const doc = await docId();
    expect(fake.paragraphs(doc)).toEqual(['a', '', 'b', '', 'c', '']);
    for (const [i, id] of ['a', 'b', 'c'].entries()) {
      const synced = (await getNote(id))!;
      expect(synced).toMatchObject({
        sync: 'synced',
        docId: doc,
        rangeName: `en_${id}_${seqs[i]}`,
      });
    }
    expect(await ops()).toEqual([]);
    expect(alarms.clear).toHaveBeenCalledWith('sync');
  });

  it('checks the account once per run and does nothing when not connected', async () => {
    await save('a');
    storage.set('google', { status: 'disconnected' });
    await run();
    expect(fake.calls).toHaveLength(0);
    expect(auth.checkAccount).not.toHaveBeenCalled();
    storage.set('google', { status: 'connected' });
    await run();
    expect(auth.checkAccount).toHaveBeenCalledTimes(1);
  });

  it('sends nothing while Drive sync is paused, and syncs once it is turned back on', async () => {
    await save('a');
    await setDriveSync(false);
    await run();
    expect(fake.calls).toHaveLength(0);
    expect((await getNote('a'))?.sync).toBe('pending');
    await setDriveSync(true);
    await whenIdle();
    expect((await getNote('a'))?.sync).toBe('synced');
  });

  it('stops when the account check pauses syncing', async () => {
    await save('a');
    auth.checkAccount.mockImplementationOnce(() => {
      storage.set('google', { status: 'reconnect' });
      return Promise.resolve();
    });
    await run();
    expect(fake.calls).toHaveLength(0);
    expect((await head()).status).toBe('ready');
  });

  it('is single-flight: kicks during a run make exactly one more run, and a note saved mid-run is picked up', async () => {
    await save('a');
    const realFetch = fake.fetch;
    let late = false;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if (!late && (args[0] as string).endsWith(':batchUpdate')) {
        late = true;
        await save('late');
        kick();
        kick();
      }
      return realFetch(...args);
    });
    kick();
    kick();
    kick();
    await whenIdle();
    expect(auth.checkAccount).toHaveBeenCalledTimes(2);
    expect(fake.paragraphs(await docId())).toEqual(['a', '', 'late', '']);
  });

  it('broadcasts the changed note after each op', async () => {
    const channel = new BroadcastChannel('db');
    const seen: unknown[] = [];
    channel.onmessage = (event: MessageEvent) =>
      seen.push((event.data as { changed: unknown }).changed);
    await save('a');
    await run();
    await vi.waitFor(() => expect(seen).toContainEqual(['a']));
    channel.close();
  });
});

describe('whenIdle and disconnect', () => {
  it('resolves at once when no run is in flight', async () => {
    await expect(whenIdle()).resolves.toBeUndefined();
  });

  it('waits for the run, and a disconnect lets the op in flight finish but stops the rest', async () => {
    await save('a');
    await save('b');
    const realFetch = fake.fetch;
    let disconnected = false;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
      if (!disconnected && (args[0] as string).endsWith(':batchUpdate')) {
        disconnected = true;
        storage.set('google', { status: 'disconnected' });
      }
      return realFetch(...args);
    });
    kick();
    let idle = false;
    void whenIdle().then(() => (idle = true));
    await Promise.resolve();
    expect(idle).toBe(false);
    await whenIdle();
    expect(idle).toBe(true);
    expect(fake.paragraphs(await docId())).toEqual(['a', '']);
    expect((await getNote('a'))!.sync).toBe('synced');
    expect(await getNote('b')).toMatchObject({ sync: 'pending' });
    expect(await ops()).toHaveLength(1);
  });
});

describe('failures', () => {
  it('a transient failure holds the head, sets the alarm, and the next note waits behind it', async () => {
    await save('a');
    await save('b');
    fake.inject({ kind: 'status', status: 500 }, onWrite);
    await run();
    const first = await head();
    expect(first).toMatchObject({
      status: 'waiting',
      attempts: 1,
      firstTriedAt: T0,
      nextAt: T0 + 30 * SECOND_MS,
    });
    expect(alarms.create).toHaveBeenCalledWith('sync', { when: T0 + 30 * SECOND_MS });
    expect(fake.paragraphs(await docId())).toEqual(['']);
    expect((await getNote('a'))!.sync).toBe('pending');
    expect(alerts.alertSyncFailed).not.toHaveBeenCalled();

    await run(); // Not due yet.
    expect(writes()).toBe(1);
    advance(31 * SECOND_MS);
    await run();
    expect(fake.paragraphs(await docId())).toEqual(['a', '', 'b', '']);
  });

  it('a permanent failure marks that note and moves on, with one alert', async () => {
    await save('a');
    await save('b');
    fake.inject(
      {
        kind: 'status',
        status: 400,
        apiStatus: 'FAILED_PRECONDITION',
        message: 'Precondition check failed.',
      },
      onWrite,
    );
    await run();
    expect(await getNote('a')).toMatchObject({ sync: 'failed', syncReason: 'google-doc-too-big' });
    expect(await getNote('b')).toMatchObject({ sync: 'synced' });
    expect(fake.paragraphs(await docId())).toEqual(['b', '']);
    expect((await ops()).map((o) => o.status)).toEqual(['failed']);
    expect(alerts.alertSyncFailed).toHaveBeenCalledWith(1);
  });

  it('the 8th counted attempt demotes a stuck head to ⚠ and the queue moves on', async () => {
    const seq = await save('a');
    await save('b');
    await updateOp(seq, { attempts: 7, firstTriedAt: T0 });
    fake.inject({ kind: 'status', status: 500 }, onWrite);
    await run();
    expect(await getNote('a')).toMatchObject({ sync: 'failed', syncReason: 'google-retry-limit' });
    expect((await getNote('b'))!.sync).toBe('synced');
    expect(alerts.alertSyncFailed).toHaveBeenCalledTimes(1);
  });

  it('24 hours after the first try demotes the head too', async () => {
    const seq = await save('a');
    await updateOp(seq, { attempts: 2, firstTriedAt: T0 - DAY_MS - 1 });
    fake.inject({ kind: 'status', status: 503 }, onWrite);
    await run();
    expect(await getNote('a')).toMatchObject({ sync: 'failed', syncReason: 'google-retry-limit' });
  });

  it('records errors without messages, ids or content', async () => {
    await save('a', 'secret words');
    fake.inject({ kind: 'status', status: 500, message: 'secret words doc-1' }, onWrite);
    await run();
    expect(storage.get('errorLog')).toEqual([
      { at: T0, opKind: 'append', errorClass: 'GoogleError', code: '500:backendError' },
    ]);
  });

  it('caps the error log at 20', async () => {
    await save('a');
    for (let i = 0; i < 25; i++) {
      fake.inject({ kind: 'status', status: 500 }, onWrite);
      advance(DAY_MS / 100);
      await run();
      await updateOp((await head()).seq, { attempts: 0, nextAt: 0 });
    }
    expect((storage.get('errorLog') as unknown[]).length).toBe(20);
  });

  it('an op killed mid-run is counted and retried, and finds its note if the write happened', async () => {
    const seq = await save('a');
    await run();
    const doc = await docId();
    // Pretend the SW died right after the write: put the note and op back as they were.
    const db = await openDb();
    await db.put('notes', { ...note('a'), docId: undefined });
    await db.add('queue', {
      kind: 'append',
      noteId: 'a',
      seq,
      status: 'running',
      attempts: 0,
      kills: 0,
      nextAt: 0,
    });
    await run();
    expect(fake.paragraphs(doc)).toEqual(['a', '']);
    expect((await getNote('a'))!.sync).toBe('synced');
    expect(await ops()).toEqual([]);
  });

  it('counts the kill on a still-failing op', async () => {
    const seq = await save('a');
    await updateOp(seq, { status: 'running' });
    fake.inject({ kind: 'status', status: 500 }, onWrite);
    await run();
    expect(await head()).toMatchObject({ kills: 1, attempts: 1, status: 'waiting' });
  });

  it('ends an op that reaches 5 kills at startup without trying it again, and alerts', async () => {
    const seq = await save('a');
    await save('b');
    await updateOp(seq, { status: 'running', kills: 4 });
    await run();
    expect(await getNote('a')).toMatchObject({ sync: 'failed', syncReason: 'google-retry-limit' });
    expect(await getNote('b')).toMatchObject({ sync: 'synced' });
    expect(fake.paragraphs(await docId())).toEqual(['b', '']);
    expect(alerts.alertSyncFailed).toHaveBeenCalledTimes(1);
  });
});

describe('park and drop', () => {
  it('parks the op of a deleted note on the note, and drops the op of a missing note', async () => {
    const parked = await save('a');
    const dropped = await save('gone');
    await save('b');
    const db = await openDb();
    await db.put('notes', { ...note('a'), deletedAt: T0 });
    await db.delete('notes', 'gone');
    await run();
    expect((await getNote('a'))!.deletedOp).toMatchObject({ seq: parked, kind: 'append' });
    expect((await ops()).map((o) => o.seq)).toEqual([]);
    expect(dropped).toBeGreaterThan(parked);
    expect(fake.paragraphs(await docId())).toEqual(['b', '']);
  });
});

describe('global pause', () => {
  it('a second 401 pauses everything for reconnect; nothing is lost; connecting resumes', async () => {
    await save('a');
    await save('b');
    fake.inject({ kind: 'status', status: 401, reason: 'authError' }, { times: 2 });
    await run();
    expect(google().status).toBe('reconnect');
    expect((await ops()).map((o) => o.status)).toEqual(['ready', 'ready']);
    expect(alerts.alertSyncFailed).not.toHaveBeenCalled();

    const calls = fake.calls.length;
    await run();
    expect(fake.calls).toHaveLength(calls);

    storage.set('google', { status: 'connected' });
    await run();
    expect(fake.paragraphs(await docId())).toEqual(['a', '', 'b', '']);
  });

  it('a revoked grant pauses for reconnect without calling Google', async () => {
    await save('a');
    fake.revoked = true;
    await run();
    expect(google().status).toBe('reconnect');
  });
});

describe('Drive full', () => {
  it('pauses all syncing with one alert, rechecks every 30 minutes, and resumes when space is back', async () => {
    await save('a');
    await save('b');
    fake.driveFull = true;
    await run();
    expect(google().pausedReason).toBe('driveFull');
    expect(alerts.alertDriveFull).toHaveBeenCalledTimes(1);
    expect(await head()).toMatchObject({
      status: 'waiting',
      nextAt: T0 + DRIVE_FULL_RECHECK_MS,
      attempts: 0,
    });
    expect(alarms.create).toHaveBeenLastCalledWith('sync', { when: T0 + DRIVE_FULL_RECHECK_MS });
    expect((await getNote('a'))!.sync).toBe('pending');

    const calls = fake.calls.length;
    advance(10 * MINUTE_MS);
    await run();
    expect(fake.calls).toHaveLength(calls);

    advance(21 * MINUTE_MS);
    await run(); // Still full: stays paused, no second alert.
    expect(alerts.alertDriveFull).toHaveBeenCalledTimes(1);
    expect((await head()).nextAt).toBe(Date.now() + DRIVE_FULL_RECHECK_MS);

    fake.driveFull = false;
    advance(31 * MINUTE_MS);
    await run();
    expect(google().pausedReason).toBeUndefined();
    expect(alerts.clearDriveFullAlert).toHaveBeenCalledTimes(1);
    expect(fake.paragraphs(await docId())).toEqual(['a', '', 'b', '']);
  });

  it('drops the pause when the queue empties on its own', async () => {
    storage.set('google', { status: 'connected', pausedReason: 'driveFull' });
    await run();
    expect(google().pausedReason).toBeUndefined();
    expect(alerts.clearDriveFullAlert).toHaveBeenCalledTimes(1);
  });
});

describe('lost reply and conflicts', () => {
  it('a reply lost after the write does not duplicate the note on the retry', async () => {
    await save('a');
    fake.inject({ kind: 'lostReply' }, onWrite);
    await run();
    expect(await head()).toMatchObject({
      status: 'waiting',
      attempts: 0,
      nextAt: T0 + 30 * SECOND_MS,
    });
    expect(fake.paragraphs(await docId())).toEqual(['a', '']);

    advance(31 * SECOND_MS);
    await run();
    expect(fake.paragraphs(await docId())).toEqual(['a', '']);
    expect(writes()).toBe(1);
    expect(await getNote('a')).toMatchObject({ sync: 'synced' });
    expect(await ops()).toEqual([]);
  });

  it('a stale revision is rebuilt up to 3 times within one attempt', async () => {
    await save('a');
    fake.inject(
      {
        kind: 'status',
        status: 400,
        apiStatus: 'INVALID_ARGUMENT',
        message: 'does not match the latest revision',
      },
      { ...onWrite, times: 3 },
    );
    await run();
    expect(writes()).toBe(4);
    expect(fake.paragraphs(await docId())).toEqual(['a', '']);
    expect(storage.get('errorLog')).toBeUndefined();
  });

  it('a fourth conflict makes the op transient, counted once, nothing written', async () => {
    await save('a');
    fake.inject(
      {
        kind: 'status',
        status: 400,
        apiStatus: 'INVALID_ARGUMENT',
        message: 'does not match the latest revision',
      },
      { ...onWrite, times: 4 },
    );
    await run();
    expect(writes()).toBe(4);
    expect(await head()).toMatchObject({ status: 'waiting', attempts: 1 });
    expect(fake.paragraphs(await docId())).toEqual(['']);
    expect((await getNote('a'))!.sync).toBe('pending');
  });
});

describe('offline (journey 4)', () => {
  it('5 notes saved offline wait uncounted, then reach the Doc in order', async () => {
    for (const id of ['n1', 'n2', 'n3', 'n4', 'n5']) await save(id);
    fake.inject({ kind: 'offline' }, { times: 1000 });
    await run();
    expect(await head()).toMatchObject({
      status: 'waiting',
      attempts: 0,
      nextAt: T0 + 30 * SECOND_MS,
    });
    expect((await head()).firstTriedAt).toBeUndefined();
    expect(await ops()).toHaveLength(5);
    expect(alerts.alertSyncFailed).not.toHaveBeenCalled();

    advance(10 * DAY_MS); // Offline time never counts toward the 24 h limit.
    await run();
    expect(await ops()).toHaveLength(5);

    fake.clearFaults();
    advance(31 * SECOND_MS);
    await run();
    expect(fake.paragraphs(await docId())).toEqual([
      'n1',
      '',
      'n2',
      '',
      'n3',
      '',
      'n4',
      '',
      'n5',
      '',
    ]);
    expect(await ops()).toEqual([]);
  });
});

describe('Docs deleted or trashed in Drive (M-46)', () => {
  it('recreates the Doc once when the write itself says 404, then retries at once', async () => {
    await save('a');
    await run();
    const old = await docId();
    await save('b');
    const realFetch = fake.fetch;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
      if ((args[0] as string).endsWith(':batchUpdate')) {
        fake.files.delete(old); // Deleted in Drive after the runner last looked.
        fake.docs.delete(old);
      }
      return realFetch(...args);
    });
    await run();
    const fresh = await docId();
    expect(fresh).not.toBe(old);
    expect(fake.paragraphs(fresh)).toEqual(['b', '']);
    expect(storage.get('notices')).toMatchObject([{ kind: 'docRecreated', notebookId: INBOX_ID }]);
    expect(await ops()).toEqual([]);
  });

  it('a second recreate for the same op in a run backs off instead of looping', async () => {
    await save('a');
    fake.inject({ kind: 'status', status: 404, apiStatus: 'NOT_FOUND' }, { ...onWrite, times: 2 });
    await run();
    expect(await head()).toMatchObject({ status: 'waiting', attempts: 1 });
  });
});

describe('recreate details', () => {
  it('logs the recreate, and an op that already recreated once backs off the next time', async () => {
    await save('a');
    await run();
    await save('b');
    const doc = await docId();
    const realFetch = fake.fetch;
    let deletions = 0;
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
      if ((args[0] as string).endsWith(':batchUpdate') && deletions++ < 2) {
        const id = /documents\/([^/:]+):/.exec(args[0] as string)![1]!;
        fake.files.delete(id); // Deleted in Drive again, even the new Doc.
        fake.docs.delete(id);
      }
      return realFetch(...args);
    });
    await run();
    expect(storage.get('errorLog')).toHaveLength(2); // the recreate, then the repeat
    expect(await head()).toMatchObject({ status: 'waiting', attempts: 1 });
    expect(await docId()).not.toBe(doc);
  });

  it('keeps backing off on later runs: no new Doc and no second notice', async () => {
    await save('a');
    await run();
    await save('b');
    fake.inject({ kind: 'status', status: 404, apiStatus: 'NOT_FOUND' }, { ...onWrite, times: 3 });
    await run();
    expect(await head()).toMatchObject({ status: 'waiting', attempts: 1, lastReason: 'recreate' });
    const docs = fake.docs.size;
    advance(31 * SECOND_MS);
    await run();
    expect(await head()).toMatchObject({ status: 'waiting', attempts: 2, lastReason: 'recreate' });
    expect(fake.docs.size).toBe(docs);
    expect(storage.get('notices')).toHaveLength(1);
    advance(2 * MINUTE_MS);
    await run(); // The fault is used up, so the write now goes through.
    expect(await ops()).toEqual([]);
    expect((await getNote('b'))!.sync).toBe('synced');
    expect(fake.docs.size).toBe(docs);
  });

  it('a 404 with no Doc yet (the folder) retries once without a "Doc deleted" notice', async () => {
    await save('a');
    fake.inject(
      { kind: 'status', status: 404, apiStatus: 'NOT_FOUND' },
      { method: 'POST', path: '/drive/v3/files', times: 1 },
    );
    await run();
    expect(storage.get('notices')).toBeUndefined();
    expect(fake.paragraphs(await docId())).toEqual(['a', '']);
  });

  it('a Doc found trashed is logged', async () => {
    await save('a');
    await run();
    fake.trashFile(await docId());
    await save('b');
    await run();
    expect(storage.get('errorLog')).toEqual([
      { at: T0, opKind: 'append', errorClass: 'DocGone', code: 'trashed' },
    ]);
  });
});

describe('what failed decides the verdict', () => {
  it('a FAILED_PRECONDITION from a read is transient, not "Doc too big"', async () => {
    await save('a');
    fake.inject(
      {
        kind: 'status',
        status: 400,
        apiStatus: 'FAILED_PRECONDITION',
        message: 'Precondition check failed.',
      },
      { method: 'GET', path: '/documents/' },
    );
    await run();
    expect(await head()).toMatchObject({ status: 'waiting', attempts: 1 });
    expect((await getNote('a'))!.sync).toBe('pending');
    expect(alerts.alertSyncFailed).not.toHaveBeenCalled();
  });
});

describe('runner failures', () => {
  it('an error in the runner itself releases the op without counting a kill, and the retry checks the Doc', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await save('a');
    const realSet = chrome.storage.local.set.bind(chrome.storage.local);
    let broken = true;
    chrome.storage.local.set = (items: Record<string, unknown>) =>
      broken && 'errorLog' in items ? Promise.reject(new Error('storage broke')) : realSet(items);
    fake.inject({ kind: 'status', status: 500 }, onWrite);
    await run();
    broken = false;
    expect(await head()).toMatchObject({ status: 'waiting', kills: 0, lastReason: 'interrupted' });
    await run();
    expect((await getNote('a'))!.sync).toBe('synced');
    expect(fake.paragraphs(await docId())).toEqual(['a', '']);
    log.mockRestore();
  });
});

describe('pendingDriveFiles cleanup', () => {
  it('deletes each leftover file at the start of a run; a file already gone counts as done', async () => {
    fake.files.set('left', {
      id: 'left',
      name: 'x.png',
      mimeType: 'image/png',
      parents: [],
      appProperties: {},
      trashed: false,
      createdTime: 'x',
    });
    await addPendingDriveFile('left', T0);
    await addPendingDriveFile('already-gone', T0);
    await run();
    expect(fake.files.has('left')).toBe(false);
    expect(await listPendingDriveFiles()).toEqual([]);
  });

  it('keeps a file it could not delete, logs it, and still syncs notes', async () => {
    await addPendingDriveFile('left', T0);
    await save('a');
    fake.inject({ kind: 'status', status: 500 }, { method: 'DELETE' });
    await run();
    expect((await listPendingDriveFiles()).map((f) => f.fileId)).toEqual(['left']);
    expect(storage.get('errorLog')).toHaveLength(1);
    expect((await getNote('a'))!.sync).toBe('synced');
  });
});

describe('moves during a write', () => {
  it('queues a move op behind a note whose notebook changed while it was written', async () => {
    await createNotebook({
      id: 'nb',
      name: 'Other',
      nameKey: 'other',
      createdAt: T0,
      lastUsedAt: T0,
    });
    await save('a');
    const realFetch = fake.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if ((args[0] as string).endsWith(':batchUpdate')) await moveNote('a', 'nb');
      return realFetch(...args);
    });
    await run();
    expect((await ops()).map((o) => o.kind)).toEqual(['move']);
  });
});

describe('retry', () => {
  it('retryNote queues a failed note again behind the waiting ops, as pending', async () => {
    const waitingSeq = await save('w');
    await updateOp(waitingSeq, { status: 'waiting', nextAt: T0 + DRIVE_FULL_RECHECK_MS });
    const oldSeq = await save('a');
    await updateOp(oldSeq, { status: 'failed', lastReason: 'google-retry-limit' });
    await (
      await openDb()
    ).put('notes', { ...note('a'), sync: 'failed', syncReason: 'google-retry-limit' });

    await retryNote('a');
    await whenIdle(); // The waiting op ahead of it holds the queue.

    const seqs = (await ops()).map((op) => op.seq);
    expect(seqs).not.toContain(oldSeq);
    expect(Math.max(...seqs)).toBeGreaterThan(waitingSeq);
    expect(seqs).toHaveLength(2);
    expect((await getNote('a'))?.sync).toBe('pending');
  });

  it('retryNow clears the Drive-full pause and runs ops that were backing off', async () => {
    const seq = await save('a');
    await updateOp(seq, { status: 'waiting', nextAt: T0 + DRIVE_FULL_RECHECK_MS });
    storage.set('google', { status: 'connected', pausedReason: 'driveFull' });

    await retryNow();
    await whenIdle();

    expect((await getNote('a'))?.sync).toBe('synced');
    expect(google().pausedReason).toBeUndefined();
  });
});
