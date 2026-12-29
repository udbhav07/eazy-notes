import { BADGE_MS } from '../shared/constants.ts';
import { text } from '../shared/copy.ts';

/** ✓ after a save, ! after a failure (M-23). */
export type BadgeMark = '✓' | '!';

const BLOCKED_ID = 'page-blocked';
const ICON_URL = 'icons/icon-128.png';

/**
 * Shows `mark` on the toolbar icon of `tabId` for 2 s where no toast is possible (M-23). It is
 * limited to that tab, so it never sets or clears the global sync-alert badge (M-53). A `reason`
 * (the toast text that couldn't show) becomes the icon's tooltip on that tab and a notification.
 */
export async function flashBadge(mark: BadgeMark, tabId: number, reason?: string): Promise<void> {
  await chrome.action.setBadgeText({ text: mark, tabId });
  setTimeout(() => {
    // Without `text`, the tab's own badge is cleared and the global badge shows again.
    chrome.action.setBadgeText({ tabId }).catch((error: unknown) => {
      console.error('[sw] badge reset failed', error);
    });
  }, BADGE_MS);
  if (!reason) return;
  try {
    // A tab's own title resets when the tab navigates.
    await chrome.action.setTitle({ title: reason, tabId });
    // The same id replaces the previous one, so repeated presses don't pile up.
    await chrome.notifications.create(BLOCKED_ID, {
      type: 'basic',
      iconUrl: ICON_URL,
      title: text.notificationTitle,
      message: reason,
    });
  } catch (error) {
    console.error('[sw] blocked-page reason not shown', error);
  }
}
