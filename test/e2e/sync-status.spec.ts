import type { BrowserContext, Page, Worker } from '@playwright/test';
import { createGoogleFake, type GoogleFake } from '../fakes/googleFake.ts';
import type { Note } from '../../src/shared/types.ts';
import { expect, test } from './fixtures.ts';

// Sync status in the popup (M-29, M-30, M-42, M-44, M-46, M-47); Google is the in-memory fake.

const T0 = 1_700_000_000_000;

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    notebookId: 'inbox',
    type: 'text',
    plain: `text ${id}`,
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    createdAt: T0,
    sync: 'pending',
    ...overrides,
  };
}

/** Requests wait here, so a test can look at the ⏳ state before Google answers. */
let gate: Promise<void> = Promise.resolve();
function holdGoogle(): () => void {
  let release: () => void = () => undefined;
  gate = new Promise<void>((resolve) => (release = resolve));
  return release;
}

/** Serves every Google URL from the fake, and gives the SW a `chrome.identity` that hands out the fake's token. */
async function useFake(context: BrowserContext, fake: GoogleFake): Promise<Worker> {
  await context.route(/^https:\/\/(www|docs|oauth2)\.googleapis\.com\//, async (route) => {
    await gate;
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
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  await worker.evaluate(
    ({ token, scope }) => {
      const identity = chrome.identity as unknown as Record<string, unknown>;
      identity.getAuthToken = () => Promise.resolve({ token, grantedScopes: [scope] });
      identity.removeCachedAuthToken = () => Promise.resolve();
      identity.clearAllCachedAuthTokens = () => Promise.resolve();
    },
    { token: fake.token, scope: 'https://www.googleapis.com/auth/drive.file' },
  );
  return worker;
}

/** Writes a note and, if asked, its ready append op, then tells open popups like the SW does. */
async function seed(worker: Worker, row: Note, withOp: boolean): Promise<void> {
  await worker.evaluate(
    async (args) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('eazy-notes');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['notes', 'queue'], 'readwrite');
        tx.objectStore('notes').put(args.row);
        if (args.withOp) {
          tx.objectStore('queue').add({
            kind: 'append',
            noteId: args.row.id,
            status: 'ready',
            attempts: 0,
            kills: 0,
            nextAt: 0,
          });
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('write failed'));
      });
      db.close();
      const channel = new BroadcastChannel('db');
      channel.postMessage({ changed: [args.row.id] });
      channel.close();
    },
    { row, withOp },
  );
}

