import {
  ALARM_MIN_DELAY_MS,
  DRIVE_FULL_RECHECK_MS,
  REVISION_CONFLICT_MAX_REBUILDS,
  RETRY_AFTER_DEFAULT_MS,
  RETRY_AFTER_MAX_MS,
  SECOND_MS,
  SYNC_BACKOFF_MS,
  SYNC_MAX_AGE_MS,
  SYNC_MAX_ATTEMPTS,
  SYNC_MAX_KILLS,
} from '../../shared/constants.ts';
import { AppError, type ErrorCode } from '../../shared/errors.ts';
import type { SyncReason } from '../../shared/types.ts';

/** What the runner was doing when the call failed; only some failures depend on it. */
export type SyncStep = 'docInsert' | 'imageShare' | 'other';

export type ClassifyInput = {
  error: unknown;
  op: { attempts: number; kills: number; firstTriedAt?: number };
  now: number;
  step: SyncStep;
  /** Revision-conflict rebuilds already done within this attempt. */
  rebuilds?: number;
};

export type Verdict =
  /** Op waits until `nextAt`. `counted`: attempts++ and set `firstTriedAt` if unset. */
  | { kind: 'transient'; nextAt: number; counted: boolean }
  | { kind: 'permanent'; reason: SyncReason }
  | { kind: 'pause'; reason: ErrorCode; nextAt?: number }
  | { kind: 'recreate' }
  | { kind: 'revisionConflict' };

const RATE_LIMIT_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'sharingRateLimitExceeded',
]);
const RECREATE_REASONS = new Set(['appNotAuthorizedToFile', 'insufficientFilePermissions']);
const RECONNECT_CODES = new Set<ErrorCode>([
  'google-reconnect',
  'google-wrong-account',
  'google-not-connected',
]);
const INSUFFICIENT_SCOPES = 'insufficient authentication scopes';
const REVISION_MISMATCH = 'does not match the latest revision';

/** Structural twins of `GoogleError` / `NetworkError` in google/client.ts (`retryAfter` in seconds). Not imported because of the pure-module lint rule; the tests use the real classes, so drift fails them. */
type GoogleError = {
  status: number;
  reason: string | undefined;
  apiStatus: string | undefined;
  message: string;
  retryAfter: number | undefined;
};
type NetworkError = { kind: 'offline' | 'timeout' | 'connection' };

// Pure modules can't import the classes (lint), so match on the `name` the adapter sets.
const isGoogleError = (e: unknown): e is GoogleError => (e as Error | null)?.name === 'GoogleError';
const isNetworkError = (e: unknown): e is NetworkError =>
  (e as Error | null)?.name === 'NetworkError';

const backoffMs = (counted: number): number =>
  SYNC_BACKOFF_MS[Math.min(Math.max(counted, 1), SYNC_BACKOFF_MS.length) - 1] as number;

const rateLimitMs = (counted: number, retryAfter: number | undefined): number =>
  retryAfter === undefined
    ? Math.min(RETRY_AFTER_DEFAULT_MS * 2 ** (counted - 1), RETRY_AFTER_MAX_MS)
    : retryAfter * SECOND_MS;

/** Pure: decides what the runner does with a failed sync call (Architecture §10.2, §10.3). */
export function classify(input: ClassifyInput): Verdict {
  const { error, now, step } = input;
  if (error instanceof AppError && RECONNECT_CODES.has(error.code)) {
    return { kind: 'pause', reason: error.code };
  }
  if (isNetworkError(error)) {
    return error.kind === 'timeout' ? countedTransient(input, backoffMs) : uncounted(input);
  }
  if (error instanceof AppError && error.code === 'google-bad-image') {
    return { kind: 'permanent', reason: 'google-bad-image' };
  }
  if (!isGoogleError(error)) return countedTransient(input, backoffMs);

  const { status, reason, retryAfter, message } = error;
  if (reason === 'storageQuotaExceeded') {
    return { kind: 'pause', reason: 'google-drive-full', nextAt: now + DRIVE_FULL_RECHECK_MS };
  }
  if (
    status === 401 ||
    reason === 'insufficientPermissions' ||
    (status === 403 && message.includes(INSUFFICIENT_SCOPES))
  ) {
    return { kind: 'pause', reason: 'google-reconnect' };
  }
  // Docs errors carry no `reason`: a bare PERMISSION_DENIED means the Doc is denied or gone.
  const deniedDoc =
    status === 403 && reason === undefined && error.apiStatus === 'PERMISSION_DENIED';
  if (status === 404 || deniedDoc || (reason !== undefined && RECREATE_REASONS.has(reason))) {
    return { kind: 'recreate' };
  }
  if (status === 429 || (reason !== undefined && RATE_LIMIT_REASONS.has(reason))) {
    return countedTransient(input, (n) => rateLimitMs(n, retryAfter));
  }
  if (status === 400 && message.includes(REVISION_MISMATCH)) {
    return (input.rebuilds ?? 0) < REVISION_CONFLICT_MAX_REBUILDS
      ? { kind: 'revisionConflict' }
      : countedTransient(input, backoffMs);
  }
  // Covers both "request too large" and "Doc over size limit" (R-23).
  if (status === 400 && step === 'docInsert' && error.apiStatus === 'FAILED_PRECONDITION') {
    return { kind: 'permanent', reason: 'google-doc-too-big' };
  }
  if (status === 400 && step === 'docInsert' && /image/i.test(message)) {
    return { kind: 'permanent', reason: 'google-bad-image' };
  }
  if (status === 403 && step === 'imageShare') {
    return { kind: 'permanent', reason: 'google-sharing-blocked' };
  }
  return countedTransient(input, backoffMs);
}

const RETRY_LIMIT: Verdict = { kind: 'permanent', reason: 'google-retry-limit' };

function countedTransient(input: ClassifyInput, delayMs: (counted: number) => number): Verdict {
  const { op, now } = input;
  const counted = op.attempts + 1;
  const tooOld = now - (op.firstTriedAt ?? now) >= SYNC_MAX_AGE_MS;
  if (counted >= SYNC_MAX_ATTEMPTS || tooOld || op.kills >= SYNC_MAX_KILLS) return RETRY_LIMIT;
  return { kind: 'transient', nextAt: now + delayMs(counted), counted: true };
}

/** Offline and pre-response failures never count, except through the kill limit. */
function uncounted({ op, now }: ClassifyInput): Verdict {
  if (op.kills >= SYNC_MAX_KILLS) return RETRY_LIMIT;
  return { kind: 'transient', nextAt: now + ALARM_MIN_DELAY_MS, counted: false };
}
