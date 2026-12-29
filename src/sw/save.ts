import type { CaptureResult } from '../page/capture.ts';
import { probe, type ProbeFacts } from '../page/probe.ts';
import { toast } from '../page/ui.ts';
import { DB_CHANNEL, ERROR_TOAST_MS, INBOX_ID } from '../shared/constants.ts';
import {
  addedLocalOnly,
  addedLocalOnlyWithPreview,
  addedNotConnected,
  addedNotConnectedWithPreview,
  addedOffline,
  addedOfflineWithPreview,
  addedTo,
  addedToWithPreview,
  errorMessage,
  syncFailedAlert,
  text,
  type Platform,
} from '../shared/copy.ts';
import { getNotebook } from '../shared/db.ts';
import { saveNote } from '../shared/db.write.ts';
import { AppError } from '../shared/errors.ts';
import { sanitize } from '../shared/sanitize.ts';
import { local, type PendingAlerts } from '../shared/storage.ts';
import { refreshSaveMenuLater } from './menu.ts';
import type { Note, Notebook } from '../shared/types.ts';
import { ulid } from '../shared/ulid.ts';
import { flashBadge } from './badge.ts';
import { readFallback, rememberFallback, warmUpOffscreen, type FallbackRead } from './fallback.ts';
import { restricted } from './restricted.ts';
import { kick } from './sync/runner.ts';

const TOP_FRAME = 0;
export const CAPTURE_FILE = 'page/capture.js';
// A focused element with one of these tags hands focus to a frame the probe may not reach.
const FRAME_TAGS: readonly string[] = ['IFRAME', 'EMBED', 'OBJECT'];

/** One frame's probe result (§6.1 step 3); `frameId` comes from the InjectionResult. */
export type FrameFacts = ProbeFacts & { frameId: number };

/** What the save does next (§6.1 step 4). Fallback A copies in the page, B reads the clipboard. */
export type Decision =
  | { kind: 'capture'; frameId: number }
  | { kind: 'nothing-selected' }
  | { kind: 'fallback'; mode: 'A' | 'B'; frameId: number };

const NOTHING_SELECTED: Decision = { kind: 'nothing-selected' };

/** Picks the frame to read from, or why nothing can be read (§6.1 step 4, rules in this order). */
export function decide(frames: readonly FrameFacts[]): Decision {
  const selected = frames.filter((frame) => frame.selLen > 0);
  // document.hasFocus() is also true in every ancestor of the focused frame, so a child wins.
  const withSelection =
    selected.find((frame) => frame.hasFocus && frame.frameId !== TOP_FRAME) ??
    selected.find((frame) => frame.hasFocus) ??
    selected[0];
  if (withSelection) return { kind: 'capture', frameId: withSelection.frameId };
  if (frames.some((frame) => frame.hasFocus && frame.isPassword)) return NOTHING_SELECTED;
  const top = frames.find((frame) => frame.frameId === TOP_FRAME);
  if (top?.isPdf) return { kind: 'fallback', mode: 'B', frameId: TOP_FRAME };
  // Before the IFRAME rule: Docs' top frame reports IFRAME while its text-event frame has focus (R-8).
  // Nested frames: every focused frame's ancestors report focus too, so look for any canvas-like one.
  const focusedChildren = frames.filter((frame) => frame.frameId !== TOP_FRAME && frame.hasFocus);
  if (focusedChildren.length > 0) {
    const canvas = focusedChildren.find((frame) => frame.isCanvasLike);
    return canvas ? { kind: 'fallback', mode: 'A', frameId: canvas.frameId } : NOTHING_SELECTED;
  }
  if (top && FRAME_TAGS.includes(top.activeTag)) {
    return { kind: 'fallback', mode: 'B', frameId: TOP_FRAME };
  }
  const canvas = frames.find((frame) => frame.isCanvasLike);
  return canvas ? { kind: 'fallback', mode: 'A', frameId: canvas.frameId } : NOTHING_SELECTED;
}

/** Saves the selection in `tab` to the active notebook (hotkey, §6.1). */
export function saveSelection(tab: chrome.tabs.Tab): Promise<void> {
  return runSave(tab, (tabId) => readSelection(tab, tabId));
}

/**
 * Saves the selection from the right-click menu; falls back to `info.selectionText` (M-02).
 * `notebookId` is the "Save to ▸ <notebook>" pick; without it the note goes to the active notebook.
 */
export function saveFromMenu(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab,
  notebookId?: string,
): Promise<void> {
  return runSave(tab, (tabId) => readMenuSelection(info, tabId), notebookId);
}

