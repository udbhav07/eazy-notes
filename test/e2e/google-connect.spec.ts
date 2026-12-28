import type { BrowserContext, Page } from '@playwright/test';
import { createGoogleFake, type GoogleFake } from '../fakes/googleFake.ts';
import { expect, test } from './fixtures.ts';

// Connect and disconnect through Settings (M-33, M-36, M-45); Google is the in-memory fake.

/** Serves every Google URL from the fake, and gives the SW a `chrome.identity` that hands out the fake's token. */
async function connectFake(context: BrowserContext, fake: GoogleFake): Promise<void> {
  await context.route(/^https:\/\/(www|docs|oauth2)\.googleapis\.com\//, async (route) => {
    const request = route.request();
    const reply = await fake.fetch(request.url(), {
      method: request.method(),
      headers: request.headers(),
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: reply.status,
      headers: Object.fromEntries(reply.headers),
      body: await reply.text(),
    });
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await worker.evaluate(
    ({ token, scope }) => {
      const identity = chrome.identity as unknown as Record<string, unknown>;
      identity.getAuthToken = () => Promise.resolve({ token, grantedScopes: [scope] });
      identity.removeCachedAuthToken = () => Promise.resolve();
      identity.clearAllCachedAuthTokens = () => Promise.resolve();
    },
    { token: fake.token, scope: 'https://www.googleapis.com/auth/drive.file' },
  );
}

async function openGoogleSettings(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.getByRole('button', { name: 'Settings' }).click();
  return page;
}

test('connects to Google, shows the account and folder link, then disconnects', async ({
  context,
  extensionId,
}) => {
  const fake = createGoogleFake();
  await connectFake(context, fake);
  const page = await openGoogleSettings(context, extensionId);

  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('user@example.com')).toBeVisible();
  const link = page.getByRole('link', { name: 'Open Drive folder' });
  await expect(link).toHaveAttribute('href', /drive\.google\.com\/drive\/folders\/.+/);
  expect([...fake.files.values()].map((f) => f.name)).toContain('eazy-notes');

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await expect(page.getByText('user@example.com')).toHaveCount(0);
  expect(fake.revoked).toBe(true);
});
