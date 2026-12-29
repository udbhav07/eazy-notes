import type { ErrorCode } from './errors.ts';
import type { ErrorLogEntry, GoogleState } from './storage.ts';
import type { QueueOpStatus } from './types.ts';

/** Requests from extension pages to the service worker (Architecture §7.2). */
export type Message =
  | { type: 'setActive'; notebookId: string }
  | { type: 'createNotebook'; name: string; makeActive?: boolean }
  | { type: 'renameNotebook'; notebookId: string; name: string }
  | { type: 'deleteNotebook'; notebookId: string }
  | { type: 'moveNote'; noteId: string; notebookId?: string; newNotebookName?: string }
  | { type: 'deleteNote'; noteId: string }
  | { type: 'undoDelete'; noteId: string }
  | { type: 'retryNote'; noteId: string }
  | { type: 'retryNow' }
  | { type: 'dismissNotice'; noticeId: string }
  | { type: 'sweep' }
  | { type: 'connectGoogle' }
  | { type: 'disconnectGoogle' }
  | { type: 'export'; notebookId: string; uninstall?: boolean } // a notebook ID, or 'all'
  | { type: 'exportDocs'; notebookId: string } // a notebook ID, or 'all'
  | { type: 'setDriveSync'; on: boolean }
  | { type: 'getDebugInfo' }
  | { type: 'refreshBadge' };

export type MessageType = Message['type'];

export type AppErrorShape = { code: ErrorCode; message: string; retryable: boolean };
export type Reply<T> = { ok: true; data: T } | { ok: false; error: AppErrorShape };

/** Requests the service worker sends to the offscreen document (§7.3). */
export type OffscreenRequest =
  | { target: 'offscreen'; type: 'clipboardRead' }
  | { target: 'offscreen'; type: 'clipboardWrite'; text: string }
  | { target: 'offscreen'; type: 'buildExport'; notebookId: string } // reply text = blob URL
  | { target: 'offscreen'; type: 'revoke'; url: string }
  // Google Docs exports, base64: one file gives a .docx blob URL, several give a zip of them.
  | { target: 'offscreen'; type: 'buildDocsExport'; files: { name: string; base64: string }[] };

export type OffscreenReply = { ok: true; text: string } | { ok: false; code: ErrorCode };

/** Pasted into GitHub issues, so it carries no content, titles, URLs or tokens (§14). */
export type DebugInfo = {
  version: string;
  chromeVersion: string;
  os: string;
  googleStatus: GoogleState['status'];
  pausedReason?: 'driveFull';
  queue: Record<QueueOpStatus, number>;
  errorLog: ErrorLogEntry[];
  schemaVersion: number;
};

/** What each message's successful reply carries. */
export type ReplyData = {
  setActive: void;
  createNotebook: { notebookId: string };
  renameNotebook: void;
  deleteNotebook: void;
  moveNote: void;
  deleteNote: void;
  undoDelete: void;
  retryNote: void;
  retryNow: void;
  dismissNotice: void;
  sweep: void;
  connectGoogle: void;
  disconnectGoogle: void;
  export: void;
  exportDocs: void;
  setDriveSync: void;
  getDebugInfo: DebugInfo;
  refreshBadge: void;
};

/** Sends a message to the service worker and resolves with its typed reply. */
export function request<K extends MessageType>(
  message: Extract<Message, { type: K }>,
): Promise<Reply<ReplyData[K]>> {
  return chrome.runtime.sendMessage(message);
}

type Fields = Record<string, unknown>;

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isOptional = (value: unknown, check: (v: unknown) => boolean): boolean =>
  value === undefined || check(value);
const isBoolean = (value: unknown): boolean => typeof value === 'boolean';
const isString = (value: unknown): boolean => typeof value === 'string';
const noPayload = (): boolean => true;

/** Hand-written payload guards, one per message type. Names are checked by the service. */
const payloadGuards: { readonly [K in MessageType]: (m: Fields) => boolean } = {
  setActive: (m) => isId(m.notebookId),
  createNotebook: (m) => isString(m.name) && isOptional(m.makeActive, isBoolean),
  renameNotebook: (m) => isId(m.notebookId) && isString(m.name),
  deleteNotebook: (m) => isId(m.notebookId),
  // Exactly one target: an existing notebook, or a name to create (§6.2).
  moveNote: (m) =>
    isId(m.noteId) &&
    (m.notebookId === undefined) !== (m.newNotebookName === undefined) &&
    isOptional(m.notebookId, isId) &&
    isOptional(m.newNotebookName, isString),
  deleteNote: (m) => isId(m.noteId),
  undoDelete: (m) => isId(m.noteId),
  retryNote: (m) => isId(m.noteId),
  retryNow: noPayload,
  dismissNotice: (m) => isId(m.noticeId),
  sweep: noPayload,
  connectGoogle: noPayload,
  disconnectGoogle: noPayload,
  export: (m) => isId(m.notebookId) && isOptional(m.uninstall, isBoolean),
  exportDocs: (m) => isId(m.notebookId),
  setDriveSync: (m) => isBoolean(m.on),
  getDebugInfo: noPayload,
  refreshBadge: noPayload,
};

const isMessageType = (value: unknown): value is MessageType =>
  typeof value === 'string' && Object.hasOwn(payloadGuards, value);

/** True when `value` is a known message type whose payload passes its guard. */
export function isMessage(value: unknown): value is Message {
  if (typeof value !== 'object' || value === null) return false;
  const fields = value as Fields;
  return isMessageType(fields.type) && payloadGuards[fields.type](fields);
}
