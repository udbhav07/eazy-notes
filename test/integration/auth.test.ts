import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleFake, type GoogleFake } from '../fakes/googleFake.ts';
import { DB_NAME, INBOX_ID } from '../../src/shared/constants.ts';
import { getNotebook } from '../../src/shared/db.ts';
import { addPendingDriveFile, createNotebook } from '../../src/shared/db.write.ts';
import { listPendingDriveFiles } from '../../src/shared/db.ts';
import { AppError } from '../../src/shared/errors.ts';
import type { GoogleState } from '../../src/shared/storage.ts';

vi.mock('../../src/sw/google/rateLimit.ts', () => ({
  acquire: vi.fn(() => Promise.resolve()),
  holdAll: vi.fn(),
}));
const runner = vi.hoisted(() => ({ kick: vi.fn(), whenIdle: vi.fn(() => Promise.resolve()) }));
vi.mock('../../src/sw/sync/runner.ts', () => runner);

const { checkAccount, connectGoogle, disconnectGoogle } =
  await import('../../src/sw/google/auth.ts');

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let fake: GoogleFake;
let store: Map<string, unknown>;
let interactive: () => Promise<{ token: string; grantedScopes: string[] }>;
let cleared: number;

const google = (): GoogleState | undefined => store.get('google') as GoogleState | undefined;
const caught = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

