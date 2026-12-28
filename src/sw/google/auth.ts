import { AppError } from '../../shared/errors.ts';

// Stubs with final signatures; T-7.4 implements them.
const notBuilt = (): Promise<never> => Promise.reject(new AppError('internal'));

/** Interactive connect: consent, account, eazy-notes folder (§8.1). Needs a user click. */
export const connectGoogle: () => Promise<void> = notBuilt;

/** Stops syncing and revokes the token; local notes, queue and Docs are kept (§8.4). */
export const disconnectGoogle: () => Promise<void> = notBuilt;

/** Compares Chrome's Google account with the connected one; pauses on a mismatch (§8.2). */
export function checkAccount(): Promise<void> {
  return Promise.resolve();
}
