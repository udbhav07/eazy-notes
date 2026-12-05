import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures.ts';

const MANIFEST_PATH = resolve(import.meta.dirname, '../../src/manifest.base.json');
const { version } = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as { version: string };

test('popup shows the extension version from the service worker', async ({ page, extensionId }) => {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByRole('status')).toHaveText(`eazy-notes v${version}`);
});
