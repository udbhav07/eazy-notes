import { describe, expect, it } from 'vitest';
import { daysSince, localIsoDate } from '../../../src/shared/time.ts';

const DAY_MS = 86_400_000;

describe('daysSince', () => {
  it.each([
    [0, 0],
    [DAY_MS - 1, 0],
    [DAY_MS, 1],
    [7 * DAY_MS + 5, 7],
    [-DAY_MS, 0],
  ])('%i ms elapsed → %i days', (elapsed, days) => {
    expect(daysSince(1_000_000, 1_000_000 + elapsed)).toBe(days);
  });
});

describe('localIsoDate', () => {
  it('formats the local date with zero padding', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05');
    expect(localIsoDate(new Date(2026, 11, 31).getTime())).toBe('2026-12-31');
  });
});
