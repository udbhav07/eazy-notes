import { describe, expect, it } from 'vitest';
import { classify, type ClassifyInput, type Verdict } from '../../../../src/sw/sync/classify.ts';
import { GoogleError, NetworkError } from '../../../../src/sw/google/client.ts';
import { AppError } from '../../../../src/shared/errors.ts';
import {
  DRIVE_FULL_RECHECK_MS,
  HOUR_MS,
  MINUTE_MS,
  SECOND_MS,
} from '../../../../src/shared/constants.ts';

const NOW = 1_000_000_000;
const google = (
  status: number,
  extra: { reason?: string; apiStatus?: string; message?: string; retryAfter?: number } = {},
) => new GoogleError(status, extra.reason, extra.message ?? 'x', extra.retryAfter, extra.apiStatus);
const network = (kind: 'offline' | 'timeout' | 'connection') => new NetworkError(kind);
const run = (error: unknown, over: Partial<ClassifyInput> = {}): Verdict =>
  classify({
    error,
    op: { attempts: 0, kills: 0 },
    now: NOW,
    step: 'other',
    ...over,
  });
const at = (nextAt: number, counted = true): Verdict => ({ kind: 'transient', nextAt, counted });
const permanent = (reason: string): Verdict => ({ kind: 'permanent', reason }) as Verdict;
const retryLimit = permanent('google-retry-limit');

describe('classify: §10.2 categories', () => {
  const rows: [string, ClassifyInput['error'], Partial<ClassifyInput>, Verdict][] = [
    ['auth: 401', google(401), {}, { kind: 'pause', reason: 'google-reconnect' }],
    [
      'auth: insufficientPermissions',
      google(403, { reason: 'insufficientPermissions' }),
      {},
      { kind: 'pause', reason: 'google-reconnect' },
    ],
    [
      'auth: 403 PERMISSION_DENIED with insufficient scopes (not recreate)',
      google(403, {
        apiStatus: 'PERMISSION_DENIED',
        message: 'Request had insufficient authentication scopes.',
      }),
      {},
      { kind: 'pause', reason: 'google-reconnect' },
    ],
    [
      'auth: wrong account',
      new AppError('google-wrong-account'),
      {},
      { kind: 'pause', reason: 'google-wrong-account' },
    ],
    [
      'auth: reconnect needed',
      new AppError('google-reconnect'),
      {},
      { kind: 'pause', reason: 'google-reconnect' },
    ],
    [
      'auth: not connected',
      new AppError('google-not-connected'),
      {},
      { kind: 'pause', reason: 'google-not-connected' },
    ],
    [
      'corrupt or missing image: permanent at once',
      new AppError('google-bad-image'),
      {},
      permanent('google-bad-image'),
    ],
    ['not found: 404', google(404), {}, { kind: 'recreate' }],
    [
      'not found: 403 PERMISSION_DENIED without a reason (Docs)',
      google(403, { apiStatus: 'PERMISSION_DENIED' }),
      {},
      { kind: 'recreate' },
    ],
    [
      'not found: appNotAuthorizedToFile',
      google(403, { reason: 'appNotAuthorizedToFile' }),
      {},
      { kind: 'recreate' },
    ],
    [
      'not found: insufficientFilePermissions',
      google(403, { reason: 'insufficientFilePermissions' }),
      {},
      { kind: 'recreate' },
    ],
    [
      'conflict: stale revision',
      google(400, { message: 'Revision 1 does not match the latest revision 2.' }),
      {},
      { kind: 'revisionConflict' },
    ],
    [
      'conflict: stale revision after 3 rebuilds',
      google(400, { message: 'Revision 1 does not match the latest revision 2.' }),
      { rebuilds: 3 },
      at(NOW + 30 * SECOND_MS),
    ],
    ['network: offline', network('offline'), {}, at(NOW + 30 * SECOND_MS, false)],
    ['network: connection', network('connection'), {}, at(NOW + 30 * SECOND_MS, false)],
    ['network: timeout counts', network('timeout'), {}, at(NOW + 30 * SECOND_MS)],
    ['server: 500', google(500), {}, at(NOW + 30 * SECOND_MS)],
    ['server: 503', google(503), {}, at(NOW + 30 * SECOND_MS)],
    ['server: 429', google(429), {}, at(NOW + 5 * SECOND_MS)],
    [
      'server: rateLimitExceeded sent as 403',
      google(403, { reason: 'rateLimitExceeded' }),
      {},
      at(NOW + 5 * SECOND_MS),
    ],
    [
      'server: userRateLimitExceeded sent as 403',
      google(403, { reason: 'userRateLimitExceeded' }),
      {},
      at(NOW + 5 * SECOND_MS),
    ],
    [
      'drive full',
      google(403, { reason: 'storageQuotaExceeded' }),
      {},
      { kind: 'pause', reason: 'google-drive-full', nextAt: NOW + DRIVE_FULL_RECHECK_MS },
    ],
    [
      'permanent: request too large / Doc over size limit (R-23)',
      google(400, { apiStatus: 'FAILED_PRECONDITION', message: 'Precondition check failed.' }),
      { step: 'docInsert' },
      permanent('google-doc-too-big'),
    ],
    [
      'permanent: FAILED_PRECONDITION outside an insert is not too large',
      google(400, { apiStatus: 'FAILED_PRECONDITION', message: 'Precondition check failed.' }),
      {},
      at(NOW + 30 * SECOND_MS),
    ],
    [
      'permanent: bad image',
      google(400, { message: 'There was a problem retrieving the image.' }),
      { step: 'docInsert' },
      permanent('google-bad-image'),
    ],
    [
      'permanent: 400 mentioning image outside an insert stays transient',
      google(400, { message: 'There was a problem retrieving the image.' }),
      {},
      at(NOW + 30 * SECOND_MS),
    ],
    [
      'sharingRateLimitExceeded is a rate limit, not sharing blocked',
      google(403, { reason: 'sharingRateLimitExceeded' }),
      { step: 'imageShare' },
      at(NOW + 5 * SECOND_MS),
    ],
    [
      'permanent: org blocks sharing',
      google(403, { reason: 'forbidden' }),
      { step: 'imageShare' },
      permanent('google-sharing-blocked'),
    ],
    [
      '403 outside sharing is transient',
      google(403, { reason: 'forbidden' }),
      {},
      at(NOW + 30 * SECOND_MS),
    ],
    ['unknown error counts', new Error('boom'), {}, at(NOW + 30 * SECOND_MS)],
  ];
  it.each(rows)('%s', (_name, error, over, expected) => {
    expect(run(error, over)).toEqual(expected);
  });
});

