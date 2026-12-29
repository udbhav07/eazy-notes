import type { CaptureResult } from '../page/capture.ts';
import { PENDING_SAVE_MS, SWITCHER_KEEPALIVE_MS } from '../shared/constants.ts';
import { text } from '../shared/copy.ts';
import { AppError } from '../shared/errors.ts';
import { sha256Hex } from '../shared/hash.ts';
import { local, session } from '../shared/storage.ts';
import { flashBadge } from './badge.ts';
import { clipboardRead, clipboardWrite, ensureOffscreen } from './offscreenHost.ts';
import { isFromExtensionPage } from './messages.ts';
import { CAPTURE_FILE, failSave, showToast, storeAndAnnounce } from './save.ts';

/** Text the user copied (or the page copied for them); `fromClipboard` marks it as a fallback save. */
export type FallbackRead = CaptureResult & { fromClipboard: true };

// Pages where a fallback is likely: Google Docs/Sheets/Slides and PDF files.
const FALLBACK_LIKELY = /^https?:\/\/docs\.google\.com\/|\.pdf(?:[?#]|$)/i;

/** Starts the offscreen document alongside the probe so a fallback save doesn't wait for it. */
export function warmUpOffscreen(url: string | undefined): void {
  if (!url || !FALLBACK_LIKELY.test(url)) return;
  ensureOffscreen().catch((error: unknown) => {
    console.error('[sw] offscreen warm-up failed', error);
  });
}

/**
 * Reads the text for a fallback save (§6.3 "Copy fallback"). Returns undefined when the
 * clipboard permission is missing: the user has been told and the save finishes after the grant.
 */
export async function readFallback(
  tabId: number,
  mode: 'A' | 'B',
  frameId: number,
): Promise<FallbackRead | undefined> {
  if (!(await chrome.permissions.contains({ permissions: ['clipboardRead'] }))) {
    // The user turned the fallback off in Settings: no prompt, no read.
    if ((await local.fallbackEnabled.get()) === false) throw new AppError('clipboard-denied');
    await requestGrant(tabId, mode, frameId);
    return undefined;
  }
  const plain = mode === 'A' ? await copyFromPage(tabId, frameId) : await clipboardRead();
  if (mode === 'B' && (plain === '' || (await isRepeat(plain)))) {
    throw new AppError('clipboard-stale');
  }
  return { plain, fromClipboard: true };
}

/** Remembers the saved text so mode B refuses a repeat (M-09). */
export async function rememberFallback(plain: string): Promise<void> {
  await session.lastFallbackHash.set(await sha256Hex(plain));
}

async function isRepeat(plain: string): Promise<boolean> {
  return (await session.lastFallbackHash.get()) === (await sha256Hex(plain));
}

/** Mode A: the page copies its own selection onto a sentinel-guarded clipboard; the old text always returns. */
async function copyFromPage(tabId: number, frameId: number): Promise<string> {
  const previous = await clipboardRead();
  const sentinel = crypto.randomUUID();
  try {
    await clipboardWrite(sentinel);
    await copyInFrame(tabId, frameId);
    const copied = await clipboardRead();
    if (copied === sentinel) throw new AppError('clipboard-stale');
    return copied;
  } finally {
    await clipboardWrite(previous);
  }
}

async function copyInFrame(tabId: number, frameId: number): Promise<void> {
  const target = { tabId, frameIds: [frameId] };
  try {
    await chrome.scripting.executeScript({ target, files: [CAPTURE_FILE] });
    await chrome.scripting.executeScript({ target, func: () => globalThis.eazyNotesCopy?.() });
  } catch {
    // The frame went away or refused the script between probe and copy.
    throw new AppError('capture-failed');
  }
}

/** One-time setup: remember the save, open the grant view; if the popup can't open, point at the icon (§8.3 step 1). */
async function requestGrant(tabId: number, mode: 'A' | 'B', frameId: number): Promise<void> {
  const at = Date.now();
  await session.pendingSave.set({ tabId, frameId, mode, at });
  await session.popupIntent.set({ view: 'grant', at });
  await notify(tabId, text.setupNeeded);
  try {
    await chrome.action.openPopup();
  } catch {
    // The grant intent stays valid for PENDING_SAVE_MS, so a click on the icon still finishes setup.
    await notify(tabId, text.clickIconToFinishSetup);
  }
}

async function notify(tabId: number, line: string): Promise<void> {
  if (!(await showToast(tabId, line))) await flashBadge('!', tabId, line);
}

/** Messages the grant view posts on the `grant` port. */
type GrantMessage = { type: 'requesting' } | { type: 'denied' };

function isGrantMessage(value: unknown): value is GrantMessage {
  if (typeof value !== 'object' || value === null || !('type' in value)) return false;
  return value.type === 'requesting' || value.type === 'denied';
}

/** Handles the popup's `grant` port during the clipboard permission hand-off (§8.3). */
export function onGrantPort(port: chrome.runtime.Port): void {
  if (!port.sender || !isFromExtensionPage(port.sender)) {
    port.disconnect();
    return;
  }
  let requesting = false;
  let settled = false;
  const decline = (): void => {
    if (settled) return;
    settled = true;
    declineGrant().catch(logGrantFailure);
  };
  port.onMessage.addListener((message: unknown) => {
    if (!isGrantMessage(message)) return;
    if (message.type === 'requesting') requesting = true;
    else decline();
  });
  port.onDisconnect.addListener(() => {
    // Closed after `requesting`: Chrome's prompt closed the popup, so only onAdded or expiry can end it.
    if (requesting) expireGrant().catch(logGrantFailure);
    else decline();
  });
}

/** Finishes a pending fallback save once `clipboardRead` is granted (§8.3 step 3). */
export async function onPermissionsAdded(
  permissions: chrome.permissions.Permissions,
): Promise<void> {
  if (!permissions.permissions?.includes('clipboardRead')) return;
  await local.fallbackEnabled.set(true);
  const pending = await session.pendingSave.get();
  if (!pending) return;
  await session.pendingSave.remove();
  if (Date.now() - pending.at >= PENDING_SAVE_MS) return;
  const tab = await activeTab(pending.tabId);
  if (!tab) return;
  let captured: FallbackRead | undefined;
  try {
    captured = await readFallback(pending.tabId, pending.mode, pending.frameId);
  } catch (error) {
    await failSave(pending.tabId, error);
    return;
  }
  if (captured) await storeAndAnnounce(tab, captured);
}

/** Mirrors a removed `clipboardRead` into the Settings switch's flag. */
export async function onPermissionsRemoved(
  permissions: chrome.permissions.Permissions,
): Promise<void> {
  if (permissions.permissions?.includes('clipboardRead')) await local.fallbackEnabled.set(false);
}

async function activeTab(tabId: number): Promise<chrome.tabs.Tab | undefined> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab.active ? tab : undefined;
  } catch {
    // The tab was closed while the user answered the prompt.
    return undefined;
  }
}

/** Not now, denied, or no answer: tell the user in the saving tab and forget the save (§8.3 step 4). */
async function declineGrant(expectedAt?: number): Promise<void> {
  const pending = await session.pendingSave.get();
  if (!pending || (expectedAt !== undefined && pending.at !== expectedAt)) return;
  await session.pendingSave.remove();
  await notify(pending.tabId, text.cantReadSelection);
}

/** Waits out the rest of the 60 s; keeps the worker alive meanwhile. */
async function expireGrant(): Promise<void> {
  const pending = await session.pendingSave.get();
  if (!pending) return;
  const keepAlive = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch(logGrantFailure);
  }, SWITCHER_KEEPALIVE_MS);
  // shortcut: a worker stopped by Chrome mid-wait loses this toast; the save still expires unseen.
  setTimeout(
    () => {
      clearInterval(keepAlive);
      declineGrant(pending.at).catch(logGrantFailure);
    },
    Math.max(0, pending.at + PENDING_SAVE_MS - Date.now()),
  );
}

function logGrantFailure(error: unknown): void {
  console.error('[sw] clipboard grant hand-off failed', error);
}
