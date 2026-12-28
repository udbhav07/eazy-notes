import { describe, expect, it } from 'vitest';
import { ulid } from '../../../src/shared/ulid.ts';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

describe('ulid', () => {
  it('is 26 Crockford base32 characters', () => {
    expect(ulid(1_700_000_000_000)).toMatch(ULID_PATTERN);
  });

  it('encodes the time in the first 10 characters', () => {
    expect(ulid(0).slice(0, 10)).toBe('0000000000');
    expect(ulid(2 ** 48 - 1).slice(0, 10)).toBe('7ZZZZZZZZZ');
  });

  it('sorts by creation time', () => {
    const ids = [1, 2, 1000, 1_700_000_000_000].map((time) => ulid(time));
    expect([...ids].sort()).toEqual(ids);
  });

  it('keeps order and stays unique within the same millisecond', () => {
    const ids = Array.from({ length: 1000 }, () => ulid(1_700_000_000_000));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
