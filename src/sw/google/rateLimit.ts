import {
  GOOGLE_READS_PER_SECOND,
  GOOGLE_WRITES_PER_SECOND,
  RETRY_AFTER_MAX_MS,
  SECOND_MS,
} from '../../shared/constants.ts';

/** Token buckets for the Docs/Drive quotas (§7.4, NFR-11). In memory only: a killed SW starts with full buckets, which is acceptable for a politeness limit. */

export interface Bucket {
  /** Resolves when a token is free and the bucket is not on hold. */
  acquire(): Promise<void>;
  /** Blocks every acquire until `ms` from now (a `Retry-After`). */
  holdFor(ms: number): void;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createBucket(perSecond: number, capacity = perSecond): Bucket {
  let tokens = capacity;
  let last = Date.now();
  let holdUntil = 0;

  return {
    async acquire() {
      for (;;) {
        const now = Date.now();
        tokens = Math.min(capacity, tokens + ((now - last) / SECOND_MS) * perSecond);
        last = now;
        if (now < holdUntil) await sleep(holdUntil - now);
        else if (tokens >= 1) {
          tokens -= 1;
          return;
        } else await sleep(Math.ceil(((1 - tokens) / perSecond) * SECOND_MS));
      }
    },
    holdFor(ms) {
      // shortcut: a hold is capped at 60 s so a bad header can't stall the SW, the runner's own backoff covers longer waits.
      holdUntil = Math.max(holdUntil, Date.now() + Math.min(ms, RETRY_AFTER_MAX_MS));
    },
  };
}

const buckets = {
  read: createBucket(GOOGLE_READS_PER_SECOND),
  write: createBucket(GOOGLE_WRITES_PER_SECOND),
};

export type RequestKind = keyof typeof buckets;

export const acquire = (kind: RequestKind): Promise<void> => buckets[kind].acquire();

/** A 429 slows reads and writes alike. */
export function holdAll(ms: number): void {
  buckets.read.holdFor(ms);
  buckets.write.holdFor(ms);
}
