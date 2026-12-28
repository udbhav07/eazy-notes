import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/shared/errors.ts';

describe('AppError', () => {
  it('carries its code and is not retryable by default', () => {
    const error = new AppError('name-taken');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AppError');
    expect(error.code).toBe('name-taken');
    expect(error.retryable).toBe(false);
  });

  it('can be marked retryable', () => {
    expect(new AppError('offline', true).retryable).toBe(true);
  });
});