beforeEach(async () => {
  await deleteDB(DB_NAME);
  fake = createGoogleFake();
  store = new Map();
  cleared = 0;
  runner.kick.mockClear();
  interactive = () => Promise.resolve({ token: fake.token, grantedScopes: [DRIVE_SCOPE] });
  vi.stubGlobal('fetch', fake.fetch);
  vi.stubGlobal('chrome', {
    identity: {
      ...fake.identity,
      getAuthToken: (options: { interactive: boolean }) =>
        options.interactive ? interactive() : fake.identity.getAuthToken(),
      clearAllCachedAuthTokens: () => {
        cleared++;
        return Promise.resolve();
      },
    },
    storage: {
      local: {
        get: (key: string) => Promise.resolve(store.has(key) ? { [key]: store.get(key) } : {}),
        set: (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store.set(k, v);
          return Promise.resolve();
        },
        remove: (key: string) => {
          store.delete(key);
          return Promise.resolve();
        },
      },
    },
  });
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      postMessage(): void {}
      close(): void {}
    },
  );
  const now = Date.now();
  await createNotebook({
    id: INBOX_ID,
    name: 'Inbox',
    nameKey: 'inbox',
    createdAt: now,
    lastUsedAt: now,
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('connectGoogle', () => {
  it('connects, creates the folder and kicks sync', async () => {
    await connectGoogle();
    const state = google();
    expect(state).toMatchObject({
      status: 'connected',
      email: 'user@example.com',
      permissionId: 'perm-1',
    });
    expect([...fake.files.values()].map((f) => f.id)).toContain(state?.folderId);
    expect(runner.kick).toHaveBeenCalledOnce();
  });

  it('stays connected when the folder cannot be created', async () => {
    fake.inject({ kind: 'status', status: 500 }, { method: 'GET', path: '/files', times: 99 });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await connectGoogle();
    expect(google()?.status).toBe('connected');
    expect(google()?.folderId).toBeUndefined();
  });

  it('treats a cancelled consent as no error and restores the state', async () => {
    interactive = () => Promise.reject(new Error('The user did not approve access.'));
    await connectGoogle();
    expect(google()?.status).toBe('disconnected');
    expect(runner.kick).not.toHaveBeenCalled();
  });

  it.each([
    ['User is not signed in.', 'google-no-chrome-account'],
    ['Sign-in is disabled by policy.', 'google-sign-in-disabled'],
    ['Sign-in has been turned off.', 'google-sign-in-disabled'],
    ['boom', 'internal'],
  ])('maps "%s" to %s', async (message, code) => {
    interactive = () => Promise.reject(new Error(message));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const error = await caught(connectGoogle());
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    expect(google()?.status).toBe('disconnected');
  });

  it('rejects a token without the drive.file scope', async () => {
    interactive = () => Promise.resolve({ token: fake.token, grantedScopes: [] });
    expect(((await caught(connectGoogle())) as AppError).code).toBe('google-not-granted');
  });

  it('forgets folder and Doc IDs when the account changed', async () => {
    store.set('google', { status: 'reconnect', permissionId: 'other', folderId: 'old-folder' });
    store.set('docCache', { x: {} });
    await import('../../src/shared/db.write.ts').then(({ setNotebookDoc }) =>
      setNotebookDoc({ notebookId: INBOX_ID, docId: 'old-doc' }),
    );
    await connectGoogle();
    expect(store.has('docCache')).toBe(false);
    expect((await getNotebook(INBOX_ID))?.docId).toBeUndefined();
    expect(google()?.folderId).not.toBe('old-folder');
  });

  it('keeps both folders when the same account reconnects', async () => {
    await connectGoogle();
    const folderId = google()?.folderId;
    store.set('google', { ...google(), status: 'reconnect', screenshotsFolderId: 'shots' });
    await connectGoogle();
    expect(google()?.folderId).toBe(folderId);
    expect(google()?.screenshotsFolderId).toBe('shots');
  });
});

describe('checkAccount', () => {
  it('does nothing while disconnected', async () => {
    await checkAccount();
    expect(fake.calls).toHaveLength(0);
  });

  it('keeps a matching account connected', async () => {
    await connectGoogle();
    await checkAccount();
    expect(google()?.status).toBe('connected');
  });

  it('pauses on a different account', async () => {
    await connectGoogle();
    fake.account = { emailAddress: 'else@example.com', permissionId: 'perm-2' };
    await checkAccount();
    expect(google()).toMatchObject({ status: 'reconnect', wrongAccountEmail: 'else@example.com' });
    await connectGoogle();
    expect(google()?.wrongAccountEmail).toBeUndefined();
  });

  it('asks to reconnect when the grant was revoked', async () => {
    await connectGoogle();
    fake.revoked = true;
    await checkAccount();
    expect(google()?.status).toBe('reconnect');
  });

  it('asks to reconnect on insufficientPermissions', async () => {
    await connectGoogle();
    fake.inject({ kind: 'status', status: 403, reason: 'insufficientPermissions' });
    await checkAccount();
    expect(google()?.status).toBe('reconnect');
  });

  it('stays connected when offline', async () => {
    await connectGoogle();
    fake.inject({ kind: 'offline' }, { times: 5 });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await checkAccount();
    expect(google()?.status).toBe('connected');
  });
});

describe('disconnectGoogle', () => {
  it('waits for the runner, deletes pending files, revokes and clears tokens', async () => {
    await connectGoogle();
    const { folderId } = google() ?? {};
    const fileId = [...fake.files.keys()].find((id) => id !== folderId) ?? folderId ?? '';
    fake.files.set('leak', { ...fake.files.get(fileId)!, id: 'leak' });
    await addPendingDriveFile('leak', Date.now());
    await disconnectGoogle();
    expect(runner.whenIdle).toHaveBeenCalled();
    expect(fake.files.has('leak')).toBe(false);
    expect(await listPendingDriveFiles()).toEqual([]);
    expect(fake.revoked).toBe(true);
    expect(cleared).toBe(1);
    expect(google()).toMatchObject({ status: 'disconnected', permissionId: 'perm-1' });
    expect(google()?.email).toBeUndefined();
  });

  it('still clears cached tokens when the revoke hangs', async () => {
    await connectGoogle();
    fake.inject({ kind: 'hang' }, { path: '/revoke' });
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 10);
      return controller.signal;
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await disconnectGoogle();
    expect(cleared).toBe(1);
  });

  it('ignores a failed revoke', async () => {
    await connectGoogle();
    fake.inject({ kind: 'offline' }, { path: '/revoke' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await disconnectGoogle();
    expect(google()?.status).toBe('disconnected');
    expect(cleared).toBe(1);
  });
});