describe('classify: §10.3 retry rules', () => {
  it.each([
    [0, 30 * SECOND_MS],
    [1, 2 * MINUTE_MS],
    [2, 10 * MINUTE_MS],
    [3, 30 * MINUTE_MS],
    [4, 30 * MINUTE_MS],
    [6, 30 * MINUTE_MS],
  ])('backoff after %i prior attempts', (attempts, delay) => {
    expect(run(google(500), { op: { attempts, kills: 0 } })).toEqual(at(NOW + delay));
  });

  it.each([
    [0, 5 * SECOND_MS],
    [1, 10 * SECOND_MS],
    [2, 20 * SECOND_MS],
    [3, 40 * SECOND_MS],
    [4, 60 * SECOND_MS],
    [6, 60 * SECOND_MS],
  ])('429 without Retry-After, %i prior attempts', (attempts, delay) => {
    expect(run(google(429), { op: { attempts, kills: 0 } })).toEqual(at(NOW + delay));
  });

  it('429 honours Retry-After', () => {
    expect(run(google(429, { retryAfter: 17 }))).toEqual(at(NOW + 17 * SECOND_MS));
  });

  it('gives up on the 8th counted attempt, not the 7th', () => {
    expect(run(google(500), { op: { attempts: 6, kills: 0 } }).kind).toBe('transient');
    expect(run(google(500), { op: { attempts: 7, kills: 0 } })).toEqual(retryLimit);
  });

  it('gives up after 24 h, not before', () => {
    const op = (age: number) => ({ attempts: 1, kills: 0, firstTriedAt: NOW - age });
    expect(run(google(500), { op: op(24 * HOUR_MS - 1) }).kind).toBe('transient');
    expect(run(google(500), { op: op(24 * HOUR_MS) })).toEqual(retryLimit);
  });

  it('gives up after 5 kills, not 4', () => {
    expect(run(google(500), { op: { attempts: 0, kills: 4 } }).kind).toBe('transient');
    expect(run(google(500), { op: { attempts: 0, kills: 5 } })).toEqual(retryLimit);
  });

  it('kill limit also ends an offline op', () => {
    expect(run(network('offline'), { op: { attempts: 0, kills: 5 } })).toEqual(retryLimit);
  });

  it('offline never hits the attempt or age limit', () => {
    const op = { attempts: 7, kills: 0, firstTriedAt: NOW - 48 * HOUR_MS };
    expect(run(network('offline'), { op })).toEqual(at(NOW + 30 * SECOND_MS, false));
  });

  it('a timeout hits the attempt limit', () => {
    expect(run(network('timeout'), { op: { attempts: 7, kills: 0 } })).toEqual(retryLimit);
  });
});
