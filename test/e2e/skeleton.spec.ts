import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures.ts';

const MANIFEST_PATH = resolve(import.meta.dirname, '../../src/manifest.base.json');
const { version } = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as { version: string };

test('popup credits the developer and Settings shows the version', async ({
  page,
  extensionId,
}) => {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.locator('#credit')).toHaveText('Eazy Notes developed by Udbhav Sai K');
  await expect(page.getByRole('link', { name: 'Udbhav Sai K' })).toHaveAttribute(
    'href',
    'https://udbhavsai.com',
  );
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.locator('.version')).toHaveText(`Version ${version}`);
});
