import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

// Settings and the delete confirmation (M-20, M-21, M-33).

/** Creates notebooks through the service worker, like the picker does, then opens Settings. */
async function openSettings(
  context: BrowserContext,
  extensionId: string,
  names: string[],
): Promise<Page> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  for (const name of names) {
    await page.evaluate(
      (n) => chrome.runtime.sendMessage({ type: 'createNotebook', name: n }),
      name,
    );
  }
  await page.getByRole('button', { name: 'Settings' }).click();
  return page;
}

test('renames a notebook and rejects a duplicate name', async ({ context, extensionId }) => {
  const page = await openSettings(context, extensionId, ['React', 'Vue']);
  const rows = page.locator('.rows').first().locator('li');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Inbox');
  await expect(rows.first().getByRole('button')).toHaveCount(0);

  await rows.filter({ hasText: 'Vue' }).getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Rename').fill('react');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'already exists' })).toBeVisible();

  await page.getByLabel('Rename').fill('Svelte');
  await page.keyboard.press('Enter');
  await expect(rows.filter({ hasText: 'Svelte' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'Vue' })).toHaveCount(0);
});

test('deletes a notebook only after confirming', async ({ context, extensionId }) => {
  const page = await openSettings(context, extensionId, ['React']);
  const rows = page.locator('.rows').first().locator('li');
  await rows.filter({ hasText: 'React' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Delete "React"?')).toBeVisible();

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows.filter({ hasText: 'React' })).toHaveCount(1);

  await rows.filter({ hasText: 'React' }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Notebooks' })).toBeVisible();
  await expect(rows.filter({ hasText: 'React' })).toHaveCount(0);
});

test('lists all four shortcuts and the About section', async ({ context, extensionId }) => {
  const page = await openSettings(context, extensionId, []);
  const shortcuts = page.locator('.rows').nth(1).locator('li');
  await expect(shortcuts).toHaveCount(4);
  await expect(shortcuts.filter({ hasText: 'Save selected text' })).toBeVisible();
  await expect(shortcuts.filter({ hasText: 'Open eazy-notes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change' })).toHaveCount(4);
  await expect(page.getByText('Uninstalling deletes local notes')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy debug info' })).toBeVisible();
});

test('puts focus back where the user was after rename, cancel and delete', async ({
  context,
  extensionId,
}) => {
  const page = await openSettings(context, extensionId, ['React', 'Vue']);
  const row = (name: string) => page.locator('.rows').first().locator('li', { hasText: name });

  await row('React').getByRole('button', { name: 'Rename' }).click();
  await page.keyboard.press('Escape');
  await expect(row('React').getByRole('button', { name: 'Rename' })).toBeFocused();

  await row('React').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(row('React').getByRole('button', { name: 'Delete' })).toBeFocused();

  await row('React').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(row('Vue').getByRole('button', { name: 'Rename' })).toBeFocused();

  await row('Vue').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Notebooks' })).toBeFocused();
});
