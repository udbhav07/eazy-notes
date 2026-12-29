import { OFFSCREEN_IDLE_MS } from '../shared/constants.ts';
import type { OffscreenReply, OffscreenRequest } from '../shared/messages.ts';
import { AppError } from '../shared/errors.ts';
import { readClipboard, writeClipboard } from './clipboard.ts';
import { buildDocsUrl, buildExportUrl } from './export.ts';

type ExportRequest = Extract<OffscreenRequest, { type: 'buildExport' | 'buildDocsExport' }>;
type SyncRequest = Exclude<OffscreenRequest, ExportRequest>;

export const isOffscreenRequest = (message: unknown): message is SyncRequest => {
  if (typeof message !== 'object' || message === null) return false;
  const { target, type, text, url } = message as Record<string, unknown>;
  if (target !== 'offscreen') return false;
  return (
    type === 'clipboardRead' ||
    (type === 'clipboardWrite' && typeof text === 'string') ||
    (type === 'revoke' && typeof url === 'string')
  );
};

const isDocsFile = (file: unknown): boolean => {
  if (typeof file !== 'object' || file === null) return false;
  const { name, base64 } = file as Record<string, unknown>;
  return typeof name === 'string' && typeof base64 === 'string';
};

export const isExportRequest = (message: unknown): message is ExportRequest => {
  if (typeof message !== 'object' || message === null) return false;
  const { target, type, notebookId, files } = message as Record<string, unknown>;
  if (target !== 'offscreen') return false;
  if (type === 'buildExport') return typeof notebookId === 'string';
  return (
    type === 'buildDocsExport' &&
    Array.isArray(files) &&
    files.length > 0 &&
    files.every(isDocsFile)
  );
};

/** Zips being built plus blob URLs not yet revoked: the document must stay open while any exist. */
let buildingCount = 0;
const liveUrls = new Set<string>();
export const exportInFlight = (): boolean => buildingCount > 0 || liveUrls.size > 0;

/** True for messages addressed to the offscreen document, so other listeners can ignore the rest. */
export const isForOffscreen = (message: unknown): boolean =>
  typeof message === 'object' &&
  message !== null &&
  (message as { target?: unknown }).target === 'offscreen';

// Offscreen documents have no runtime.getManifest; must match manifest background.service_worker.
const SW_SCRIPT = 'sw.js';

/**
 * Answers one offscreen request. Only the service worker may ask; anyone else, or a malformed
 * request, gets an `internal` error. The clipboard is touched only after both checks pass.
 */
export function handleOffscreenRequest(
  message: unknown,
  senderUrl: string | undefined,
  doc: Document,
): OffscreenReply {
  if (senderUrl !== chrome.runtime.getURL(SW_SCRIPT) || !isOffscreenRequest(message)) {
    return { ok: false, code: 'internal' };
  }
  try {
    if (message.type === 'revoke') {
      URL.revokeObjectURL(message.url);
      liveUrls.delete(message.url);
      return { ok: true, text: '' };
    }
    if (message.type === 'clipboardRead') return { ok: true, text: readClipboard(doc) };
    writeClipboard(doc, message.text);
    return { ok: true, text: '' };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, code: error.code };
    console.error('[offscreen] clipboard request failed', error);
    return { ok: false, code: 'internal' };
  }
}

/** Builds an export (notes zip, or Google Docs files) for the service worker and answers with its blob URL. */
export async function handleExportRequest(
  message: ExportRequest,
  senderUrl: string | undefined,
): Promise<OffscreenReply> {
  if (senderUrl !== chrome.runtime.getURL(SW_SCRIPT)) return { ok: false, code: 'internal' };
  buildingCount++;
  try {
    const url =
      message.type === 'buildExport'
        ? await buildExportUrl(message.notebookId)
        : buildDocsUrl(message.files);
    liveUrls.add(url);
    return { ok: true, text: url };
  } catch (error) {
    return { ok: false, code: error instanceof AppError ? error.code : 'internal' };
  } finally {
    buildingCount--;
  }
}

/** Calls `close` once `touch()` hasn't been called for `idleMs`. Starts counting immediately. */
export function createIdleCloser(close: () => void, idleMs: number): { touch: () => void } {
  let timer: ReturnType<typeof setTimeout>;
  const touch = (): void => {
    clearTimeout(timer);
    timer = setTimeout(close, idleMs);
  };
  touch();
  return { touch };
}

/** runtime.onMessage listener: ignores other targets, rejects other extensions, counts as activity. */
export function createMessageListener(touch: () => void, doc: Document) {
  return (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (reply: OffscreenReply) => void,
  ): boolean => {
    if (!isForOffscreen(message)) return false;
    touch();
    const senderUrl = sender.id === chrome.runtime.id ? sender.url : undefined;
    if (isExportRequest(message)) {
      void handleExportRequest(message, senderUrl).then(sendResponse);
      return true;
    }
    sendResponse(handleOffscreenRequest(message, senderUrl, doc));
    return false;
  };
}

const idle: { touch: () => void } = createIdleCloser(
  () => (exportInFlight() ? idle.touch() : window.close()),
  OFFSCREEN_IDLE_MS,
);
chrome.runtime.onMessage.addListener(createMessageListener(idle.touch, document));
