import type { Worker } from '@playwright/test';

const SEED_BATCH_SIZE = 500;
const SEED_START = 1_700_000_000_000;
// Same as THUMB_MAX_SIDE_PX and a 16:9 screenshot, so thumbnails weigh what real ones do.
const THUMB_WIDTH = 240;
const THUMB_HEIGHT = 135;

/** Fills Inbox with `texts` text notes and `images` screenshot notes spread evenly through them, written in the worker in batched transactions. */
export function seedNotes(worker: Worker, counts: { texts: number; images: number }) {
  return worker.evaluate(
    async ({ texts, images, batchSize, start, thumbWidth, thumbHeight }) => {
      const canvas = new OffscreenCanvas(8, 8);
      canvas.getContext('2d');
      const png = await canvas.convertToBlob({ type: 'image/png' });
      const thumbCanvas = new OffscreenCanvas(thumbWidth, thumbHeight);
      const thumbContext = thumbCanvas.getContext('2d');
      if (!thumbContext) throw new Error('No 2d context');
      thumbContext.fillStyle = '#3366cc';
      thumbContext.fillRect(0, 0, thumbWidth, thumbHeight);
      const thumb = await thumbCanvas.convertToBlob({ type: 'image/png' });
      const stride = images > 0 ? Math.floor((texts + images) / images) : 0;
      const isImageAt = (index: number) =>
        images > 0 && index % stride === 0 && index / stride < images;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('eazy-notes');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
      });
      const write = (from: number, to: number) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['notes', 'images', 'thumbs'], 'readwrite');
          for (let index = from; index < to; index++) {
            const isImage = isImageAt(index);
            const id = `seed-${index}`;
            tx.objectStore('notes').put({
              id,
              notebookId: 'inbox',
              type: isImage ? 'image' : 'text',
              plain: isImage ? '' : `Seeded note number ${index}`,
              title: `Seeded page ${index}`,
              url: `https://example.com/${index}`,
              createdAt: start + index,
              sync: 'synced',
            });
            if (isImage) {
              tx.objectStore('images').put({ noteId: id, blob: png });
              tx.objectStore('thumbs').put({ noteId: id, blob: thumb });
            }
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('seed write failed'));
        });
      const total = texts + images;
      for (let from = 0; from < total; from += batchSize) {
        await write(from, Math.min(from + batchSize, total));
      }
      db.close();
    },
    {
      ...counts,
      batchSize: SEED_BATCH_SIZE,
      start: SEED_START,
      thumbWidth: THUMB_WIDTH,
      thumbHeight: THUMB_HEIGHT,
    },
  );
}
