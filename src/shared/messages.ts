export type Message = { type: 'getDebugInfo' };

// shortcut: code is a plain string until shared/errors.ts defines ErrorCode (Architecture §10.1).
export type AppErrorShape = { code: string; message: string; retryable: boolean };
export type Reply<T> = { ok: true; data: T } | { ok: false; error: AppErrorShape };

export type DebugInfo = { version: string };

type ReplyData = { getDebugInfo: DebugInfo };

/** Sends a message to the service worker and resolves with its typed reply. */
export function request<K extends Message['type']>(
  message: Extract<Message, { type: K }>,
): Promise<Reply<ReplyData[K]>> {
  return chrome.runtime.sendMessage(message);
}
