import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, INBOX_ID } from '../../src/shared/constants.ts';
import { createNotebook, saveNote } from '../../src/shared/db.write.ts';
import type { Note } from '../../src/shared/types.ts';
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
const { dismissNotice } = await import('../../src/sw/sync/ops.ts');

const T0 = 1_700_000_000_000;
let fake: GoogleFake;
let storage: Map<string, unknown>;

/** The first 24 bytes of a PNG: signature, IHDR length and type, width, height. */
const png = (width: number, height: number): Blob => {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([bytes], { type: 'image/png' });
};

const imageNote = (id: string, imageWidthCss = 400): Note => ({
  id,
  notebookId: INBOX_ID,
  type: 'image',
  plain: '',
  title: 'T',
  url: 'https://example.com/',
  createdAt: T0,
  imageWidthCss,
  sync: 'pending',
});

const saveImage = (id: string, image = png(400, 300), imageWidthCss = 400): Promise<number> =>
  saveNote(imageNote(id, imageWidthCss), { image, thumb: png(10, 10) });
const run = async (): Promise<void> => {
  kick();
  await whenIdle();
};
const sharingBlockedNotices = (): unknown[] =>
  ((storage.get('notices') as { kind: string }[] | undefined) ?? []).filter(
    (notice) => notice.kind === 'sharingBlocked',
  );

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

describe('sharing-blocked notice', () => {
  it('adds one banner per notebook, however many screenshots fail', async () => {
    await saveImage('a');
    await saveImage('b');
    fake.inject(
      { kind: 'status', status: 403, reason: 'forbidden', apiStatus: 'PERMISSION_DENIED' },
      { method: 'POST', path: '/permissions', times: 2 },
    );
    await run();

    expect(sharingBlockedNotices()).toMatchObject([
      { kind: 'sharingBlocked', notebookId: INBOX_ID },
    ]);
  });

  it('dismissNotice removes only the named banner', async () => {
    storage.set('notices', [
      { id: 'a', kind: 'docAlmostFull', at: 1 },
      { id: 'b', kind: 'docRecreated', at: 2 },
    ]);
    await dismissNotice('a');
    expect(storage.get('notices')).toEqual([{ id: 'b', kind: 'docRecreated', at: 2 }]);
  });
});
