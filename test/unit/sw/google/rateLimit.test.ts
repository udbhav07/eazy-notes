import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBucket } from '../../../../src/sw/google/rateLimit.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Counts how many acquires have resolved. */
function track(promises: Promise<void>[]): { done: number } {
  const state = { done: 0 };
  promises.forEach((p) => void p.then(() => state.done++));
  return state;
}

describe('createBucket', () => {
  it('lets a full bucket through at once, then paces at the rate', async () => {
    const bucket = createBucket(1);
    const state = track([bucket.acquire(), bucket.acquire(), bucket.acquire()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.done).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.done).toBe(3);
  });

  it('allows a burst up to the capacity (5 reads per second)', async () => {
    const bucket = createBucket(5);
    const state = track(Array.from({ length: 6 }, () => bucket.acquire()));
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(5);
    await vi.advanceTimersByTimeAsync(200);
    expect(state.done).toBe(6);
  });

  it('holds every acquire until a Retry-After passes', async () => {
    const bucket = createBucket(5);
    bucket.holdFor(7000);
    const state = track([bucket.acquire()]);
    await vi.advanceTimersByTimeAsync(6999);
    expect(state.done).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.done).toBe(1);
  });

  it('caps a hold at 60 s and keeps the longer of two holds', async () => {
    const bucket = createBucket(5);
    bucket.holdFor(3_600_000);
    bucket.holdFor(1000);
    const state = track([bucket.acquire()]);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(state.done).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.done).toBe(1);
  });
});
