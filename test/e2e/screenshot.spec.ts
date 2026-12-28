import type { BrowserContext, Page, Worker } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { Note } from '../../src/shared/types.ts';
import { expect, test } from './fixtures.ts';

// Screenshot flow (Architecture §6.3, §13 Screenshot accuracy). Like save.spec.ts, activeTab is
// granted through the toolbar action and the real onCommand event is dispatched in the worker.

// A red block on blue, at whole-pixel positions that stay whole at 150%.
const PAGE = `<!doctype html><title>Shot</title>
<body style="margin:0;background:#00f;height:2000px">
<div id="block" style="position:absolute;left:100px;top:100px;width:200px;height:150px;background:#f00"></div>
<p id="text" style="position:absolute;left:400px;top:100px;margin:0">unchanged</p></body>`;
const BLOCK = { x: 100, y: 100, width: 200, height: 150 };

let server: Server;
let origin: string;

test.beforeAll(async () => {
  server = createServer((_request, response) =>
    response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE),
  );
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Server has no port');
  origin = `http://127.0.0.1:${address.port}/`;
});

test.afterAll(async () => {
  await new Promise((done) => server.close(done));
});

async function serviceWorker(context: BrowserContext): Promise<Worker> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  return worker;
}

async function grantActiveTab(context: BrowserContext, page: Page, extensionId: string) {
  const browser = context.browser();
  if (!browser) throw new Error('No browser');
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = (await cdp.send('Target.getTargets', {
    filter: [{ type: 'tab' }],
  })) as { targetInfos: { targetId: string; url: string }[] };
  const target = targetInfos.find((info) => info.url === page.url());
  if (!target) throw new Error(`No tab target for ${page.url()}`);
  await (cdp.send as (method: string, params: object) => Promise<unknown>)(
    'Extensions.triggerAction',
    { id: extensionId, targetId: target.targetId },
  );
  await cdp.detach();
}

/** Grants activeTab and fires the screenshot command; the overlay then waits for a drag. */
async function pressScreenshot(
  context: BrowserContext,
  worker: Worker,
  page: Page,
  extensionId: string,
) {
  await grantActiveTab(context, page, extensionId);
  await worker.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (!tab) throw new Error(`No tab for ${url}`);
    type Dispatchable = { dispatch(command: string, tab: chrome.tabs.Tab): void };
    (chrome.commands.onCommand as unknown as Dispatchable).dispatch('screenshot', tab);
  }, page.url());
  await expect(page.locator('eazy-notes-overlay')).toBeAttached();
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
}

function notes(worker: Worker): Promise<Note[]> {
  return worker.evaluate(
    () =>
      new Promise<Note[]>((done, fail) => {
        const open = indexedDB.open('eazy-notes');
        open.onerror = () => fail(open.error ?? new Error('IndexedDB open failed'));
        open.onsuccess = () => {
          const request = open.result.transaction('notes').objectStore('notes').getAll();
          request.onsuccess = () => {
            open.result.close();
            done(request.result as Note[]);
          };
        };
      }),
  );
}

/** Size of the stored image and how many of its pixels are not pure red. */
function storedImage(worker: Worker, noteId: string) {
  return worker.evaluate(
    (id) =>
      new Promise<{ width: number; height: number; notRed: number }>((done, fail) => {
        const open = indexedDB.open('eazy-notes');
        open.onerror = () => fail(open.error ?? new Error('IndexedDB open failed'));
        open.onsuccess = () => {
          const request = open.result.transaction('images').objectStore('images').get(id);
          request.onsuccess = async () => {
            open.result.close();
            const bitmap = await createImageBitmap((request.result as { blob: Blob }).blob);
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const context = canvas.getContext('2d');
            if (!context) return fail(new Error('No 2d context'));
            context.drawImage(bitmap, 0, 0);
            const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
            let notRed = 0;
            for (let i = 0; i < data.length; i += 4) {
              if (data[i] !== 255 || data[i + 1] !== 0 || data[i + 2] !== 0) notRed++;
            }
            done({ width: bitmap.width, height: bitmap.height, notRed });
          };
        };
      }),
    noteId,
  );
}

