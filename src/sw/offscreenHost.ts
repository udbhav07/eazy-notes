import { AppError } from '../shared/errors.ts';

// Stubs with final signatures; T-6.1 and T-8.1 implement them.
const notBuilt = (): Promise<never> => Promise.reject(new AppError('internal'));

/** Builds the zip for one notebook, or all of them for 'all', and starts its download (M-34). */
export const exportNotes: (notebookId: string) => Promise<void> = notBuilt;

/** Revokes the export's blob URL once its download completes or is interrupted. */
export const onDownloadChanged: (delta: chrome.downloads.DownloadDelta) => void = () => {};