/**
 * Reads, stores and announces one save. Success is shown only after the transaction commits
 * (§10.4); expected failures become a toast or "!" badge, unexpected ones are also rethrown.
 */
async function runSave(
  tab: chrome.tabs.Tab,
  read: (tabId: number) => Promise<FallbackRead | CaptureResult | undefined>,
  notebookId?: string,
): Promise<void> {
  const tabId = tab.id;
  // No tab means no page and no tab badge to report on.
  if (tabId === undefined) return;
  let captured: FallbackRead | CaptureResult | undefined;
  try {
    captured = await read(tabId);
  } catch (error) {
    await failSave(tabId, error);
    return;
  }
  // undefined: the fallback is waiting for the clipboard permission and has told the user.
  if (captured) await storeAndAnnounce(tab, captured, notebookId);
}

/** Stores a captured selection, then shows the toast and starts sync (§6.1 steps 6–11). */
export async function storeAndAnnounce(
  tab: chrome.tabs.Tab,
  captured: FallbackRead | CaptureResult,
  notebookId?: string,
): Promise<void> {
  const tabId = tab.id;
  if (tabId === undefined) return;
  let saved: { note: Note; notebook: Notebook };
  let copied = false;
  try {
    saved = await store(tab, captured, notebookId);
    if ('fromClipboard' in captured) {
      copied = true;
      // The note is committed; losing the repeat guard must not turn it into an error.
      await rememberFallback(captured.plain).catch((error: unknown) => {
        console.error('[sw] lastFallbackHash not saved', error);
      });
    }
  } catch (error) {
    await failSave(tabId, error);
    return;
  }
  await announceSaved(tabId, saved.notebook, saved.note.id, copied ? saved.note.plain : undefined);
}

/** Reports a failed save; expected failures end here, unexpected ones are also rethrown. */
export async function failSave(tabId: number, error: unknown): Promise<void> {
  await reportFailure(tabId, error);
  if (!(error instanceof AppError)) throw error;
}

async function readSelection(
  tab: chrome.tabs.Tab,
  tabId: number,
): Promise<FallbackRead | CaptureResult | undefined> {
  const fileAccess = await chrome.extension.isAllowedFileSchemeAccess();
  if (tab.url && restricted(tab.url, fileAccess)) throw new AppError('restricted-page');
  warmUpOffscreen(tab.url);
  let frames: FrameFacts[];
  try {
    frames = await probeFrames(tabId);
  } catch {
    // Injection failed: on a known page that means fallback B, on an unknown URL just "!" (§6.1 step 2).
    if (!tab.url) throw new AppError('restricted-page');
    return readFallback(tabId, 'B', TOP_FRAME);
  }
  const decision = decide(frames);
  if (decision.kind === 'nothing-selected') throw new AppError('nothing-selected');
  if (decision.kind === 'fallback') return readFallback(tabId, decision.mode, decision.frameId);
  return captureFrame(tabId, decision.frameId);
}

/** Right-click: capture in the clicked frame when possible, else Chrome's own copy (§6.3, P-3). */
async function readMenuSelection(
  info: chrome.contextMenus.OnClickData,
  tabId: number,
): Promise<CaptureResult> {
  const frameId = info.frameId ?? TOP_FRAME;
  try {
    const [facts] = await probeFrames(tabId, [frameId]);
    if (facts?.isPassword) throw new AppError('nothing-selected');
    const captured = await captureFrame(tabId, frameId);
    if (captured.plain.trim() !== '') return captured;
  } catch (error) {
    if (error instanceof AppError && error.code === 'nothing-selected') throw error;
    // Capture can't run in this frame (PDF viewer, cross-site frame, file: page): use selectionText.
  }
  return { plain: info.selectionText ?? '' };
}

async function probeFrames(tabId: number, frameIds?: number[]): Promise<FrameFacts[]> {
  const target = frameIds ? { tabId, frameIds } : { tabId, allFrames: true };
  const results = await chrome.scripting.executeScript({ target, func: probe });
  return results.flatMap(({ frameId, result }) => (result ? [{ ...result, frameId }] : []));
}

/** Injects capture by file (it bundles Turndown), then calls it in the same frame (§6.1 step 5). */
async function captureFrame(tabId: number, frameId: number): Promise<CaptureResult> {
  const target = { tabId, frameIds: [frameId] };
  try {
    await chrome.scripting.executeScript({ target, files: [CAPTURE_FILE] });
    const [injection] = await chrome.scripting.executeScript({
      target,
      func: () => globalThis.eazyNotesCapture?.(),
    });
    if (injection?.result) return injection.result;
  } catch {
    // The frame went away or refused the script between probe and capture.
  }
  throw new AppError('capture-failed');
}

