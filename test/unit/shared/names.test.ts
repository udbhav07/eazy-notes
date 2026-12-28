import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../../../src/shared/errors.ts';
import { nameKey, validateNotebookName } from '../../../src/shared/names.ts';

const errorCode = (name: string): ErrorCode | undefined => {
  try {
    validateNotebookName(name);
    return undefined;
  } catch (error) {
    return (error as { code: ErrorCode }).code;
  }
};

describe('validateNotebookName', () => {
  it.each([
    ['a', undefined],
    ['x'.repeat(60), undefined],
    ['x'.repeat(61), 'name-too-long'],
    ['', 'name-empty'],
    ['   ', 'name-empty'],
    ['\t\n', 'name-empty'],
    [' React', 'name-spaces'],
    ['React ', 'name-spaces'],
    ['React\u00A0', 'name-spaces'],
    [`${'x'.repeat(61)} `, 'name-spaces'],
    ['React notes', undefined],
    ['Ünïcode 日本語', undefined],
    ['😀'.repeat(30), undefined], // 60 code units
    [`${'😀'.repeat(30)}a`, 'name-too-long'], // 61 code units
  ] as const)('%j → %s', (name, expected) => {
    expect(errorCode(name)).toBe(expected);
  });
});

describe('nameKey', () => {
  it.each([
    ['React', 'react'],
    ['REACT', 'react'],
    ['ÉCOLE', 'école'],
    ['Cafe\u0301', 'caf\u00E9'], // a decomposed accent becomes the composed form
    ['Straße', 'straße'],
  ])('%j → %j', (name, expected) => {
    expect(nameKey(name)).toBe(expected);
  });

  it('gives the same key for names differing only in case', () => {
    expect(nameKey('React Notes')).toBe(nameKey('react NOTES'));
  });
});
