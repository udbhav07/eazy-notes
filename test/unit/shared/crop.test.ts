import { describe, expect, it } from 'vitest';
import { crop, isTooSmall } from '../../../src/shared/crop.ts';

describe('isTooSmall', () => {
  it.each([
    [5, 5, false],
    [4, 5, true],
    [5, 4, true],
    [4.9, 100, true],
    [100, 100, false],
    [0, 0, true],
  ])('%d×%d → %s', (width, height, expected) => {
    expect(isTooSmall({ x: 0, y: 0, width, height })).toBe(expected);
  });
});

describe('crop', () => {
  const rect = { x: 10, y: 20, width: 100, height: 50 };

  it.each([
    // [innerWidth, bitmap, expected] — scale = bitmap.width / innerWidth
    [1000, { width: 1000, height: 800 }, { x: 10, y: 20, width: 100, height: 50 }], // 100%
    [1000, { width: 2000, height: 1600 }, { x: 20, y: 40, width: 200, height: 100 }], // 2× display
    [800, { width: 1200, height: 900 }, { x: 15, y: 30, width: 150, height: 75 }], // 150% zoom
    [1500, { width: 1000, height: 600 }, { x: 7, y: 13, width: 66, height: 34 }], // 67% zoom, rounded
  ])('innerWidth %d, bitmap %j', (innerWidth, bitmap, expected) => {
    expect(crop(rect, innerWidth, bitmap)).toEqual(expected);
  });

  it('rounds fractional CSS edges to the nearest device pixel', () => {
    expect(
      crop({ x: 0.4, y: 0.6, width: 10.2, height: 10 }, 100, { width: 100, height: 100 }),
    ).toEqual({ x: 0, y: 1, width: 11, height: 10 });
  });

  it.each([
    [
      { x: -10, y: -10, width: 30, height: 30 },
      { x: 0, y: 0, width: 20, height: 20 },
    ],
    [
      { x: 90, y: 90, width: 30, height: 30 },
      { x: 90, y: 90, width: 10, height: 10 },
    ],
    [
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 0, y: 0, width: 100, height: 100 },
    ],
  ])('clamps %j to the bitmap', (input, expected) => {
    expect(crop(input, 100, { width: 100, height: 100 })).toEqual(expected);
  });

  it.each([
    { x: 200, y: 0, width: 10, height: 10 },
    { x: 0, y: -50, width: 10, height: 10 },
    { x: 0, y: 0, width: 0, height: 10 },
  ])('throws capture-failed when %j misses the bitmap', (input) => {
    expect(() => crop(input, 100, { width: 100, height: 100 })).toThrow(
      expect.objectContaining({ code: 'capture-failed' }),
    );
  });
});
