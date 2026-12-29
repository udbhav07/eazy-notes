import { describe, expect, it } from 'vitest';
import { localIsoDate } from '../../../src/shared/time.ts';

describe('localIsoDate', () => {
  it('formats the local date with zero padding', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05');
    expect(localIsoDate(new Date(2026, 11, 31).getTime())).toBe('2026-12-31');
  });
});
