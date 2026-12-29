import { GOOGLE_REQUEST_TIMEOUT_MS, SECOND_MS } from '../../shared/constants.ts';
import { acquire, holdAll, type RequestKind } from './rateLimit.ts';

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
export const DOCS_API = 'https://docs.googleapis.com/v1';

/** An error reply from Google. `reason` is `error.errors[0].reason`; `apiStatus` is the top-level `error.status` (e.g. 'FAILED_PRECONDITION'). */
export class GoogleError extends Error {
  readonly status: number;
  readonly reason: string | undefined;
  readonly apiStatus: string | undefined;
  /** Seconds, from the `Retry-After` header. */
  readonly retryAfter: number | undefined;

  constructor(
    status: number,
    reason: string | undefined,
    message: string,
    retryAfter?: number,
    apiStatus?: string,
  ) {
    super(message);
    this.apiStatus = apiStatus;
    this.name = 'GoogleError';
    this.status = status;
    this.reason = reason;
    this.retryAfter = retryAfter;
  }
}

/** No usable reply: `offline` and `connection` don't count as attempts, `timeout` does (§10.3). */
export class NetworkError extends Error {
  readonly kind: 'offline' | 'timeout' | 'connection';

  constructor(kind: NetworkError['kind'], message = kind) {
    super(message);
    this.name = 'NetworkError';
    this.kind = kind;
  }
}

export interface RequestOptions {
  /** Defaults to `read` for GET, `write` otherwise. */
  kind?: RequestKind;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  /** Resolve with the reply's bytes instead of parsing JSON (file exports). */
  binary?: boolean;
}

const isOffline = (): boolean => globalThis.navigator?.onLine === false;

function toNetworkError(error: unknown): NetworkError {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return new NetworkError('timeout');
  return new NetworkError(isOffline() ? 'offline' : 'connection');
}

/** Chrome refreshes the token itself; we ask for it on every call and never keep it. */
async function getToken(): Promise<string> {
  let token: string | undefined;
  let message = 'No Google token';
  try {
    token = (await chrome.identity.getAuthToken({ interactive: false })).token;
  } catch (error) {
    if (isOffline()) throw new NetworkError('offline');
    message = error instanceof Error ? error.message : message;
  }
  if (!token) throw new GoogleError(401, 'authRequired', message);
  return token;
}

/** `Retry-After` is delta-seconds or an HTTP date. */
function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / SECOND_MS));
}

async function toGoogleError(res: Response): Promise<GoogleError> {
  let error: { message?: string; status?: string; errors?: { reason?: string }[] } | undefined;
  try {
    error = ((await res.json()) as { error?: typeof error }).error;
  } catch {
    // A non-JSON error body still has a status code to classify.
  }
  return new GoogleError(
    res.status,
    error?.errors?.[0]?.reason,
    error?.message ?? res.statusText,
    parseRetryAfter(res.headers.get('retry-after')),
    error?.status,
  );
}

/** One Google call: rate limit, fresh token, 25 s timeout, 401 → drop the cached token and retry once. Throws `GoogleError` or `NetworkError`. */
export async function googleRequest<T = unknown>(
  method: string,
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  const kind = options.kind ?? (method === 'GET' ? 'read' : 'write');
  for (let attempt = 0; ; attempt++) {
    await acquire(kind);
    const token = await getToken();
    const headers: Record<string, string> = {
      ...options.headers,
      Authorization: `Bearer ${token}`,
    };
    if (options.json !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: options.json === undefined ? options.body : JSON.stringify(options.json),
        signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      // Only a fetch that never got a reply is a network failure; anything after a reply counts (§10.3).
      throw toNetworkError(error);
    }
    if (res.status === 401 && attempt === 0) {
      await chrome.identity.removeCachedAuthToken({ token });
      continue;
    }
    if (!res.ok) {
      const error = await toGoogleError(res);
      if (error.retryAfter !== undefined) holdAll(error.retryAfter * SECOND_MS);
      throw error;
    }
    if (options.binary) {
      try {
        return (await res.arrayBuffer()) as T;
      } catch (error) {
        const timedOut =
          error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
        throw timedOut
          ? new NetworkError('timeout')
          : new GoogleError(res.status, undefined, 'Reply body unreadable');
      }
    }
    let text = '';
    if (res.status !== 204) {
      try {
        text = await res.text();
      } catch (error) {
        const timedOut =
          error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
        throw timedOut
          ? new NetworkError('timeout')
          : new GoogleError(res.status, undefined, 'Reply body unreadable');
      }
    }
    try {
      return (text ? JSON.parse(text) : undefined) as T;
    } catch {
      throw new GoogleError(res.status, undefined, 'Malformed reply');
    }
  }
}
