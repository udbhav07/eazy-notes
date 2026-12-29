import { switcher, type SwitcherChoice } from '../page/switcher.ts';
import { toast } from '../page/ui.ts';
import { INBOX_ID, SWITCHER_KEEPALIVE_MS, SWITCHER_SELF_CLOSE_MS } from '../shared/constants.ts';
import { createNotebookNamed, errorMessage, nowSavingTo, text } from '../shared/copy.ts';
import { getNotebook, listNotebooks } from '../shared/db.ts';
import { AppError } from '../shared/errors.ts';
import { local, session } from '../shared/storage.ts';
import { flashBadge } from './badge.ts';
import { restricted } from './restricted.ts';
import { menuNotebookId, SAVE_MENU_ID } from './menu.ts';
import { createNotebook, setActive } from './notebooks.ts';
import { saveFromMenu, saveSelection } from './save.ts';
import { takeScreenshot } from './screenshot.ts';
import { kick } from './sync/runner.ts';

const TOP_FRAME = 0;
const LABEL_MARK = '\u0000';

/** Shows a toast in the top frame; false when the page can't take it (the caller then badges). */
async function showToast(tabId: number, line: string): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [TOP_FRAME] },
      func: toast,
      args: [line],
    });
    return true;
  } catch {
    return false;
  }
}

/** "Now saving to X" in `tabId`, or in the tab that had focus; "✓" badge where a toast can't show (M-18). */
export async function toastNowSaving(notebookId: string, tabId?: number): Promise<void> {
  const target =
    tabId ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
  const notebook = await getNotebook(notebookId);
  if (target === undefined || !notebook) return;
  if (!(await showToast(target, nowSavingTo(notebook.name)))) await flashBadge('✓', target);
}

/** Last resort when nothing can be drawn: toast if the page allows it, else the "!" badge (R-2). */
async function pointToIcon(tabId: number | undefined): Promise<void> {
  if (tabId === undefined) return chrome.action.setBadgeText({ text: '!' });
  if (!(await showToast(tabId, text.clickIconToSwitch)))
    await flashBadge('!', tabId, text.clickIconToSwitch);
}

async function applyChoice(choice: Exclude<SwitcherChoice, null>, tabId: number): Promise<void> {
  try {
    let notebookId: string;
    if ('pick' in choice) {
      notebookId = choice.pick;
      await setActive(notebookId);
    } else {
      notebookId = (await createNotebook(choice.create, true)).notebookId;
    }
    await toastNowSaving(notebookId, tabId);
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'internal';
    if (!(error instanceof AppError)) console.error('[sw] switcher choice failed', error);
    const message = errorMessage(code, 'other');
    if (!(await showToast(tabId, message))) await flashBadge('!', tabId, message);
  }
}

/** R-2 fallback: draw the switcher inside the page, or point to the icon when that's impossible. */
async function showPageSwitcher(tab: chrome.tabs.Tab | undefined): Promise<void> {
  const tabId = tab?.id;
  if (tabId === undefined) return pointToIcon(undefined);
  const notebooks = (await listNotebooks())
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .map(({ id, name }) => ({ id, name }));
  const [before = '', after = ''] = createNotebookNamed(LABEL_MARK).split(LABEL_MARK);
  const labels = { search: text.searchNotebooks, createBefore: before, createAfter: after };
  let choice: SwitcherChoice | undefined;
  // The pick comes back through this call, so the worker must not idle out while it waits.
  const keepAlive = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch((error: unknown) => {
      console.error('[sw] keep-alive ping failed', error);
    });
  }, SWITCHER_KEEPALIVE_MS);
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [TOP_FRAME] },
      func: switcher,
      args: [
        notebooks,
        (await local.activeNotebookId.get()) ?? INBOX_ID,
        labels,
        SWITCHER_SELF_CLOSE_MS,
      ],
    });
    choice = injection?.result;
  } catch {
    // On a reachable page a rejection after injection (navigation, page error) means the user
    // moved on, so it counts as dismissed; only an unreachable or unknown page gets the pointer.
    const reachable =
      tab?.url !== undefined &&
      !restricted(tab.url, await chrome.extension.isAllowedFileSchemeAccess());
    return reachable ? undefined : pointToIcon(tabId);
  } finally {
    clearInterval(keepAlive);
  }
  if (choice) await applyChoice(choice, tabId);
}

/** Quick switcher hotkey (M-18): the popup, or the in-page switcher when Chrome won't open it. */
async function openSwitcher(tab: chrome.tabs.Tab | undefined): Promise<void> {
  if ((await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length > 0) {
    try {
      await chrome.runtime.sendMessage({ show: 'switcher' });
      return;
    } catch {
      // The popup closed since the check; open a new one below.
    }
  }
  await session.popupIntent.set({ view: 'switcher', at: Date.now() });
  try {
    await chrome.action.openPopup();
  } catch {
    await session.popupIntent.remove();
    await showPageSwitcher(tab);
  }
}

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

/** Routes a click on "Save to eazy-notes", or on one of its "▸ <notebook>" items (M-02). */
export function onMenuClicked(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab | undefined,
): Promise<void> {
  if (!tab) return Promise.resolve();
  if (info.menuItemId === SAVE_MENU_ID) return saveFromMenu(info, tab);
  const notebookId = menuNotebookId(info.menuItemId);
  return notebookId === undefined ? Promise.resolve() : saveFromMenu(info, tab, notebookId);
}

/** Routes alarms: `sync` fires at the next backoff time (§6.3). */
export function onAlarm(alarm: chrome.alarms.Alarm): Promise<void> {
  if (alarm.name === 'sync') kick();
  return Promise.resolve();
}
