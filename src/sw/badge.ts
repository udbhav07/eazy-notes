import { BADGE_MS } from '../shared/constants.ts';

/** ✓ after a save, ! after a failure (M-23). */
export type BadgeMark = '✓' | '!';

/**
 * Shows `mark` on the toolbar icon of `tabId` for 2 s where no toast is possible (M-23). It is
 * limited to that tab, so it never sets or clears the global sync-alert badge (M-53).
 */
export async function flashBadge(mark: BadgeMark, tabId: number): Promise<void> {
  await chrome.action.setBadgeText({ text: mark, tabId });
  setTimeout(() => {
    // Without `text`, the tab's own badge is cleared and the global badge shows again.
    chrome.action.setBadgeText({ tabId }).catch((error: unknown) => {
      console.error('[sw] badge reset failed', error);
    });
  }, BADGE_MS);
}
