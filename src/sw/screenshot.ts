import { AppError } from '../shared/errors.ts';

// Stub with its final signature; T-5.1 implements it.
const notBuilt = (): Promise<never> => Promise.reject(new AppError('internal'));

/** Lets the user drag a rectangle in `tab` and saves it as an image note (M-11, M-12). */
export const takeScreenshot: (tab: chrome.tabs.Tab) => Promise<void> = notBuilt;
