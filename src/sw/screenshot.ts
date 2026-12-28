import { overlay, type OverlayResult } from '../page/ui.ts';
import { THUMB_MAX_SIDE_PX } from '../shared/constants.ts';
import { crop, type Rect } from '../shared/crop.ts';
import { saveNote } from '../shared/db.write.ts';
import { AppError } from '../shared/errors.ts';
import type { Note, Notebook } from '../shared/types.ts';
import { ulid } from '../shared/ulid.ts';
import { restricted } from './restricted.ts';
import { activeNotebook, announceSaved, reportFailure } from './save.ts';

const TOP_FRAME = 0;
// Chrome's wording when the page or tab goes away after the script was injected.
const INTERRUPTED = /was removed|was closed|No tab with id|No frame with id/i;
const RATE_LIMIT_MARKER = 'MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND';

/** Lets the user drag a rectangle in `tab` and saves it as an image note (M-11, M-12). */
export async function takeScreenshot(tab: chrome.tabs.Tab): Promise<void> {
  const tabId = tab.id;
  if (tabId === undefined) return;
  try {
    const picked = await pickRegion(tab, tabId);
    if (!picked || !(await stillActive(tab, tabId))) return;
    const saved = await store(tab, picked);
    await announceSaved(tabId, saved.notebook, saved.note.id);
  } catch (error) {
    await reportFailure(tabId, error);
    if (!(error instanceof AppError)) throw error;
  }
}

/** False when the user switched tabs mid-drag; capturing now would photograph another tab. */
async function stillActive(tab: chrome.tabs.Tab, tabId: number): Promise<boolean> {
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  return active?.id === tabId;
}

/** The dragged rectangle, or undefined when the user cancelled. */
async function pickRegion(tab: chrome.tabs.Tab, tabId: number): Promise<OverlayResult | undefined> {
  const fileAccess = await chrome.extension.isAllowedFileSchemeAccess();
  if (tab.url && restricted(tab.url, fileAccess)) throw new AppError('restricted-page');
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [TOP_FRAME] },
      func: overlay,
    });
    return injection?.result ?? undefined;
  } catch (error) {
    // Interrupted mid-drag (navigation, closed tab) is a silent cancel; anything else never ran.
    if (error instanceof Error && INTERRUPTED.test(error.message)) return undefined;
    throw new AppError('restricted-page');
  }
}

async function store(
  tab: chrome.tabs.Tab,
  picked: OverlayResult,
): Promise<{ note: Note; notebook: Notebook }> {
  const full = await captureTab(tab.windowId);
  let image: Blob;
  let thumb: Blob;
  let area: Rect;
  try {
    area = crop(picked.rect, picked.innerWidth, full);
    image = await render(full, area, area);
    thumb = await render(full, area, thumbSize(area));
  } finally {
    full.close();
  }
  const notebook = await activeNotebook();
  const now = Date.now();
  const note: Note = {
    id: ulid(now),
    notebookId: notebook.id,
    type: 'image',
    plain: '',
    title: tab.title ?? '',
    url: tab.url ?? '',
    createdAt: now,
    imageWidthCss: Math.round(picked.rect.width),
    sync: 'pending',
  };
  await saveNote(note, { image, thumb });
  return { note, notebook };
}

async function captureTab(windowId: number): Promise<ImageBitmap> {
  let dataUrl: string;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  } catch (error) {
    const rateLimited = error instanceof Error && error.message.includes(RATE_LIMIT_MARKER);
    throw new AppError(rateLimited ? 'capture-rate-limited' : 'capture-failed');
  }
  return createImageBitmap(await (await fetch(dataUrl)).blob());
}

/** Fits `area` inside THUMB_MAX_SIDE_PX; never enlarges. */
function thumbSize(area: Rect): Pick<Rect, 'width' | 'height'> {
  const scale = Math.min(1, THUMB_MAX_SIDE_PX / Math.max(area.width, area.height));
  return {
    width: Math.max(1, Math.round(area.width * scale)),
    height: Math.max(1, Math.round(area.height * scale)),
  };
}

function render(
  source: ImageBitmap,
  area: Rect,
  size: Pick<Rect, 'width' | 'height'>,
): Promise<Blob> {
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = canvas.getContext('2d');
  if (!context) throw new AppError('capture-failed');
  context.drawImage(source, area.x, area.y, area.width, area.height, 0, 0, size.width, size.height);
  return canvas.convertToBlob({ type: 'image/png' });
}
