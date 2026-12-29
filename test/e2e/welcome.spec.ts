import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures.ts';

// Welcome page (M-48): opened by onInstalled on install, with every element present.

test('opens on install and shows every element', async ({ context, extensionId }) => {
  const url = `chrome-extension://${extensionId}/welcome.html`;
  const page =
    context.pages().find((open) => open.url() === url) ??
    (await context.waitForEvent('page', { predicate: (open) => open.url() === url }));

  await expect(page.getByRole('heading', { name: 'eazy-notes', level: 1 })).toBeVisible();
  const shortcuts = page.locator('#shortcuts li');
  await expect(shortcuts).toHaveCount(3);
  await expect(shortcuts.filter({ hasText: 'Save selected text' })).toBeVisible();
  await expect(shortcuts.filter({ hasText: 'Take a screenshot' })).toBeVisible();
  await expect(shortcuts.filter({ hasText: 'Switch notebook' })).toBeVisible();
  await expect(shortcuts.locator('kbd')).toHaveText([
    /Ctrl\+Shift\+X/,
    /Ctrl\+Shift\+S/,
    /Ctrl\+Shift\+Y/,
  ]);
  await expect(page.getByText('Pin eazy-notes to the toolbar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change shortcuts' })).toBeVisible();
  await expect(page.getByText('Every save goes to the active notebook')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect' })).toBeVisible();
  await expect(page.getByRole('switch')).toBeVisible();
  await expect(page.getByText('Uninstalling deletes local notes')).toBeVisible();

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
