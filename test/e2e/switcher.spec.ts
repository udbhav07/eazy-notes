import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join, normalize, resolve } from 'node:path';
import { expect, test } from './fixtures.ts';

// Quick switcher (M-16, M-18). Headless key presses never reach chrome.commands and
// action.openPopup has no toolbar to open under, so the popup view is opened in a tab with
// the same popupIntent the hotkey sets, and the R-2 fallback is reached by making openPopup fail.

const PAGES_DIR = resolve(import.meta.dirname, 'fixtures/pages');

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
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  return worker;
}

function activeNotebookId(worker: Worker): Promise<unknown> {
  return worker.evaluate(
    async () => (await chrome.storage.local.get('activeNotebookId')).activeNotebookId,
  );
}

/** Opens popup.html in a tab; `intent` is what a hotkey would have left for it. */
async function openPopup(
  context: BrowserContext,
  worker: Worker,
  extensionId: string,
  intent?: 'switcher',
): Promise<Page> {
  if (intent) {
    await worker.evaluate(
      (view) => chrome.storage.session.set({ popupIntent: { view, at: Date.now() } }),
      intent,
    );
  }
  const page = await context.newPage();
  // A tab can't be closed by script like the real popup, so record the call instead.
  await page.addInitScript(() => {
    window.close = () => {
      (window as unknown as { closeCalled: boolean }).closeCalled = true;
    };
  });
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

const closeCalled = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as unknown as { closeCalled?: boolean }).closeCalled === true);

async function createNotebook(page: Page, name: string): Promise<string> {
  return page.evaluate(async (notebookName) => {
    const reply: { ok: boolean; data: { notebookId: string } } = await chrome.runtime.sendMessage({
      type: 'createNotebook',
      name: notebookName,
    });
    return reply.data.notebookId;
  }, name);
}

async function withReact(context: BrowserContext, worker: Worker, extensionId: string) {
  const setup = await openPopup(context, worker, extensionId);
  const reactId = await createNotebook(setup, 'React');
  await createNotebook(setup, 'Rust');
  await setup.close();
  return reactId;
}

test('journey 1: hotkey, type "rea", Enter makes React active and closes the popup', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const reactId = await withReact(context, worker, extensionId);
  const page = await openPopup(context, worker, extensionId, 'switcher');
  const search = page.getByRole('combobox', { name: 'Search notebooks' });
  await expect(search).toBeFocused();
  await page.keyboard.type('rea');
  await expect(page.getByRole('option')).toHaveText(['React']);
  await page.keyboard.press('Enter');
  await expect.poll(() => activeNotebookId(worker)).toBe(reactId);
  await expect.poll(() => closeCalled(page)).toBe(true);
});

test('creates a notebook from the switcher with the keyboard only', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const page = await openPopup(context, worker, extensionId, 'switcher');
  await expect(page.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('Go lang');
  await expect(page.getByRole('option')).toHaveText(['Create "Go lang"']);
  await page.keyboard.press('Enter');
  await expect.poll(() => closeCalled(page)).toBe(true);
  const stored = await worker.evaluate(async () => {
    const id = (await chrome.storage.local.get('activeNotebookId')).activeNotebookId as string;
    return id;
  });
  expect(stored).not.toBe('inbox');
});

test('shows a name error inline and keeps the switcher open', async ({ context, extensionId }) => {
  const worker = await serviceWorker(context);
  const page = await openPopup(context, worker, extensionId, 'switcher');
  await expect(page.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('Go ');
  await expect(page.getByRole('option')).toHaveText(['Create "Go "']);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Remove spaces at the start or end');
  expect(await closeCalled(page)).toBe(false);
});

test('Esc closes the switcher without changing the active notebook', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const page = await openPopup(context, worker, extensionId, 'switcher');
  await expect(page.getByRole('combobox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect.poll(() => closeCalled(page)).toBe(true);
  expect(await activeNotebookId(worker)).toBe('inbox');
});

test('ArrowDown then Enter picks the second most recently used notebook', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const reactId = await withReact(context, worker, extensionId);
  // Rust was created last, so it is first; React is second.
  const page = await openPopup(context, worker, extensionId, 'switcher');
  await expect(page.getByRole('option').first()).toHaveText('Rust');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => activeNotebookId(worker)).toBe(reactId);
});

