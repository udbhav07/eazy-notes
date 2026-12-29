import type { BrowserContext, Page, Worker } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join, normalize, resolve } from 'node:path';
import type { Note, QueueOp } from '../../src/shared/types.ts';
import { expect, test } from './fixtures.ts';

// Save-text flow (Architecture §6.1, §15.3). Headless key presses never reach chrome.commands,
// so each save grants activeTab through the toolbar action (CDP Extensions.triggerAction) and
// dispatches the real onCommand event in the worker: index.ts → commands.ts → save.ts.

const PAGES_DIR = resolve(import.meta.dirname, 'fixtures/pages');
// A fresh profile has no Google account connected.
const ADDED_TO_INBOX =
  'Added to Inbox notes. Saving to Google Docs is queued up. Please connect your Google account.';
const NOTHING_SELECTED = 'Nothing selected. Highlight some text first, then press the shortcut.';

let server: Server;
let origin: string;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const path = normalize(join(PAGES_DIR, new URL(request.url ?? '/', 'http://x').pathname));
    if (!path.startsWith(PAGES_DIR)) return void response.writeHead(404).end();
    readFile(path).then(
      (body) => response.writeHead(200, { 'content-type': 'text/html' }).end(body),
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Server has no port');
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise((done) => server.close(done));
});

async function serviceWorker(context: BrowserContext): Promise<Worker> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  // onInstalled creates Inbox; saving before that would find no notebook.
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({
      activeNotebookId: 'inbox',
    });
  return worker;
}

