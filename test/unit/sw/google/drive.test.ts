import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleFake, type GoogleFake } from '../../../fakes/googleFake.ts';
import { GoogleError } from '../../../../src/sw/google/client.ts';
import {
  createDoc,
  createFolder,
  deleteFile,
  ensureDoc,
  ensureFolder,
  ensureScreenshotsFolder,
  escapeQuery,
  findDoc,
  findFolderByName,
  generateId,
  getAccount,
  isTrashed,
  renameFile,
  shareAnyone,
  uploadFile,
} from '../../../../src/sw/google/drive.ts';

vi.mock('../../../../src/sw/google/rateLimit.ts', () => ({
  acquire: vi.fn(() => Promise.resolve()),
  holdAll: vi.fn(),
}));

let fake: GoogleFake;

beforeEach(() => {
  fake = createGoogleFake();
  vi.stubGlobal('fetch', fake.fetch);
  vi.stubGlobal('chrome', { identity: fake.identity });
});

afterEach(() => vi.unstubAllGlobals());

const caught = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

describe('escapeQuery', () => {
  it.each([
    ['plain', 'plain'],
    ["Bob's", "Bob\\'s"],
    ['a\\b', 'a\\\\b'],
    ["\\'", "\\\\\\'"],
  ])('%s', (input, expected) => expect(escapeQuery(input)).toBe(expected));
});

describe('folders', () => {
  it('ensureFolder creates once, then finds it by appProperties', async () => {
    const id = await ensureFolder();
    expect(await ensureFolder()).toBe(id);
    expect(fake.files.size).toBe(1);
    expect(fake.files.get(id)).toMatchObject({
      name: 'eazy-notes',
      appProperties: { eazyNotes: 'root' },
    });
  });

  it('finds a moved or renamed folder by its property, and the oldest of two', async () => {
    const first = await createFolder('root');
    await createFolder('root');
    fake.files.get(first)!.name = 'Renamed by the user';
    fake.files.get(first)!.parents = ['elsewhere'];
    expect(await ensureFolder()).toBe(first);
  });

  it('falls back to the folder name when the property is missing, and ignores trashed ones', async () => {
    const plain = await createFolder('root');
    fake.files.get(plain)!.appProperties = {};
    expect(await ensureFolder()).toBe(plain);
    fake.trashFile(plain);
    expect(await ensureFolder()).not.toBe(plain);
  });

  it('screenshots subfolder is created under the root and reused', async () => {
    const root = await ensureFolder();
    const shots = await ensureScreenshotsFolder(root);
    expect(await ensureScreenshotsFolder(root)).toBe(shots);
    expect(fake.files.get(shots)).toMatchObject({
      name: 'screenshots',
      parents: [root],
      appProperties: { eazyNotes: 'screenshots' },
    });
    fake.trashFile(shots);
    expect(await ensureScreenshotsFolder(root)).not.toBe(shots);
  });

  it('findFolderByName with a quote in the name and parent', async () => {
    const root = await ensureFolder();
    const odd = await createFolder('screenshots', root);
    fake.files.get(odd)!.name = "it's \\ odd";
    expect(await findFolderByName("it's \\ odd", root)).toBe(odd);
    expect(await findFolderByName("it's \\ odd", 'other')).toBeUndefined();
  });
});

describe('Docs in a folder', () => {
  it('ensureDoc finds by name inside the folder or creates it, with a hostile name', async () => {
    const folder = await ensureFolder();
    const name = "Bob's \\ 'quoted' notes";
    const id = await ensureDoc(name, folder);
    expect(await ensureDoc(name, folder)).toBe(id);
    expect(fake.docs.has(id)).toBe(true);
    expect(fake.files.get(id)).toMatchObject({ name, parents: [folder] });
    expect(await findDoc(name, 'another-folder')).toBeUndefined();
    expect(await findDoc("Bob's", folder)).toBeUndefined();
  });

  it('skips trashed Docs and prefers the oldest', async () => {
    const folder = await ensureFolder();
    const a = await createDoc('React', folder);
    const b = await createDoc('React', folder);
    expect(await findDoc('React', folder)).toBe(a);
    fake.trashFile(a);
    expect(await findDoc('React', folder)).toBe(b);
  });
});

describe('single-endpoint calls', () => {
  it('getAccount', async () => {
    expect(await getAccount()).toEqual(fake.account);
  });

  it('isTrashed, and a missing file is a 404 GoogleError', async () => {
    const id = await createDoc('d', await ensureFolder());
    expect(await isTrashed(id)).toBe(false);
    fake.trashFile(id);
    expect(await isTrashed(id)).toBe(true);
    expect(await caught(isTrashed('missing'))).toMatchObject({ status: 404, reason: 'notFound' });
  });

  it('renameFile', async () => {
    const id = await createDoc('old', await ensureFolder());
    await renameFile(id, "new 'name'");
    expect(fake.files.get(id)?.name).toBe("new 'name'");
  });

  it('upload flow: generateId, uploadFile, shareAnyone, deleteFile', async () => {
    const shots = await ensureScreenshotsFolder(await ensureFolder());
    const id = await generateId();
    await uploadFile({
      id,
      name: 'a.png',
      parentId: shots,
      mimeType: 'image/png',
      bytes: new Blob(['PNGDATA']),
    });
    expect(fake.files.get(id)).toMatchObject({
      name: 'a.png',
      parents: [shots],
      mimeType: 'image/png',
      size: 7,
    });
    await shareAnyone(id);
    expect(fake.permissions.get(id)).toMatchObject([{ type: 'anyone', role: 'reader' }]);
    expect(await deleteFile(id)).toBe(true);
    expect(fake.files.has(id)).toBe(false);
  });

  it('deleteFile treats 404 as already done but rethrows other errors', async () => {
    expect(await deleteFile('gone')).toBe(false);
    const id = await createDoc('d', await ensureFolder());
    fake.inject({ kind: 'status', status: 500 });
    expect(await caught(deleteFile(id))).toBeInstanceOf(GoogleError);
  });

  it('typed errors pass through: Drive full on create, sharing refused', async () => {
    const folder = await ensureFolder();
    fake.driveFull = true;
    expect(await caught(createDoc('x', folder))).toMatchObject({
      status: 403,
      reason: 'storageQuotaExceeded',
    });
    fake.driveFull = false;
    const id = await createDoc('x', folder);
    fake.inject({
      kind: 'status',
      status: 403,
      reason: 'forbidden',
      apiStatus: 'PERMISSION_DENIED',
    });
    expect(await caught(shareAnyone(id))).toMatchObject({ status: 403, reason: 'forbidden' });
  });
});
