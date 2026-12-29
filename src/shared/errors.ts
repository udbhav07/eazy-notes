/** Every error a service can report (Architecture §10.1). User-facing text lives in copy.ts. */
export type ErrorCode =
  // capture / save
  | 'nothing-selected'
  | 'restricted-page'
  | 'capture-failed'
  | 'capture-rate-limited'
  | 'clipboard-denied'
  | 'clipboard-stale'
  | 'setup-needed'
  // validation / conflict
  | 'name-empty'
  | 'name-too-long'
  | 'name-spaces'
  | 'name-taken'
  | 'inbox-protected'
  | 'same-notebook'
  // not found
  | 'note-not-found'
  | 'notebook-not-found'
  | 'undo-expired'
  // Google
  | 'google-not-connected'
  | 'google-no-chrome-account'
  | 'google-sign-in-disabled'
  | 'google-not-granted'
  | 'google-reconnect'
  | 'google-wrong-account'
  | 'google-drive-full'
  | 'google-doc-too-big'
  | 'google-bad-image'
  | 'google-sharing-blocked'
  | 'google-retry-limit'
  | 'offline'
  // export / internal
  | 'export-failed'
  | 'docs-unavailable'
  | 'docs-too-big'
  | 'internal';

/** Thrown by services; the Entry layer turns it into a Reply error. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, retryable = false) {
    super(code);
    this.name = 'AppError';
    this.code = code;
    this.retryable = retryable;
  }
}