test('the header dropdown returns to the list after a pick', async ({ context, extensionId }) => {
  const worker = await serviceWorker(context);
  const reactId = await withReact(context, worker, extensionId);
  const page = await openPopup(context, worker, extensionId);
  await page.getByRole('button', { name: 'Current notebook Inbox' }).click();
  await expect(page.getByRole('combobox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Search notes')).toBeVisible();

  await page.getByRole('button', { name: 'Current notebook Inbox' }).click();
  await expect(page.getByRole('combobox')).toBeFocused();
  // Inbox, Rust, React and "New notebook…".
  await expect(page.getByRole('option')).toHaveCount(4);
  await page.keyboard.type('rea');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Search notes')).toBeVisible();
  await expect(page.locator('.notebook-button')).toHaveText('React');
  expect(await activeNotebookId(worker)).toBe(reactId);
  expect(await closeCalled(page)).toBe(false);
});

test('the dropdown creates a notebook through "New notebook…"', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const page = await openPopup(context, worker, extensionId);
  await page.getByRole('button', { name: 'Current notebook Inbox' }).click();
  await page.getByRole('option', { name: 'New notebook…' }).click();
  await expect(page.getByRole('combobox', { name: 'New notebook…' })).toBeFocused();
  await page.keyboard.type('Rust');
  await page.keyboard.press('Enter');
  await expect(page.locator('.notebook-button')).toHaveText('Rust');
});

test('the + button creates a notebook inline and makes it current', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const page = await openPopup(context, worker, extensionId);
  await page.getByRole('button', { name: 'New notebook' }).click();
  await expect(page.getByLabel('New notebook name')).toBeFocused();
  await page.keyboard.type('Go');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('.notebook-button')).toHaveText('Go');
  await expect(page.getByLabel('New notebook name')).toBeHidden();
  await expect(page.getByRole('button', { name: 'New notebook' })).toBeFocused();
});

test('an open popup answers the SW, so no second switcher is drawn in the page', async ({
  context,
  extensionId,
}) => {
  const worker = await serviceWorker(context);
  const popup = await openPopup(context, worker, extensionId);
  await expect(popup.getByLabel('Search notes')).toBeVisible();
  const page = await context.newPage();
  await page.goto(`${origin}/normal.html`);
  // A popup in a tab isn't a POPUP context, so pretend Chrome reports one.
  const reply = await worker.evaluate(async (): Promise<unknown> => {
    chrome.runtime.getContexts = () => Promise.resolve([{}] as chrome.runtime.ExtensionContext[]);
    chrome.action.openPopup = () => Promise.reject(new Error('already open'));
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    type Dispatchable = { dispatch(command: string, tab?: chrome.tabs.Tab): void };
    (chrome.commands.onCommand as unknown as Dispatchable).dispatch('switch-notebook', tab);
    const answer: unknown = await chrome.runtime.sendMessage({ show: 'switcher' });
    return answer;
  });
  expect(reply).toEqual({ ok: true });
  await expect(popup.getByRole('combobox', { name: 'Search notebooks' })).toBeFocused();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.querySelector('eazy-notes-switcher'))).toBeNull();
});

