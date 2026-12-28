import {
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_REQUEST_TIMEOUT_MS,
  GOOGLE_REVOKE_URL,
} from '../../shared/constants.ts';
import { listNotebooks, listPendingDriveFiles } from '../../shared/db.ts';
import { removePendingDriveFile, setNotebookDoc } from '../../shared/db.write.ts';
import { AppError } from '../../shared/errors.ts';
import { local, type GoogleState } from '../../shared/storage.ts';
import { kick, whenIdle } from '../sync/runner.ts';
import { GoogleError } from './client.ts';
import { deleteFile, ensureFolder, getAccount } from './drive.ts';

const DISCONNECTED: GoogleState = { status: 'disconnected' };

const currentState = async (): Promise<GoogleState> => (await local.google.get()) ?? DISCONNECTED;

/** Maps Chrome's `getAuthToken` failure text to a user-facing code; `undefined` means the user cancelled. */
function connectFailure(error: unknown): AppError | undefined {
  const message = error instanceof Error ? error.message : '';
  if (/not signed in|sign in to chrome/i.test(message))
    return new AppError('google-no-chrome-account');
  if (/disabled|turned off|policy|not allowed/i.test(message))
    return new AppError('google-sign-in-disabled');
  if (/did not approve|cancel|closed|dismissed/i.test(message)) return undefined;
  console.error('[sw] getAuthToken failed', message);
  return new AppError('internal');
}

/** A new account's folder and Doc IDs would point at someone else's files, so they are forgotten. */
async function forgetDriveIds(): Promise<void> {
  await local.docCache.remove();
  for (const { id, docId } of await listNotebooks()) {
    if (docId !== undefined) await setNotebookDoc({ notebookId: id, docId: undefined });
  }
}

/** Interactive connect: consent, account, eazy-notes folder (§8.1). Needs a user click. */
export async function connectGoogle(): Promise<void> {
  const previous = await currentState();
  await local.google.set({ ...previous, status: 'connecting' });
  try {
    let grantedScopes: string[] | undefined;
    try {
      ({ grantedScopes } = await chrome.identity.getAuthToken({ interactive: true }));
    } catch (error) {
      const failure = connectFailure(error);
      if (failure) throw failure;
      await local.google.set(previous);
      return;
    }
    if (!grantedScopes?.includes(GOOGLE_DRIVE_SCOPE)) throw new AppError('google-not-granted');
    const { emailAddress, permissionId } = await getAccount();
    const sameAccount =
      previous.permissionId === undefined || previous.permissionId === permissionId;
    if (!sameAccount) await forgetDriveIds();
    const connected: GoogleState = {
      status: 'connected',
      email: emailAddress,
      permissionId,
      ...(sameAccount && {
        folderId: previous.folderId,
        screenshotsFolderId: previous.screenshotsFolderId,
      }),
    };
    await local.google.set(connected);
    try {
      await local.google.set({ ...connected, folderId: await ensureFolder() });
    } catch (error) {
      // Connect still succeeds; the runner retries the folder on its first op (§8.1).
      console.error('[sw] ensureFolder after connect failed', error);
    }
    kick();
  } catch (error) {
    await local.google.set(previous);
    throw error;
  }
}

/** Deletes screenshots left public by a crashed upload; a failure keeps the record for the next run. */
async function cleanPendingDriveFiles(): Promise<void> {
  for (const { fileId } of await listPendingDriveFiles()) {
    try {
      await deleteFile(fileId);
      await removePendingDriveFile(fileId);
    } catch (error) {
      console.error('[sw] pending Drive file cleanup failed', error);
    }
  }
}

async function revokeToken(): Promise<void> {
  try {
    const { token } = await chrome.identity.getAuthToken({ interactive: false });
    if (token) {
      await fetch(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
        signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
      });
    }
  } catch (error) {
    console.error('[sw] token revoke failed', error instanceof Error ? error.name : error);
  }
}

/** Stops syncing and revokes the token; local notes, queue and Docs are kept (§8.4). */
export async function disconnectGoogle(): Promise<void> {
  const { permissionId, folderId, screenshotsFolderId } = await currentState();
  // Disconnected first, so the runner starts no new op while this waits for the running one.
  await local.google.set({ status: 'disconnected', permissionId, folderId, screenshotsFolderId });
  await whenIdle();
  await cleanPendingDriveFiles();
  await revokeToken();
  await chrome.identity.clearAllCachedAuthTokens();
}

const isGrantLost = (error: unknown): boolean =>
  error instanceof GoogleError &&
  (error.status === 401 || (error.status === 403 && error.reason === 'insufficientPermissions'));

/** Compares Chrome's Google account with the connected one; pauses on a mismatch (§8.2). */
export async function checkAccount(): Promise<void> {
  const state = await currentState();
  if (state.status !== 'connected') return;
  try {
    const { permissionId, emailAddress } = await getAccount();
    if (permissionId !== state.permissionId) {
      await local.google.set({ ...state, status: 'reconnect', wrongAccountEmail: emailAddress });
    }
  } catch (error) {
    if (isGrantLost(error)) {
      await local.google.set({ ...state, status: 'reconnect' });
    } else {
      console.error('[sw] account check failed', error);
    }
  }
}
