import type { CaptureResult } from '../page/capture.ts';
import { text } from '../shared/copy.ts';
import { AppError } from '../shared/errors.ts';
import { sha256Hex } from '../shared/hash.ts';
import { session } from '../shared/storage.ts';
import { flashBadge } from './badge.ts';
import { clipboardRead, clipboardWrite, ensureOffscreen } from './offscreenHost.ts';
import { CAPTURE_FILE, showToast } from './save.ts';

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
  if (!(await showToast(tabId, line))) await flashBadge('!', tabId);
}

// Stubs with final signatures; T-6.3 implements them.

/** Handles the popup's `grant` port during the clipboard permission hand-off (§8.3). */
export const onGrantPort: (port: chrome.runtime.Port) => void = () => {};

/** Finishes a pending fallback save once `clipboardRead` is granted (§8.3 step 3). */
export const onPermissionsAdded: (
  permissions: chrome.permissions.Permissions,
) => Promise<void> = () => Promise.resolve();
