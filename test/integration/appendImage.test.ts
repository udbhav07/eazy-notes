import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DB_NAME,
  IMAGE_UPLOAD_MAX_PIXELS,
  IMAGE_UPLOAD_MAX_WIDTH_PX,
  INBOX_ID,
  MINUTE_MS,
} from '../../src/shared/constants.ts';
import { getNote, listPendingDriveFiles, openDb } from '../../src/shared/db.ts';
import { createNotebook, saveNote } from '../../src/shared/db.write.ts';
import type { Note, QueueOp } from '../../src/shared/types.ts';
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
const queue = async (): Promise<QueueOp[]> => (await openDb()).getAll('queue');
const uploads = (): GoogleFake['files'] extends Map<string, infer F> ? F[] : never =>
  [...fake.files.values()].filter((f) => f.name.endsWith('.png'));
const imageRequests = (): { insertInlineImage?: { uri: string; objectSize: unknown } }[] =>
  fake.calls
    .filter((c) => c.path.endsWith(':batchUpdate'))
    .flatMap((c) => (c.body as { requests: object[] }).requests);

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

describe('image append', () => {
  it('uploads, shares, inserts with the uc URL and width, then deletes the file', async () => {
    await saveImage('a');
    await run();

    const note = await getNote('a');
    expect(note).toMatchObject({ sync: 'synced' });
    expect(note?.rangeName).toMatch(/^en_a_\d+$/);
    const insert = imageRequests().find((r) => r.insertInlineImage)!.insertInlineImage!;
    expect(insert.uri).toMatch(/^https:\/\/drive\.google\.com\/uc\?export=download&id=/);
    expect(insert.objectSize).toEqual({ width: { magnitude: 300, unit: 'PT' } });
    expect(fake.namedRanges(note!.docId!).map((r) => r.name)).toContain(note!.rangeName);
    expect(uploads()).toEqual([]);
    expect(await listPendingDriveFiles()).toEqual([]);
    expect(await queue()).toEqual([]);
  });

  it('puts the upload in the screenshots folder, not in the notebook folder', async () => {
    await saveImage('a');
    await run();
    const folders = [...fake.files.values()].filter((f) => f.name === 'screenshots');
    expect(folders).toHaveLength(1);
    expect((storage.get('google') as { screenshotsFolderId?: string }).screenshotsFolderId).toBe(
      folders[0]!.id,
    );
  });

  it('uploads a copy scaled to the width limit and leaves the original alone', async () => {
    const drawImage = vi.fn();
    const close = vi.fn();
    const canvas = vi.fn(function (this: object, width: number, height: number) {
      Object.assign(this, {
        width,
        height,
        getContext: () => ({ drawImage }),
        convertToBlob: () => Promise.resolve(new Blob(['scaled'], { type: 'image/png' })),
      });
    });
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ close }));
    vi.stubGlobal('OffscreenCanvas', canvas);
    const original = png(IMAGE_UPLOAD_MAX_WIDTH_PX * 2, 1000);
    await saveImage('a', original);
    await run();

    expect(canvas).toHaveBeenCalledWith(IMAGE_UPLOAD_MAX_WIDTH_PX, 500);
    expect(close).toHaveBeenCalled();
    expect(await getNote('a')).toMatchObject({ sync: 'synced' });
    const { getImage } = await import('../../src/shared/db.ts');
    expect((await getImage('a'))?.size).toBe(original.size);
  });

  it('also scales down an image over the pixel limit', async () => {
    const canvas = vi.fn(function (this: object, width: number, height: number) {
      Object.assign(this, {
        getContext: () => ({ drawImage: vi.fn() }),
        convertToBlob: () => Promise.resolve(new Blob([`${width}x${height}`])),
      });
    });
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ close: vi.fn() }));
    vi.stubGlobal('OffscreenCanvas', canvas);
    await saveImage('a', png(1000, IMAGE_UPLOAD_MAX_PIXELS / 500));
    await run();
    const [width, height] = canvas.mock.calls[0] as [number, number];
    expect(width * height).toBeLessThanOrEqual(IMAGE_UPLOAD_MAX_PIXELS);
  });

  it('deletes a file a crash left behind at the start of the next run', async () => {
    await saveImage('a');
    // The Doc write fails and the delete is lost, as when the SW dies after the upload.
    fake.inject({ kind: 'status', status: 500 }, { method: 'POST', path: ':batchUpdate' });
    fake.inject({ kind: 'offline' }, { method: 'DELETE', times: 20 });
    await run();
    expect(uploads()).toHaveLength(1);
    expect((await listPendingDriveFiles()).map((f) => f.fileId)).toEqual([uploads()[0]!.id]);
    expect(fake.permissions.get(uploads()[0]!.id)).toHaveLength(1);

    fake.clearFaults();
    vi.setSystemTime(Date.now() + 10 * MINUTE_MS);
    await run();

    expect(await getNote('a')).toMatchObject({ sync: 'synced' });
    expect(uploads()).toEqual([]);
    expect(await listPendingDriveFiles()).toEqual([]);
  });

  it('marks the note failed when the organisation blocks sharing, and leaves no file', async () => {
    await saveImage('a');
    fake.inject(
      { kind: 'status', status: 403, reason: 'forbidden', apiStatus: 'PERMISSION_DENIED' },
      { method: 'POST', path: '/permissions' },
    );
    await run();

    expect(await getNote('a')).toMatchObject({
      sync: 'failed',
      syncReason: 'google-sharing-blocked',
    });
    expect(uploads()).toEqual([]);
    expect(await listPendingDriveFiles()).toEqual([]);
  });

  it.each([
    ['truncated', new Blob([new Uint8Array(10)])],
    ['not a PNG', new Blob([new Uint8Array(32)])],
  ])('fails the note at once when the image is %s', async (_name, image) => {
    await saveImage('a', image);
    await run();
    expect(await getNote('a')).toMatchObject({ sync: 'failed', syncReason: 'google-bad-image' });
    expect(uploads()).toEqual([]);
  });

  it('fails the note at once when the stored image is missing', async () => {
    await saveImage('a');
    await (await openDb()).delete('images', 'a');
    await run();
    expect(await getNote('a')).toMatchObject({ sync: 'failed', syncReason: 'google-bad-image' });
  });

  it('logs a failed delete and keeps the record for the next run', async () => {
    await saveImage('a');
    fake.inject({ kind: 'offline' }, { method: 'DELETE', times: 20 });
    await run();
    expect(await getNote('a')).toMatchObject({ sync: 'synced' });
    expect(await listPendingDriveFiles()).toHaveLength(1);
    expect(storage.get('errorLog')).toContainEqual(
      expect.objectContaining({ errorClass: 'NetworkError', code: 'imageDelete' }),
    );
  });
});
