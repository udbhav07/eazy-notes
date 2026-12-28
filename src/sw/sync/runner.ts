import { AppError } from '../../shared/errors.ts';

// Stubs with final signatures; T-7.6 and T-7.9 implement them.
const notBuilt = (): Promise<never> => Promise.reject(new AppError('internal'));

/** Starts the sync runner if it isn't running. Callers never await sync. */
export function kick(): void {}

/** Re-adds a ⚠ note's op with a new `seq`, so it goes to the end of the Doc (M-42). */
export const retryNote: (noteId: string) => Promise<void> = notBuilt;

/** Clears pause and backoff, then kicks the runner. */
export const retryNow: () => Promise<void> = notBuilt;
