import { describe, expect, it } from 'vitest';
import { sanitize } from '../../../src/shared/sanitize.ts';

describe('sanitize', () => {
  it.each([
    ['plain', 'plain'],
    ['', ''],
    ['a\r\nb', 'a\nb'],
    ['a\rb', 'a\nb'],
    ['a\r\r\nb', 'a\n\nb'],
    ['a\n\nb', 'a\n\nb'],
    ['a\tb', 'a\tb'],
    ['a\u0000b\u0008c', 'abc'],
    ['a\u000Bb\u000Cc\u001Fd', 'abcd'],
    ['a b', 'a b'],
    ['a\uE000b\uF8FFc', 'abc'],
    ['a\uDFFF豈b', 'a\uDFFF豈b'], // just outside the private-use range
    ['😀 emoji 👍🏽', '😀 emoji 👍🏽'],
    ['\u{1F600}\u0001\u{10FFFD}', '\u{1F600}\u{10FFFD}'], // supplementary private use is a pair; kept
  ])('%j → %j', (input, expected) => {
    expect(sanitize(input)).toBe(expected);
  });
});
