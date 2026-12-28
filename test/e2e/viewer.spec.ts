import type { Note } from '../../src/shared/types.ts';
import { expect, test } from './fixtures.ts';

// Screenshot thumbnail in the list and the full-size viewer (M-14).

const NOTE: Note = {
  id: 'shot1',
  notebookId: 'inbox',
  type: 'image',
  plain: '',
  title: 'Shot page',
  url: 'https://example.com/shot',
  createdAt: 1_700_000_000_000,
  sync: 'synced',
};
const IMAGE_SIZE = 40;
const THUMB_SIZE = 10;

/** Runs in the worker: stores a note with a thumbnail and a full-size PNG, then tells open popups. */
async function seedImageNote(args: { note: Note; full: number; thumb: number }): Promise<void> {
  const png = async (size: number): Promise<Blob> => {
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext('2d');
    if (context) context.fillRect(0, 0, size, size);
    return canvas.convertToBlob({ type: 'image/png' });
  };
  const [full, thumb] = [await png(args.full), await png(args.thumb)];
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('eazy-notes');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error('open failed'));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['notes', 'thumbs', 'images'], 'readwrite');
    tx.objectStore('notes').put(args.note);
    tx.objectStore('thumbs').put({ noteId: args.note.id, blob: thumb });
    tx.objectStore('images').put({ noteId: args.note.id, blob: full });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('write failed'));
  });
  db.close();
}

test('a thumbnail opens the full-size image in a new tab', async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  await worker.evaluate(seedImageNote, { note: NOTE, full: IMAGE_SIZE, thumb: THUMB_SIZE });

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const thumb = popup.locator('.thumb');
  await expect
    .poll(() => thumb.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(THUMB_SIZE);

  const link = popup.getByRole('link', { name: 'Open screenshot full size' });
  await link.focus();
  const [viewer] = await Promise.all([context.waitForEvent('page'), popup.keyboard.press('Enter')]);
  await expect(viewer).toHaveURL(`chrome-extension://${extensionId}/viewer.html?note=shot1`);
  await expect
    .poll(() => viewer.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(IMAGE_SIZE);
});

test('the viewer says so when the note is gone', async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  const viewer = await context.newPage();
  await viewer.goto(`chrome-extension://${extensionId}/viewer.html?note=missing`);
  await expect(viewer.getByText('This note no longer exists')).toBeVisible();
  await expect(viewer.locator('img')).toHaveCount(0);
});
