import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

// Clipboard permission switch and grant view (M-08, M-33, §8.3). Chrome's permission prompt can't
// be clicked in headless mode, so each test replaces chrome.permissions.request/remove in the
// popup page and checks what the popup asks for and what it records. The §8.3 branches in the
// service worker are covered in test/integration/grant.test.ts.

async function openPopup(context: BrowserContext, extensionId: string): Promise<Page> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

test('the Settings switch asks for the permission, then removes it', async ({
  context,
  extensionId,
}) => {
  const page = await openPopup(context, extensionId);
  await page.evaluate(() => {
    const held = { value: false };
    const calls: string[] = [];
    Object.assign(globalThis, { permissionCalls: calls });
    chrome.permissions.request = () => {
      calls.push('request');
      held.value = true;
      return Promise.resolve(true);
    };
    chrome.permissions.remove = () => {
      calls.push('remove');
      held.value = false;
      return Promise.resolve(true);
    };
    chrome.permissions.contains = () => Promise.resolve(held.value);
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  const fallback = page.getByRole('switch', {
    name: 'Make the shortcut work in PDFs and Google Docs',
  });
  await expect(fallback).not.toBeChecked();

  await fallback.check();
  await expect(fallback).toBeChecked();
  await fallback.uncheck();
  await expect(fallback).not.toBeChecked();
  expect(
    await page.evaluate(() => (globalThis as { permissionCalls?: string[] }).permissionCalls),
  ).toEqual(['request', 'remove']);
});

test('Not now in the grant view clears the pending save', async ({ context, extensionId }) => {
  const page = await openPopup(context, extensionId);
  const worker = context.serviceWorkers()[0];
  if (!worker) throw new Error('No service worker');
  const tabId = await page.evaluate(async () => (await chrome.tabs.getCurrent())?.id ?? 0);
  await page.evaluate(async (id) => {
    const at = Date.now();
    await chrome.storage.session.set({
      pendingSave: { tabId: id, frameId: 0, mode: 'B', at },
      popupIntent: { view: 'grant', at },
    });
  }, tabId);
  await page.reload();
  await expect(page.getByText('reads the text you copy')).toBeVisible();
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.session.get('pendingSave')))
    .toEqual({});
});
