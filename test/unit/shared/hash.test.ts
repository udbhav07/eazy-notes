import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../../src/shared/hash.ts';

const reference = (text: string): string => createHash('sha256').update(text).digest('hex');

describe('sha256Hex', () => {
  it.each(['', 'abc', 'Ünïcode 😀\nline two'])('matches Node for %j', async (text) => {
    expect(await sha256Hex(text)).toBe(reference(text));
  });
});
