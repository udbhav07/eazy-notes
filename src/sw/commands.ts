import { AppError } from '../shared/errors.ts';
import { SAVE_MENU_ID } from './install.ts';
import { saveFromMenu, saveSelection } from './save.ts';
import { takeScreenshot } from './screenshot.ts';
import { kick } from './sync/runner.ts';

// Stub with its final signature; T-4.3 implements it here.
const openSwitcher: (tab: chrome.tabs.Tab | undefined) => Promise<void> = () =>
  Promise.reject(new AppError('internal'));

/** Routes a manifest command to its pipeline. Unknown commands are ignored. */
export function onCommand(command: string, tab: chrome.tabs.Tab | undefined): Promise<void> {
  switch (command) {
    case 'save-selection':
      return tab ? saveSelection(tab) : Promise.resolve();
    case 'screenshot':
      return tab ? takeScreenshot(tab) : Promise.resolve();
    case 'switch-notebook':
      // Works with no tab too: the switcher also opens over Chrome's own pages (M-18).
      return openSwitcher(tab);
    default:
      return Promise.resolve();
  }
}

/** Routes a click on the "Save to eazy-notes" menu item (M-02). */
export function onMenuClicked(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab | undefined,
): Promise<void> {
  return info.menuItemId === SAVE_MENU_ID && tab ? saveFromMenu(info, tab) : Promise.resolve();
}

/** Routes alarms: `sync` fires at the next backoff time (§6.3). */
export function onAlarm(alarm: chrome.alarms.Alarm): Promise<void> {
  if (alarm.name === 'sync') kick();
  return Promise.resolve();
}