/** Page zoom (not display scaling): innerWidth shrinks while the captured bitmap stays device-sized. */
async function setZoom(worker: Worker, page: Page, zoom: number) {
  await worker.evaluate(
    async ({ url, factor }) => {
      const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
      if (tab?.id === undefined) throw new Error(`No tab for ${url}`);
      await chrome.tabs.setZoom(tab.id, factor);
    },
    { url: page.url(), factor: zoom },
  );
  await expect.poll(() => page.evaluate(() => window.devicePixelRatio)).toBe(zoom);
}

for (const scale of [1, 1.5]) {
  test(`crops the dragged block pixel-exact at ${scale * 100}% with no dimming`, async ({
    context,
    extensionId,
  }) => {
    const worker = await serviceWorker(context);
    const page = await context.newPage();
    await page.goto(origin);
    await grantActiveTab(context, page, extensionId);
    await setZoom(worker, page, scale);
    await pressScreenshot(context, worker, page, extensionId);
    await drag(page, [BLOCK.x, BLOCK.y], [BLOCK.x + BLOCK.width, BLOCK.y + BLOCK.height]);

    await expect.poll(() => notes(worker)).toHaveLength(1);
    const [note] = await notes(worker);
    expect(note).toMatchObject({ type: 'image', notebookId: 'inbox', imageWidthCss: BLOCK.width });
    expect(await storedImage(worker, note?.id ?? '')).toEqual({
      width: BLOCK.width * scale,
      height: BLOCK.height * scale,
      notRed: 0,
    });
    await expect(page.locator('eazy-notes-overlay')).toHaveCount(0);
  });
}

test('Esc cancels silently and leaves the page as it was', async ({ context, extensionId }) => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.goto(origin);
  const before = await page.content();

  await pressScreenshot(context, worker, page, extensionId);
  await page.keyboard.press('Escape');

  await expect(page.locator('eazy-notes-overlay')).toHaveCount(0);
  await expect(page.locator('eazy-notes-toast')).toHaveCount(0);
  expect(await notes(worker)).toEqual([]);
  expect(await page.content()).toBe(before);
});

test('a drag under 5x5 px cancels silently', async ({ context, extensionId }) => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.goto(origin);
  const before = await page.content();

  await pressScreenshot(context, worker, page, extensionId);
  await drag(page, [200, 200], [203, 300]);

  await expect(page.locator('eazy-notes-overlay')).toHaveCount(0);
  await expect(page.locator('eazy-notes-toast')).toHaveCount(0);
  expect(await notes(worker)).toEqual([]);
  expect(await page.content()).toBe(before);
});

test('the wheel does not scroll the page while the overlay is up', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.goto(origin);

  await pressScreenshot(context, worker, page, extensionId);
  await page.mouse.move(500, 300);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(300);

  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press('Escape');
});

test('a second screenshot press does not stack a second layer', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.goto(origin);

  await pressScreenshot(context, worker, page, extensionId);
  await pressScreenshot(context, worker, page, extensionId);

  await expect(page.locator('eazy-notes-overlay')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('eazy-notes-overlay')).toHaveCount(0);
});

test('Esc cancels even when focus was inside an iframe', async ({ context, extensionId }) => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.goto(origin);
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.srcdoc = '<input id="field">';
    frame.style.cssText = 'position:absolute;left:400px;top:300px';
    document.body.append(frame);
  });
  await page.frameLocator('iframe').locator('#field').focus();

  await pressScreenshot(context, worker, page, extensionId);
  await page.keyboard.press('Escape');

  await expect(page.locator('eazy-notes-overlay')).toHaveCount(0);
  expect(await notes(worker)).toEqual([]);
});

test('stops blocking keys when the page removes the overlay itself', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.goto(origin);
  const reached = page.evaluate(
    () => new Promise<string>((done) => addEventListener('keydown', (e) => done(e.key))),
  );

  await pressScreenshot(context, worker, page, extensionId);
  await page.evaluate(() => document.querySelector('eazy-notes-overlay')?.remove());
  await page.keyboard.press('a');

  expect(await reached).toBe('a');
});
