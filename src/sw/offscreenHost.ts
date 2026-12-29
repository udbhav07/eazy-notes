import { getNotebook } from '../shared/db.ts';
import { AppError } from '../shared/errors.ts';
import type { OffscreenReply, OffscreenRequest } from '../shared/messages.ts';
import { local, session, type PendingExport } from '../shared/storage.ts';
import { localIsoDate } from '../shared/time.ts';

const OFFSCREEN_URL = 'offscreen.html';
const OFFSCREEN_JUSTIFICATION =
  'Read and write the clipboard for the copy fallback, and build export zips.';

let creating: Promise<void> | undefined;

async function createOffscreen(): Promise<void> {
  const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (open.length > 0) return;
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.CLIPBOARD, chrome.offscreen.Reason.BLOBS],
      justification: OFFSCREEN_JUSTIFICATION,
    });
  } catch (error) {
    // Another caller (or an earlier SW run) created it first: that is what we wanted.
    if (!String(error).includes('single offscreen document')) throw error;
  }
}

/** Makes sure the single offscreen document exists; concurrent callers share one creation. */
export function ensureOffscreen(): Promise<void> {
  creating ??= createOffscreen().finally(() => {
    creating = undefined;
  });
  return creating;
}

async function deliver(request: OffscreenRequest): Promise<OffscreenReply> {
  await ensureOffscreen();
  const reply = await chrome.runtime.sendMessage<OffscreenRequest, OffscreenReply | undefined>(
    request,
  );
  if (reply === undefined) throw new Error('offscreen closed without a reply');
  return reply;
}

async function sendToOffscreen(request: OffscreenRequest): Promise<string> {
  let reply: OffscreenReply;
  try {
    // The idle timer can close the document between ensureOffscreen() and delivery (rejection or no reply): retry once.
    reply = await deliver(request).catch(() => deliver(request));
  } catch (error) {
    console.error('[sw] offscreen request failed', error);
    throw new AppError('internal');
  }
  if (!reply.ok) throw new AppError(reply.code);
  return reply.text;
}

/** Text on the clipboard ("" for an image or nothing). Throws `clipboard-denied` if the read is refused. */
export const clipboardRead = (): Promise<string> =>
  sendToOffscreen({ target: 'offscreen', type: 'clipboardRead' });

/** Replaces the clipboard with exactly `text`, `""` included. */
export const clipboardWrite = async (text: string): Promise<void> => {
  await sendToOffscreen({ target: 'offscreen', type: 'clipboardWrite', text });
};

/** Characters a file name can't hold (Architecture §6.3 "Export"), plus control characters. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
const UNSAFE_FILE_NAME = /[/\\:*?"<>|\u0000-\u001F\u007F]/g;

/** Notebook name made safe for a file name: no `/\:*?"<>|` or control characters, no leading dots, no trailing spaces. */
export const safeFileName = (name: string): string =>
  name.replace(UNSAFE_FILE_NAME, '').replace(/^\.+/, '').trimEnd();

const revoke = (url: string): Promise<string> =>
  sendToOffscreen({ target: 'offscreen', type: 'revoke', url });

// Every read-modify-write of `pendingExports` goes through this chain, so two never interleave.
let pendingChain: Promise<unknown> = Promise.resolve();
const changePending = <T>(
  change: (pending: Record<string, PendingExport>) => Promise<T>,
): Promise<T> => {
  const result = pendingChain.then(async () => change((await session.pendingExports.get()) ?? {}));
  pendingChain = result.catch(() => undefined);
  return result;
};

const recordPending = (id: number, entry: PendingExport): Promise<void> =>
  changePending((pending) => session.pendingExports.set({ ...pending, [id]: entry }));

const takePending = (id: number): Promise<PendingExport | undefined> =>
  changePending(async ({ [id]: entry, ...rest }) => {
    if (entry !== undefined) await session.pendingExports.set(rest);
    return entry;
  });

async function finishExport(id: number, state: 'complete' | 'interrupted'): Promise<void> {
  const running = await takePending(id);
  if (running === undefined) return;
  try {
    if (state === 'complete' && running.all) await local.lastExportAt.set(Date.now());
  } finally {
    await revoke(running.url);
  }
}

const logFinishFailure = (error: unknown): void => {
  console.error('[sw] finishing the export failed', error);
};

/** Builds the zip for one notebook, or all of them for 'all', and starts its download (M-34). */
export async function exportNotes(notebookId: string): Promise<void> {
  const all = notebookId === 'all';
  const notebook = all ? undefined : await getNotebook(notebookId);
  if (!all && notebook === undefined) throw new AppError('export-failed');
  const name = notebook === undefined ? 'all' : safeFileName(notebook.name) || 'notebook';
  const url = await sendToOffscreen({ target: 'offscreen', type: 'buildExport', notebookId });
  let id: number;
  try {
    id = await chrome.downloads.download({
      url,
      filename: `eazy-notes/eazy-notes-${name}-${localIsoDate(Date.now())}.zip`,
    });
    // Kept in session storage: the service worker can stop while Chrome asks where to save.
    await recordPending(id, { url, all });
  } catch (error) {
    console.error('[sw] starting the export download failed', error);
    await revoke(url).catch((failure: unknown) => {
      console.error('[sw] revoking the export URL failed', failure);
    });
    throw new AppError('export-failed');
  }
  // The download may have ended before it was recorded; the export itself has succeeded either way.
  try {
    const [item] = await chrome.downloads.search({ id });
    if (item?.state === 'complete' || item?.state === 'interrupted') {
      await finishExport(id, item.state);
    }
  } catch (error) {
    logFinishFailure(error);
  }
}

/** Revokes the export's blob URL once its download completes or is interrupted. */
export function onDownloadChanged(delta: chrome.downloads.DownloadDelta): void {
  const state = delta.state?.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  finishExport(delta.id, state).catch(logFinishFailure);
}
