import { AppError } from '../shared/errors.ts';
import type { OffscreenReply, OffscreenRequest } from '../shared/messages.ts';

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

// Stubs with final signatures; T-8.1 implements them.
const notBuilt = (): Promise<never> => Promise.reject(new AppError('internal'));

/** Builds the zip for one notebook, or all of them for 'all', and starts its download (M-34). */
export const exportNotes: (notebookId: string) => Promise<void> = notBuilt;

/** Revokes the export's blob URL once its download completes or is interrupted. */
export const onDownloadChanged: (delta: chrome.downloads.DownloadDelta) => void = () => {};
