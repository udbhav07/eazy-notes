import type { BrowserContext, Page, Worker } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from './fixtures.ts';

// Export as one zip and the backup reminder (M-34, M-35). Chrome's downloads run for real; the
// test records the zip bytes just before they are handed to `downloads.download`.

const T0 = new Date(2026, 0, 15, 12).getTime();

type Captured = { filename: string; bytes: number[]; url: string };

async function readyWorker(context: BrowserContext): Promise<Worker> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  await worker.evaluate(() => {
    const captured: Captured[] = [];
    (globalThis as unknown as { captured: Captured[] }).captured = captured;
    const original = chrome.downloads.download.bind(chrome.downloads);
    chrome.downloads.download = async (options: chrome.downloads.DownloadOptions) => {
      const bytes = new Uint8Array(await (await fetch(options.url)).arrayBuffer());
      captured.push({
        filename: options.filename ?? '',
        bytes: Array.from(bytes),
        url: options.url,
      });
      return original(options);
    };
  });
  return worker;
}

/** Two notebooks: Inbox with a text, a Markdown and a screenshot note; "Side/Notes" with one text. */
async function seed(worker: Worker): Promise<number[]> {
  return worker.evaluate(async (t0) => {
    const canvas = new OffscreenCanvas(4, 4);
    canvas.getContext('2d');
    const png = await canvas.convertToBlob({ type: 'image/png' });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('eazy-notes');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error('open failed'));
    });
    const base = {
      notebookId: 'inbox',
      title: 'A page',
      url: 'https://example.com/a',
      sync: 'synced',
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['notes', 'images', 'notebooks'], 'readwrite');
      tx.objectStore('notebooks').put({
        id: 'side',
        name: 'Side/Notes',
        nameKey: 'side/notes',
        createdAt: t0,
      });
      const notes = tx.objectStore('notes');
      notes.put({ ...base, id: 'n1', type: 'text', plain: '*star*', createdAt: t0 });
      notes.put({
        ...base,
        id: 'n2',
        type: 'text',
        plain: 'x',
        markdown: '[ok](https://example.com) [bad](javascript:alert(1))',
        createdAt: t0 + 1,
      });
      notes.put({ ...base, id: 'shot', type: 'image', plain: '', createdAt: t0 + 2 });
      notes.put({
        ...base,
        id: 'n3',
        notebookId: 'side',
        type: 'text',
        plain: 'side note',
        createdAt: t0,
      });
      tx.objectStore('images').put({ noteId: 'shot', blob: png });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('write failed'));
    });
    db.close();
    return Array.from(new Uint8Array(await png.arrayBuffer()));
  }, T0);
}

async function openExport(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.getByRole('button', { name: 'Settings' }).click();
  return page;
}

const captured = (worker: Worker): Promise<Captured[]> =>
  worker.evaluate(() => (globalThis as unknown as { captured: Captured[] }).captured);

test('exports all notebooks as one zip, revokes the URL and resets the reminder', async ({
  context,
  extensionId,
}) => {
  const worker = await readyWorker(context);
  const png = await seed(worker);
  const page = await openExport(context, extensionId);
  await expect(page.getByText('Last backup: Never')).toBeVisible();

  await page.getByRole('button', { name: 'Export now' }).click();
  await expect.poll(async () => (await captured(worker)).length).toBe(1);
  const [zip] = await captured(worker);
  expect(zip!.filename).toMatch(/^eazy-notes\/eazy-notes-all-\d{4}-\d{2}-\d{2}\.zip$/);

  const files = unzipSync(new Uint8Array(zip!.bytes));
  expect(Object.keys(files).sort()).toEqual(['images/shot.png', 'notes.md']);
  expect(Array.from(files['images/shot.png']!)).toEqual(png);
  const markdown = strFromU8(files['notes.md']!);
  expect(markdown).toContain('# Inbox');
  expect(markdown).toContain('# Side/Notes');
  expect(markdown).toContain('\\*star\\*');
  expect(markdown).toContain('[ok](https://example.com)');
  expect(markdown).not.toContain('javascript:');
  expect(markdown).toContain('![Screenshot](images/shot.png)');
  expect(markdown).toContain('<https://example.com/a>');

  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('lastExportAt')))
    .toEqual({ lastExportAt: expect.any(Number) });
  await expect(page.getByText('Last backup: today')).toBeVisible();
  await expect
    .poll(() =>
      worker.evaluate(
        (url) =>
          fetch(url).then(
            () => 'alive',
            () => 'revoked',
          ),
        zip!.url,
      ),
    )
    .toBe('revoked');
});

test('a one-notebook export holds only that notebook and leaves the reminder alone', async ({
  context,
  extensionId,
}) => {
  const worker = await readyWorker(context);
  await seed(worker);
  const page = await openExport(context, extensionId);
  await page.getByRole('combobox', { name: 'Export' }).selectOption({ label: 'Side/Notes' });
  await page.getByRole('button', { name: 'Export now' }).click();
  await expect.poll(async () => (await captured(worker)).length).toBe(1);
  const [zip] = await captured(worker);
  expect(zip!.filename).toMatch(/^eazy-notes\/eazy-notes-SideNotes-\d{4}-\d{2}-\d{2}\.zip$/);
  const files = unzipSync(new Uint8Array(zip!.bytes));
  const markdown = strFromU8(files['notes.md']!);
  expect(markdown).toContain('side note');
  expect(markdown).not.toContain('# Inbox');
  expect(Object.keys(files)).toEqual(['notes.md']);

  await expect
    .poll(() =>
      worker.evaluate(
        (url) =>
          fetch(url).then(
            () => 'alive',
            () => 'revoked',
          ),
        zip!.url,
      ),
    )
    .toBe('revoked');
  expect(await worker.evaluate(() => chrome.storage.local.get('lastExportAt'))).toEqual({});
  await expect(page.getByText('Last backup: Never')).toBeVisible();
});

test('highlights the reminder after 7 days in Settings and in the list banner', async ({
  context,
  extensionId,
}) => {
  const worker = await readyWorker(context);
  const page = await openExport(context, extensionId);
  const line = page.getByText(/^Last backup:/);
  await expect(line).toHaveClass(/due/);

  await worker.evaluate(() =>
    chrome.storage.local.set({ lastExportAt: Date.now() - 3 * 86_400_000 }),
  );
  await expect(line).toHaveText('Last backup: 3 days ago');
  await expect(line).not.toHaveClass(/due/);

  await worker.evaluate(() =>
    chrome.storage.local.set({ lastExportAt: Date.now() - 8 * 86_400_000 }),
  );
  await expect(line).toHaveClass(/due/);

  // Still shown in Settings while Google is connected.
  await worker.evaluate(() =>
    chrome.storage.local.set({ google: { status: 'connected', email: 'a@b.c' } }),
  );
  await expect(line).toBeVisible();
});

test('the note list shows the backup reminder only while Google is not connected', async ({
  context,
  extensionId,
}) => {
  const worker = await readyWorker(context);
  await seed(worker);
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  const banner = page.locator('.banner').filter({ hasText: 'Last backup: Never' });
  await expect(banner).toHaveClass(/due/);

  await banner.getByRole('button', { name: 'Export now' }).click();
  await expect.poll(async () => (await captured(worker)).length).toBe(1);
  await expect(page.locator('.banner').filter({ hasText: 'Last backup: today' })).not.toHaveClass(
    /due/,
  );

  await worker.evaluate(() =>
    chrome.storage.local.set({ google: { status: 'connected', email: 'a@b.c' } }),
  );
  await expect(page.locator('.banner')).toHaveCount(0);
});
