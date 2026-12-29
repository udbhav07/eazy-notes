import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { seedNotes } from '../fixtures/seed.ts';
import { expect, test } from './fixtures.ts';

// Axe scan of every popup view and the welcome page, light and dark (PRD Accessibility, §15.3).

const THEMES = ['light', 'dark'] as const;

async function readyWorker(context: BrowserContext): Promise<Worker> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  return worker;
}

async function openPopup(context: BrowserContext, extensionId: string): Promise<Page> {
  await readyWorker(context);
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

async function expectNoViolations(page: Page) {
  for (const scheme of THEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations, `${scheme} theme`).toEqual([]);
  }
}

test('the list view has no axe violations', async ({ context, extensionId }) => {
  const worker = await readyWorker(context);
  await seedNotes(worker, { texts: 3, images: 2 });
  await worker.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('eazy-notes');
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const tx = open.result.transaction('notes', 'readwrite');
          rows.forEach((row) => tx.objectStore('notes').put(row));
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error ?? new Error('write failed'));
        };
      }),
    [
      { sync: 'pending' as const, id: 'waiting' },
      { sync: 'failed' as const, syncReason: 'google-doc-too-big', id: 'failed' },
    ].map((extra, index) => ({
      notebookId: 'inbox',
      type: 'text',
      plain: `Note ${extra.id}`,
      title: `Page ${extra.id}`,
      url: 'https://example.com/x',
      createdAt: 1_800_000_000_000 + index,
      ...extra,
    })),
  );
  const page = await openPopup(context, extensionId);
  await expect(page.locator('.note')).toHaveCount(7);
  await expectNoViolations(page);
});

test('the notebook picker has no axe violations', async ({ context, extensionId }) => {
  const page = await openPopup(context, extensionId);
  await page.locator('.notebook-button').click();
  await expect(page.getByRole('combobox', { name: 'Search notebooks' })).toBeVisible();
  await expectNoViolations(page);
});

test('the settings view has no axe violations', async ({ context, extensionId }) => {
  const page = await openPopup(context, extensionId);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Notebooks' })).toBeVisible();
  await expectNoViolations(page);
});

test('the grant view has no axe violations', async ({ context, extensionId }) => {
  const page = await openPopup(context, extensionId);
  await page.evaluate(async () => {
    const at = Date.now();
    const tabId = (await chrome.tabs.getCurrent())?.id ?? 0;
    await chrome.storage.session.set({
      pendingSave: { tabId, frameId: 0, mode: 'B', at },
      popupIntent: { view: 'grant', at },
    });
  });
  await page.reload();
  await expect(page.getByText('reads the text you copy')).toBeVisible();
  await expectNoViolations(page);
});

test('the delete-notebook confirm view has no axe violations', async ({ context, extensionId }) => {
  const page = await openPopup(context, extensionId);
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'createNotebook', name: 'React' }));
  await page.getByRole('button', { name: 'Settings' }).click();
  await page
    .locator('.rows')
    .first()
    .locator('li', { hasText: 'React' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  await expectNoViolations(page);
});

test('the welcome page has no axe violations', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/welcome.html`);
  await expect(page.getByRole('heading', { name: 'eazy-notes', level: 1 })).toBeVisible();
  await expectNoViolations(page);
});