/** Validates the text and writes the note with its append op in one transaction (§6.1 steps 6–8). */
async function store(
  tab: chrome.tabs.Tab,
  captured: CaptureResult,
  notebookId?: string,
): Promise<{ note: Note; notebook: Notebook }> {
  const plain = sanitize(captured.plain);
  if (plain.trim() === '') throw new AppError('nothing-selected');
  const notebook =
    notebookId === undefined ? await activeNotebook() : await chosenNotebook(notebookId);
  const now = Date.now();
  const note: Note = {
    id: ulid(now),
    notebookId: notebook.id,
    type: 'text',
    plain,
    ...(captured.markdown ? { markdown: sanitize(captured.markdown) } : {}),
    title: tab.title ?? '',
    url: tab.url ?? '',
    createdAt: now,
    sync: 'pending',
  };
  await saveNote(note);
  return { note, notebook };
}

/** A notebook picked in the menu; a stale menu item is refused instead of filing the note elsewhere. */
async function chosenNotebook(notebookId: string): Promise<Notebook> {
  const notebook = await getNotebook(notebookId);
  if (notebook) return notebook;
  refreshSaveMenuLater();
  throw new AppError('notebook-not-found');
}

/** The active notebook, or Inbox when it is unset or gone. */
export async function activeNotebook(): Promise<Notebook> {
  const activeId = (await local.activeNotebookId.get()) ?? INBOX_ID;
  const notebook = (await getNotebook(activeId)) ?? (await getNotebook(INBOX_ID));
  if (!notebook) throw new AppError('notebook-not-found');
  return notebook;
}

/** Toast (with any pending sync alert, then cleared) → tell open pages → start sync (§6.1 9–11). */
export async function announceSaved(
  tabId: number,
  notebook: Notebook,
  noteId: string,
  copiedText?: string,
): Promise<void> {
  const alerts = await local.pendingAlerts.get();
  const status = (await local.google.get())?.status ?? 'disconnected';
  const driveSync = await local.driveSync.get();
  const [plain, withPreview] =
    driveSync === false
      ? [addedLocalOnly, addedLocalOnlyWithPreview]
      : status === 'disconnected' || status === 'reconnect'
        ? [addedNotConnected, addedNotConnectedWithPreview]
        : navigator.onLine === false
          ? [addedOffline, addedOfflineWithPreview]
          : [addedTo, addedToWithPreview];
  const line =
    copiedText === undefined ? plain(notebook.name) : withPreview(notebook.name, copiedText);
  if (await showToast(tabId, line, alertLine(alerts))) {
    if (alerts) await local.pendingAlerts.remove();
  } else {
    await flashBadge('✓', tabId);
  }
  const channel = new BroadcastChannel(DB_CHANNEL);
  channel.postMessage({ changed: [noteId] });
  channel.close();
  kick();
}

/** The second toast line for sync alerts the user hasn't seen on a toast yet (M-53). */
function alertLine(alerts: PendingAlerts | undefined): string | undefined {
  const lines = [
    alerts?.syncFailed ? syncFailedAlert(alerts.syncFailed) : '',
    alerts?.driveFull ? text.driveFullAlert : '',
  ].filter(Boolean);
  return lines.length > 0 ? lines.join(' ') : undefined;
}

/** Restricted pages get the "!" badge with the reason; elsewhere the error toast, or that "!". */
export async function reportFailure(tabId: number, error: unknown): Promise<void> {
  const code = error instanceof AppError ? error.code : 'internal';
  const message = errorMessage(code, await platform());
  const shown =
    code !== 'restricted-page' && (await showToast(tabId, message, undefined, ERROR_TOAST_MS));
  if (!shown) await flashBadge('!', tabId, message);
}

/** Shows the toast in the top frame; false when the page can't take it (M-23). */
export async function showToast(
  tabId: number,
  line: string,
  secondLine?: string,
  visibleMs?: number,
): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [TOP_FRAME] },
      func: toast,
      // Chrome refuses `undefined` in args, so "no second line" is sent as ''.
      args:
        visibleMs === undefined
          ? secondLine
            ? [line, secondLine]
            : [line]
          : [line, secondLine ?? '', visibleMs],
    });
    return true;
  } catch {
    // Expected on pages that refuse scripts; the caller shows the badge instead.
    return false;
  }
}

/** Never fails, so the error being reported isn't lost. */
async function platform(): Promise<Platform> {
  try {
    return (await chrome.runtime.getPlatformInfo()).os === 'mac' ? 'mac' : 'other';
  } catch (error) {
    console.error('[sw] getPlatformInfo failed; using non-Mac text', error);
    return 'other';
  }
}
