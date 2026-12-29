import { errorMessage, type Platform } from '../shared/copy.ts';
import { AppError } from '../shared/errors.ts';
import {
  isMessage,
  type AppErrorShape,
  type Message,
  type MessageType,
  type Reply,
  type ReplyData,
} from '../shared/messages.ts';
import { getDebugInfo, refreshNotConnectedBadge } from './alerts.ts';
import { toastNowSaving } from './commands.ts';
import { connectGoogle, disconnectGoogle } from './google/auth.ts';
import {
  createNotebook,
  deleteNote,
  deleteNotebook,
  moveNote,
  renameNotebook,
  setActive,
  sweep,
  undoDelete,
} from './notebooks.ts';
import { exportDocs, exportNotes } from './offscreenHost.ts';
import { dismissNotice } from './sync/ops.ts';
import { kick, retryNote, retryNow, setDriveSync } from './sync/runner.ts';

type Handlers = {
  readonly [K in MessageType]: (message: Extract<Message, { type: K }>) => Promise<ReplyData[K]>;
};

/** "Now saving to X" in the tab that had focus (M-18); a toast failure never fails the pick. */
function announceActive(notebookId: string): void {
  toastNowSaving(notebookId).catch((error: unknown) => {
    console.error('[sw] now-saving toast failed', error);
  });
}

/** One service call per message type (Architecture §7.3). */
const handlers: Handlers = {
  setActive: async (m) => {
    await setActive(m.notebookId);
    announceActive(m.notebookId);
  },
  createNotebook: async (m) => {
    const created = await createNotebook(m.name, m.makeActive ?? false);
    if (m.makeActive) announceActive(created.notebookId);
    return created;
  },
  renameNotebook: (m) => renameNotebook(m.notebookId, m.name),
  deleteNotebook: (m) => deleteNotebook(m.notebookId),
  moveNote: (m) =>
    moveNote(
      m.noteId,
      m.notebookId === undefined
        ? { newNotebookName: m.newNotebookName ?? '' }
        : { notebookId: m.notebookId },
    ),
  deleteNote: (m) => deleteNote(m.noteId),
  undoDelete: (m) => undoDelete(m.noteId),
  retryNote: (m) => retryNote(m.noteId),
  retryNow: () => retryNow(),
  dismissNotice: (m) => dismissNotice(m.noticeId),
  // Popup open sweeps and also kicks sync (§11).
  sweep: async () => {
    await sweep();
    kick();
  },
  connectGoogle: () => connectGoogle(),
  disconnectGoogle: () => disconnectGoogle(),
  export: (m) => exportNotes(m.notebookId, m.uninstall ?? false),
  exportDocs: (m) => exportDocs(m.notebookId),
  setDriveSync: (m) => setDriveSync(m.on),
  getDebugInfo: () => getDebugInfo(),
  refreshBadge: () => refreshNotConnectedBadge(),
};

/** Only extension pages may message the SW; page scripts carry the web page's URL (§7.2). */
export function isFromExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  return (
    sender.id === chrome.runtime.id && (sender.url ?? '').startsWith(chrome.runtime.getURL(''))
  );
}

async function currentPlatform(): Promise<Platform> {
  try {
    return (await chrome.runtime.getPlatformInfo()).os === 'mac' ? 'mac' : 'other';
  } catch (error) {
    // Only the copy-key text depends on the platform, so non-Mac text is a safe fallback.
    console.error('[sw] getPlatformInfo failed; using non-Mac text', error);
    return 'other';
  }
}

async function errorReply(error: unknown): Promise<Reply<never>> {
  if (!(error instanceof AppError)) console.error('[sw] message handler failed', error);
  const code = error instanceof AppError ? error.code : 'internal';
  const shape: AppErrorShape = {
    code,
    message: errorMessage(code, await currentPlatform()),
    retryable: error instanceof AppError && error.retryable,
  };
  return { ok: false, error: shape };
}

/**
 * Checks the sender and payload, then calls the message's service.
 * Always resolves with a Reply: rejected senders and invalid messages get an `internal` error.
 */
export async function handleMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<Reply<unknown>> {
  try {
    if (!isFromExtensionPage(sender) || !isMessage(message)) throw new AppError('internal');
    const handle = handlers[message.type] as (m: Message) => Promise<unknown>;
    return { ok: true, data: await handle(message) };
  } catch (error) {
    return errorReply(error);
  }
}

/** `runtime.onMessage` listener: answers every message asynchronously. */
export function onRuntimeMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (reply: Reply<unknown>) => void,
): true {
  void handleMessage(message, sender).then(sendResponse);
  return true;
}
