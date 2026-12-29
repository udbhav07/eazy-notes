import { getNotebook, listNotebooks } from '../shared/db.ts';
import { AppError } from '../shared/errors.ts';
import type { OffscreenReply, OffscreenRequest } from '../shared/messages.ts';
import { local, session, type PendingExport } from '../shared/storage.ts';
import { safeFileName, uniqueFileNames } from '../shared/names.ts';
import { GoogleError, NetworkError } from './google/client.ts';
import { exportDocx } from './google/drive.ts';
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
  await revoke(running.url);
  // Settings → Remove: "Download all notes, then remove". Chrome still asks the user to confirm.
  if (state === 'complete' && running.uninstall) {
    await chrome.management.uninstallSelf({ showConfirmDialog: true });
  }
}

const logFinishFailure = (error: unknown): void => {
  console.error('[sw] finishing the export failed', error);
};

/** Downloads a blob URL from the offscreen document and keeps it until the download ends. */
async function startDownload(url: string, filename: string, entry: PendingExport): Promise<void> {
  let id: number;
  try {
    id = await chrome.downloads.download({ url, filename });
    // Kept in session storage: the service worker can stop while Chrome asks where to save.
    await recordPending(id, entry);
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

/**
 * Builds the zip for one notebook, or all of them for 'all', and starts its download (M-34).
 * `uninstall` removes the extension once an all-notebooks download completes.
 */
export async function exportNotes(notebookId: string, uninstall = false): Promise<void> {
  const all = notebookId === 'all';
  const notebook = all ? undefined : await getNotebook(notebookId);
  if (!all && notebook === undefined) throw new AppError('export-failed');
  const name = notebook === undefined ? 'all' : safeFileName(notebook.name) || 'notebook';
  const url = await sendToOffscreen({ target: 'offscreen', type: 'buildExport', notebookId });
  await startDownload(url, `eazy-notes/eazy-notes-${name}-${localIsoDate(Date.now())}.zip`, {
    url,
    all,
    ...(uninstall && all ? { uninstall: true as const } : {}),
  });
}

/** Bytes as base64, in chunks so a large Doc doesn't overflow the argument list. */
function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function docxOf(docId: string): Promise<ArrayBuffer> {
  try {
    return await exportDocx(docId);
  } catch (error) {
    if (error instanceof GoogleError && error.reason === 'exportSizeLimitExceeded') {
      throw new AppError('docs-too-big');
    }
    if (error instanceof NetworkError) throw new AppError('offline', true);
    console.error('[sw] Docs export failed', error);
    throw new AppError('export-failed');
  }
}

/**
 * Downloads the Google Docs copy (.docx) of one notebook, or a zip of every notebook's Doc for
 * 'all'. Google converts the Doc, so it includes edits made in Docs. Needs Google connected and
 * Drive sync on; notebooks without a Doc yet are left out.
 */
export async function exportDocs(notebookId: string): Promise<void> {
  const [google, driveSync] = await Promise.all([local.google.get(), local.driveSync.get()]);
  if (google?.status !== 'connected' || driveSync === false) {
    throw new AppError('docs-unavailable');
  }
  const all = notebookId === 'all';
  const notebooks = all
    ? await listNotebooks()
    : [await getNotebook(notebookId)].filter((notebook) => notebook !== undefined);
  const withDocs = notebooks.filter((notebook) => notebook.docId !== undefined);
  if (withDocs.length === 0) throw new AppError('docs-unavailable');
  const names = uniqueFileNames(withDocs.map((notebook) => notebook.name));
  const files: { name: string; base64: string }[] = [];
  for (const [i, notebook] of withDocs.entries()) {
    files.push({ name: `${names[i]}.docx`, base64: toBase64(await docxOf(notebook.docId ?? '')) });
  }
  const url = await sendToOffscreen({ target: 'offscreen', type: 'buildDocsExport', files });
  const date = localIsoDate(Date.now());
  const filename = all
    ? `eazy-notes/eazy-notes-all-google-docs-${date}.zip`
    : `eazy-notes/${names[0] ?? 'notebook'}-${date}.docx`;
  await startDownload(url, filename, { url, all: false });
}

/** Revokes the export's blob URL once its download completes or is interrupted. */
export function onDownloadChanged(delta: chrome.downloads.DownloadDelta): void {
  const state = delta.state?.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  finishExport(delta.id, state).catch(logFinishFailure);
}