async function openPage(context: BrowserContext, name: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${origin}/${name}`);
  return page;
}

/** Clicks the toolbar action for `page`'s tab, which grants activeTab like the shortcut does. */
async function grantActiveTab(context: BrowserContext, page: Page, extensionId: string) {
  const browser = context.browser();
  if (!browser) throw new Error('No browser');
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = (await cdp.send('Target.getTargets', {
    filter: [{ type: 'tab' }],
  })) as { targetInfos: { targetId: string; url: string }[] };
  const target = targetInfos.find((info) => info.url === page.url());
  if (!target) throw new Error(`No tab target for ${page.url()}`);
  // Not in Playwright's protocol types yet.
  await (cdp.send as (method: string, params: object) => Promise<unknown>)(
    'Extensions.triggerAction',
    { id: extensionId, targetId: target.targetId },
  );
  await cdp.detach();
}

function tabIdOf(worker: Worker, url: string): Promise<number> {
  return worker.evaluate(async (pageUrl) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === pageUrl);
    if (tab?.id === undefined) throw new Error(`No tab for ${pageUrl}`);
    return tab.id;
  }, url);
}

/** Fires the save shortcut's command for the tab, as Chrome does on Ctrl+Shift+X. */
function pressSave(worker: Worker, tabId: number): Promise<void> {
  return worker.evaluate(async (id) => {
    const tab = await chrome.tabs.get(id);
    type Dispatchable = { dispatch(command: string, tab: chrome.tabs.Tab): void };
    (chrome.commands.onCommand as unknown as Dispatchable).dispatch('save-selection', tab);
  }, tabId);
}

async function save(context: BrowserContext, worker: Worker, page: Page, extensionId: string) {
  await grantActiveTab(context, page, extensionId);
  const tabId = await tabIdOf(worker, page.url());
  await pressSave(worker, tabId);
  return tabId;
}

/** The toast's lines, read from the extension's isolated world (its shadow root is closed). */
function toastLines(worker: Worker, tabId: number): Promise<string[] | null> {
  return worker.evaluate(async (id) => {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => globalThis.eazyNotesToast?.lines ?? null,
    });
    return injection?.result ?? null;
  }, tabId);
}

function readStore<T>(worker: Worker, store: 'notes' | 'queue'): Promise<T[]> {
  return worker.evaluate(
    (name) =>
      new Promise<T[]>((done, fail) => {
        const open = indexedDB.open('eazy-notes');
        open.onerror = () => fail(open.error ?? new Error('IndexedDB open failed'));
        open.onsuccess = () => {
          const request = open.result.transaction(name).objectStore(name).getAll();
          request.onerror = () => fail(request.error ?? new Error('IndexedDB read failed'));
          request.onsuccess = () => {
            open.result.close();
            done(request.result as T[]);
          };
        };
      }),
    store,
  );
}

test.describe('save selected text', () => {
  test('saves a normal page selection with formatting and toasts', async ({
    context,
    extensionId,
  }) => {
    const worker = await serviceWorker(context);
    const page = await openPage(context, 'normal.html');
    await page.locator('#formatted').selectText();

    const tabId = await save(context, worker, page, extensionId);

    await expect.poll(() => toastLines(worker, tabId)).toEqual([ADDED_TO_INBOX]);
    await expect(page.locator('eazy-notes-toast')).toBeAttached();
    const [note] = await readStore<Note>(worker, 'notes');
    expect(note).toMatchObject({
      notebookId: 'inbox',
      type: 'text',
      plain: 'Some bold, italic and a link.',
      title: 'Normal page',
      url: page.url(),
      sync: 'pending',
    });
    expect(note?.markdown).toContain('**bold**');
    expect(note?.markdown).toContain('[link](https://example.com/)');
    expect(await readStore<QueueOp>(worker, 'queue')).toMatchObject([
      { kind: 'append', noteId: note?.id, status: 'ready' },
    ]);
  });

  test('saves text selected inside a text box', async ({ context, extensionId }) => {
    const worker = await serviceWorker(context);
    const page = await openPage(context, 'textbox.html');
    await page.locator('#textarea').selectText();

    const tabId = await save(context, worker, page, extensionId);

    await expect.poll(() => toastLines(worker, tabId)).toEqual([ADDED_TO_INBOX]);
    const [note] = await readStore<Note>(worker, 'notes');
    expect(note?.plain).toBe('first line\nsecond line');
    expect(note).not.toHaveProperty('markdown');
  });

  test('says "Nothing selected" for a whitespace-only selection', async ({
    context,
    extensionId,
  }) => {
    const worker = await serviceWorker(context);
    const page = await openPage(context, 'normal.html');
    await page.locator('#whitespace').selectText();

    const tabId = await save(context, worker, page, extensionId);

    await expect.poll(() => toastLines(worker, tabId)).toEqual([NOTHING_SELECTED]);
    expect(await readStore<Note>(worker, 'notes')).toEqual([]);
  });

  for (const field of ['#password', '#new-password', '#otp']) {
    test(`never reads the password field ${field}`, async ({ context, extensionId }) => {
      const worker = await serviceWorker(context);
      const page = await openPage(context, 'password.html');
      await page.locator(field).selectText();

      const tabId = await save(context, worker, page, extensionId);

      await expect.poll(() => toastLines(worker, tabId)).toEqual([NOTHING_SELECTED]);
      expect(await readStore<Note>(worker, 'notes')).toEqual([]);
    });
  }

  test('saves a selection inside a same-origin iframe', async ({ context, extensionId }) => {
    const worker = await serviceWorker(context);
    const page = await openPage(context, 'iframe.html');
    await page.frameLocator('#child').locator('#inner').selectText();

    const tabId = await save(context, worker, page, extensionId);

    await expect.poll(() => toastLines(worker, tabId)).toEqual([ADDED_TO_INBOX]);
    const [note] = await readStore<Note>(worker, 'notes');
    expect(note).toMatchObject({
      plain: 'Text inside the same-origin frame.',
      title: 'Iframe page',
    });
    expect(note?.markdown).toContain('**same-origin**');
  });

  test('shows the toast on a strict-CSP page', async ({ context, extensionId }) => {
    const worker = await serviceWorker(context);
    const page = await openPage(context, 'strict-csp.html');
    await page.locator('#text').selectText();

    const tabId = await save(context, worker, page, extensionId);

    await expect.poll(() => toastLines(worker, tabId)).toEqual([ADDED_TO_INBOX]);
    await expect(page.locator('eazy-notes-toast')).toBeAttached();
    expect(await readStore<Note>(worker, 'notes')).toHaveLength(1);
  });

  test('shows "!" on chrome:// pages and leaves the clipboard untouched', async ({
    context,
    extensionId,
  }) => {
    const worker = await serviceWorker(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const page = await openPage(context, 'normal.html');
    await page.evaluate(() => navigator.clipboard.writeText('clipboard before'));
    await grantActiveTab(context, page, extensionId);
    const tabId = await tabIdOf(worker, page.url());
    await page.goto('chrome://version');

    await pressSave(worker, tabId);

    await expect
      .poll(() => worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId))
      .toBe('!');
    expect(await readStore<Note>(worker, 'notes')).toEqual([]);
    await page.goto(`${origin}/normal.html`);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('clipboard before');
  });
});
