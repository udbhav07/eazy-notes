import { AppError } from '../shared/errors.ts';

// Stubs with final signatures; T-3.6 implements them.
const notBuilt = (): Promise<never> => Promise.reject(new AppError('internal'));

/** Saves the selection in `tab` to the active notebook (hotkey, §6.1). */
export const saveSelection: (tab: chrome.tabs.Tab) => Promise<void> = notBuilt;

/** Saves the selection from the right-click menu; falls back to `info.selectionText` (M-02). */
export const saveFromMenu: (
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab,
) => Promise<void> = notBuilt;