test('the picker has no accessibility violations', async ({ context, extensionId }) => {
  const worker = await serviceWorker(context);
  await withReact(context, worker, extensionId);
  const page = await openPopup(context, worker, extensionId, 'switcher');
  await expect(page.getByRole('option').first()).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test.describe('when Chrome refuses to open the popup (R-2)', () => {
  /** Grants activeTab through the toolbar action, as pressing the shortcut does. */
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

  async function pressSwitch(worker: Worker): Promise<void> {
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab) throw new Error('No active tab');
      chrome.action.openPopup = () => Promise.reject(new Error('openPopup refused'));
      type Dispatchable = { dispatch(command: string, tab: chrome.tabs.Tab): void };
      (chrome.commands.onCommand as unknown as Dispatchable).dispatch('switch-notebook', tab);
    });
  }

  test('draws the in-page switcher, keeps the selection, and toasts the new notebook', async ({
    context,
    extensionId,
  }) => {
    const worker = await serviceWorker(context);
    const reactId = await withReact(context, worker, extensionId);
    const page = await context.newPage();
    await page.goto(`${origin}/normal.html`);
    await page.locator('#formatted').selectText();
    const selected = await page.evaluate(() => getSelection()?.toString() ?? '');
    await grantActiveTab(context, page, extensionId);
    await pressSwitch(worker);
    // The shadow root is closed, so keys go to the focused field like a user's.
    await expect
      .poll(() => page.evaluate(() => document.querySelector('eazy-notes-switcher') !== null))
      .toBe(true);
    await page.keyboard.type('rea');
    await page.keyboard.press('Enter');
    await expect.poll(() => activeNotebookId(worker)).toBe(reactId);
    await expect
      .poll(() =>
        worker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          const [injection] = await chrome.scripting.executeScript({
            target: { tabId: tab?.id ?? 0 },
            func: () => globalThis.eazyNotesToast?.lines ?? null,
          });
          return injection?.result ?? null;
        }),
      )
      .toEqual(['Now saving to React']);
    expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe(selected);
    expect(await page.evaluate(() => document.querySelector('eazy-notes-switcher'))).toBeNull();
  });

  test('keeps the pick when the service worker stops while the switcher waits', async ({
    context,
    extensionId,
  }) => {
    // Documents an accepted limit: the executeScript call that awaits the pick lives only in the
    // worker's memory, so a forced stop (a crash or an extension update) drops the pick. The
    // keep-alive pings prevent the idle stop, but they can't survive this CDP stop.
    test.fail();
    const worker = await serviceWorker(context);
    const reactId = await withReact(context, worker, extensionId);
    const page = await context.newPage();
    await page.goto(`${origin}/normal.html`);
    await grantActiveTab(context, page, extensionId);
    await pressSwitch(worker);
    await expect
      .poll(() => page.evaluate(() => document.querySelector('eazy-notes-switcher') !== null))
      .toBe(true);
    // Chrome's idle timeout is ~30 s, so stop the worker through the ServiceWorker domain.
    const cdp = await context.newCDPSession(page);
    let status = '';
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      for (const v of versions) if (v.scriptURL.includes(extensionId)) status = v.runningStatus;
    });
    await cdp.send('ServiceWorker.enable');
    await expect.poll(() => status).toBe('running');
    await cdp.send('ServiceWorker.stopWorker', { versionId: '0' });
    await expect.poll(() => status).toBe('stopped');
    await page.keyboard.type('rea');
    await page.keyboard.press('Enter');
    // The page side is done either way; read the result from an extension page (wakes the SW).
    await expect(page.locator('eazy-notes-switcher')).toHaveCount(0);
    const reader = await context.newPage();
    await reader.goto(`chrome-extension://${extensionId}/popup.html`);
    const active = () =>
      reader.evaluate(
        async () => (await chrome.storage.local.get('activeNotebookId')).activeNotebookId,
      );
    await expect.poll(active).toBe(reactId);
  });

  test('shows "!" on the icon where nothing can be drawn', async ({ context, extensionId }) => {
    const worker = await serviceWorker(context);
    const page = await context.newPage();
    await page.goto('chrome://version');
    await pressSwitch(worker);
    await expect
      .poll(() =>
        worker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          return chrome.action.getBadgeText({ tabId: tab?.id ?? 0 });
        }),
      )
      .toBe('!');
    void extensionId;
  });
});