async function openPopup(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

test('a waiting note shows Not connected, then syncs after Connect', async ({
  context,
  extensionId,
}) => {
  const fake = createGoogleFake();
  const worker = await useFake(context, fake);
  await seed(worker, note('a'), true);
  const page = await openPopup(context, extensionId);

  const line = page.locator('.status-line');
  await expect(line).toHaveText('Not connected · 1 note waiting');
  await expect(page.locator('.warn-text')).toHaveText(
    'Saving to Google Docs is queued up. Please connect your Google account.',
  );
  await expect(page.getByText('Waiting to sync')).toBeVisible();

  await page.getByRole('button', { name: 'Connect', exact: true }).first().click();
  await expect(page.getByText('Synced', { exact: true })).toBeVisible();
  await expect(line).toHaveText('Connected · all notes synced');
  await expect(
    page.getByRole('link', { name: 'Open Inbox notebook in Google Docs' }),
  ).toHaveAttribute('href', /docs\.google\.com\/document\/d\/.+/);
  await expect(page.getByRole('link', { name: 'Open Drive folder' })).toBeVisible();
});

test('a waiting note shows the persistent "!" and banner until Google connects', async ({
  context,
  extensionId,
}) => {
  const fake = createGoogleFake();
  const worker = await useFake(context, fake);
  const page = await openPopup(context, extensionId);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('user@example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  const badge = (): Promise<string> => worker.evaluate(() => chrome.action.getBadgeText({}));
  await expect.poll(badge).toBe('');

  await seed(worker, note('a'), true);
  await expect(
    page.getByText('Saving to Google Docs is queued up. Please connect your Google account.'),
  ).toBeVisible();
  await expect.poll(badge).toBe('!');

  // Opening the popup clears the badge, then the SW sets it again.
  await worker.evaluate(() => {
    const calls: string[] = [];
    const original = chrome.action.setBadgeText.bind(chrome.action);
    (globalThis as unknown as { badgeCalls: string[] }).badgeCalls = calls;
    chrome.action.setBadgeText = ((details: { text: string }) => {
      calls.push(details.text);
      return original(details);
    }) as typeof chrome.action.setBadgeText;
  });
  const second = await context.newPage();
  await second.addInitScript(() => {
    const calls: string[] = [];
    const original = chrome.action.setBadgeText.bind(chrome.action);
    (globalThis as unknown as { badgeCalls: string[] }).badgeCalls = calls;
    chrome.action.setBadgeText = ((details: { text: string }) => {
      calls.push(details.text);
      return original(details);
    }) as typeof chrome.action.setBadgeText;
  });
  await second.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(
    second.getByText('Saving to Google Docs is queued up. Please connect your Google account.'),
  ).toBeVisible();
  // The popup clears the icon; the worker, not the popup, puts the "!" back.
  await expect
    .poll(() =>
      second.evaluate(() => (globalThis as unknown as { badgeCalls: string[] }).badgeCalls),
    )
    .toEqual(['']);
  await expect
    .poll(() =>
      worker.evaluate(() => (globalThis as unknown as { badgeCalls: string[] }).badgeCalls),
    )
    .toEqual(['!']);
  await expect.poll(badge).toBe('!');

  // Real Chrome would grant again after the revoke; the fake needs telling.
  fake.revoked = false;
  await page.getByRole('button', { name: 'Connect', exact: true }).last().click();
  await expect(page.getByText('Synced', { exact: true })).toBeVisible();
  await expect(page.getByText('Saving to Google Docs is queued up')).toHaveCount(0);
  await expect.poll(badge).toBe('');
});

test('a failed note shows its reason, and Retry syncs it', async ({ context, extensionId }) => {
  const fake = createGoogleFake();
  const worker = await useFake(context, fake);
  const page = await openPopup(context, extensionId);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('user@example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();

  await seed(worker, note('b', { sync: 'failed', syncReason: 'google-retry-limit' }), false);
  await expect(page.getByText("Couldn't sync after several tries")).toBeVisible();
  await expect(page.locator('.status-line')).toHaveText(
    "Connected · all notes synced · 1 didn't sync",
  );

  const release = holdGoogle();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Waiting to sync')).toBeVisible();
  release();
  await expect(page.getByText('Synced', { exact: true })).toBeVisible();
  await expect(page.locator('.status-line')).toHaveText('Connected · all notes synced');
});

test('offline notes wait, then sync in order after Retry now', async ({ context, extensionId }) => {
  const fake = createGoogleFake();
  const worker = await useFake(context, fake);
  const page = await openPopup(context, extensionId);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('user@example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();

  await context.setOffline(true);
  await seed(worker, note('a', { plain: 'first note' }), true);
  await seed(worker, note('b', { plain: 'second note' }), true);
  await expect(page.locator('.status-line')).toHaveText('Offline · 2 notes waiting');
  await expect(page.locator('.warn-text')).toHaveText(
    'Saving to Google Docs is queued up. Please connect to the Internet.',
  );

  // Back online the popup kicks sync itself, so the button is not needed.
  const release = holdGoogle();
  await context.setOffline(false);
  await expect(page.getByText('Waiting to sync')).toHaveCount(2);
  release();
  await expect(page.getByText('Synced', { exact: true })).toHaveCount(2);
  const docText = [...fake.docs.values()].map((doc) => doc.text).join('');
  expect(docText.indexOf('first note')).toBeGreaterThanOrEqual(0);
  expect(docText.indexOf('first note')).toBeLessThan(docText.indexOf('second note'));
});

test('banners are dismissed one by one and focus moves on', async ({ context, extensionId }) => {
  const fake = createGoogleFake();
  const worker = await useFake(context, fake);
  const page = await openPopup(context, extensionId);
  await worker.evaluate(() =>
    chrome.storage.local.set({
      notices: [
        { id: 'n1', kind: 'docAlmostFull', notebookId: 'inbox', at: 1 },
        { id: 'n2', kind: 'docRecreated', notebookId: 'inbox', at: 2 },
        { id: 'n3', kind: 'docRecreated', notebookId: 'gone', at: 3 },
      ],
    }),
  );
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  await expect(dismiss).toHaveCount(2); // The notice for an unknown notebook is skipped.
  await dismiss.first().focus();
  await dismiss.first().click();
  await expect(page.getByText('Inbox Doc is almost full')).toHaveCount(0);
  await expect(dismiss).toBeFocused();
  await dismiss.click();
  await expect(dismiss).toHaveCount(0);
  // No banner is left, so focus lands on the search box.
  await expect(page.getByLabel('Search notes')).toBeFocused();
});

/** Fires the browser's `online` event in the popup and returns the message types it sent meanwhile. */
async function sentOnOnline(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const sent: string[] = [];
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((message: { type: string }) => {
      sent.push(message.type);
      return original(message);
    }) as typeof chrome.runtime.sendMessage;
    window.dispatchEvent(new Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    return sent;
  });
}

test.describe('back online', () => {
  for (const [name, google, expected] of [
    ['kicks sync when connected', { status: 'connected' }, ['retryNow']],
    ['leaves a Drive-full pause alone', { status: 'connected', pausedReason: 'driveFull' }, []],
  ] as const) {
    test(name, async ({ context, extensionId }) => {
      const worker = await useFake(context, createGoogleFake());
      const page = await openPopup(context, extensionId);
      // Set after the popup's own sync kick, which would pause an account the fake doesn't have.
      await expect(page.locator('.status-line')).toHaveText('Not connected');
      await worker.evaluate((value) => chrome.storage.local.set({ google: value }), google);
      await expect(page.locator('.status-line')).toHaveText(
        google.status === 'connected' && 'pausedReason' in google
          ? /Google Drive is full/
          : 'Connected · all notes synced',
      );
      expect(await sentOnOnline(page)).toEqual(expected);
    });
  }
});
