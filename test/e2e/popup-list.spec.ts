import type { BrowserContext, Page } from '@playwright/test';
import type { Note, Notebook } from '../../src/shared/types.ts';
import { expect, test } from './fixtures.ts';

// Popup note list (M-24..M-32). Rows are seeded straight into IndexedDB, the same store the
// service worker writes, then the popup is opened and read like a user would.

const T0 = 1_700_000_000_000;
const PAGE_SIZE = 100;

function note(id: string, rank: number, overrides: Partial<Note> = {}): Note {
  return {
    id,
    notebookId: 'inbox',
    type: 'text',
    plain: `text ${id}`,
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    createdAt: T0 + rank,
    sync: 'synced',
    ...overrides,
  };
}

const REACT: Notebook = {
  id: 'react',
  name: 'React',
  nameKey: 'react',
  createdAt: T0,
  lastUsedAt: T0,
};

/** Runs in an extension page or the worker: writes rows, then tells open popups, like the SW does ({changed:[id]}; `changed: 'all'` for notebook writes). */
async function putRows(args: {
  notes: Note[];
  notebooks: Notebook[];
  changed?: 'all';
}): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('eazy-notes');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error('open failed'));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['notes', 'notebooks'], 'readwrite');
    args.notes.forEach((row) => tx.objectStore('notes').put(row));
    args.notebooks.forEach((row) => tx.objectStore('notebooks').put(row));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('write failed'));
  });
  db.close();
  const channel = new BroadcastChannel('db');
  channel.postMessage({ changed: args.changed ?? args.notes.map((row) => row.id) });
  channel.close();
}

async function openSeededPopup(
  context: BrowserContext,
  extensionId: string,
  notes: Note[],
): Promise<Page> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  // onInstalled creates the database and Inbox.
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  await worker.evaluate(putRows, { notes, notebooks: [REACT] });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

const SEED = [
  note('a', 3000, { plain: 'Alpha snippet' }),
  note('b', 2000, { notebookId: 'react', sync: 'pending', plain: 'Hooks note' }),
  note('c', 1000, {
    sync: 'failed',
    syncReason: 'google-doc-too-big',
    plain: 'Gamma note',
    title: 'Beta page',
  }),
];

test('lists the active notebook newest first with sync labels and counts', async ({
  context,
  extensionId,
}) => {
  const page = await openSeededPopup(context, extensionId, SEED);
  const rows = page.locator('.note .snippet');
  await expect(rows).toHaveText(['Alpha snippet', 'Gamma note']);
  await expect(page.getByText('Synced', { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "Sync failed: The Doc reached Google's size limit. Move this note to a new notebook.",
    ),
  ).toBeVisible();
  await expect(page.locator('.status-line')).toHaveText(
    "Not connected · 1 note waiting · 1 didn't sync",
  );
  await expect(page.locator('.history-head')).toHaveText('History2 notes');
  await expect(page.getByLabel('Filter notes').locator('option')).toHaveText([
    'All notebooks (3)',
    'Not synced (2)',
    'Inbox (2)',
    'React (1)',
  ]);
  await expect(page.getByRole('link', { name: 'Title a' })).toHaveAttribute(
    'href',
    'https://example.com/a',
  );
});

test('searches without regard to case and filters; the filter is remembered', async ({
  context,
  extensionId,
}) => {
  const page = await openSeededPopup(context, extensionId, SEED);
  await expect(page.locator('.note')).toHaveCount(2);

  await page.getByLabel('Search notes').fill('BETA');
  await expect(page.locator('.note .snippet')).toHaveText(['Gamma note']);
  await page.getByLabel('Search notes').fill('');

  await page.getByLabel('Filter notes').selectOption('all');
  await expect(page.locator('.note')).toHaveCount(3);
  await expect(page.locator('.note .snippet').nth(1)).toHaveText('Hooks note');
  await expect(page.getByText('Waiting to sync')).toBeVisible();

  await page.getByLabel('Filter notes').selectOption('active');
  await page.getByRole('button', { name: "1 didn't sync" }).click();
  await expect(page.locator('.note .snippet')).toHaveText(['Hooks note', 'Gamma note']);
  await expect(page.getByLabel('Filter notes')).toHaveValue('unsynced');

  await page.getByLabel('Filter notes').selectOption('nb:react');
  await expect(page.locator('.note .snippet')).toHaveText(['Hooks note']);
  await expect(page.getByRole('button', { name: 'Download React notebook' })).toBeVisible();

  const worker = context.serviceWorkers()[0];
  await expect
    .poll(() => worker?.evaluate(() => chrome.storage.local.get('listFilter')))
    .toEqual({ listFilter: 'nb:react' });
  await page.reload();
  await expect(page.getByLabel('Filter notes')).toHaveValue('nb:react');
});

test('shows the empty states', async ({ context, extensionId }) => {
  const page = await openSeededPopup(context, extensionId, []);
  await expect(page.locator('.empty')).toHaveText(/^No notes yet\. Select text and /);
  await page.getByLabel('Search notes').fill('zzz');
  await expect(page.locator('.empty')).toHaveText('No notes match');
});

test('updates the open popup after a save', async ({ context, extensionId }) => {
  const page = await openSeededPopup(context, extensionId, SEED);
  await expect(page.locator('.note')).toHaveCount(2);
  const worker = context.serviceWorkers()[0];
  await worker?.evaluate(putRows, {
    notes: [note('d', 4000, { plain: 'Fresh note', sync: 'pending' })],
    notebooks: [],
  });
  await expect(page.locator('.note .snippet').first()).toHaveText('Fresh note');
  await expect(page.locator('.status-line')).toHaveText(
    "Not connected · 2 notes waiting · 1 didn't sync",
  );
  await expect(page.getByLabel('Filter notes').locator('option').nth(1)).toHaveText(
    'Not synced (3)',
  );
});

test('renders 100 rows first and more on scroll', async ({ context, extensionId }) => {
  const many = Array.from({ length: 250 }, (_, index) => note(`n${index}`, index));
  const page = await openSeededPopup(context, extensionId, many);
  await expect(page.locator('.note')).toHaveCount(PAGE_SIZE);
  await page.locator('#view').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(page.locator('.note')).toHaveCount(2 * PAGE_SIZE);
});

test('opens Settings from the gear and returns', async ({ context, extensionId }) => {
  const page = await openSeededPopup(context, extensionId, []);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('Search notes')).toBeVisible();
});

test('keeps rows, scroll position and thumbnails when one note changes', async ({
  context,
  extensionId,
}) => {
  const many = Array.from({ length: 250 }, (_, index) => note(`n${index}`, index));
  const page = await openSeededPopup(context, extensionId, many);
  await page.locator('#view').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(page.locator('.note')).toHaveCount(2 * PAGE_SIZE);
  expect(await page.locator('#view').evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  // A row on screen stays where it is, even though the warning bar above the list appears.
  // The edited row is the measured one: a taller row above it (its label can wrap with
  // other fonts) would move it for a reason this test isn't about.
  const onScreen = page.locator('.note').last();
  await expect(onScreen).toHaveAttribute('data-note-id', 'n50');
  const before = (await onScreen.boundingBox())?.y;
  // Same row (id n50 is the 200th newest, the last one shown), now waiting to sync.
  const worker = context.serviceWorkers()[0];
  await worker?.evaluate(putRows, {
    notes: [note('n50', 50, { plain: 'Edited row', sync: 'pending' })],
    notebooks: [],
  });
  await expect(page.locator('.note[data-note-id="n50"] .snippet')).toHaveText('Edited row');
  await expect(page.locator('.note')).toHaveCount(2 * PAGE_SIZE);
  await expect(page.locator('.status-line')).toHaveText('Not connected · 1 note waiting');
  await expect(page.locator('.warn-bar')).toBeVisible();
  // Scroll anchoring may land a fraction of a pixel off.
  expect((await onScreen.boundingBox())?.y).toBeCloseTo(before ?? Number.NaN, 0);
});

test('a broadcast does not flip the chosen filter back', async ({ context, extensionId }) => {
  const page = await openSeededPopup(context, extensionId, SEED);
  await page.getByLabel('Filter notes').selectOption('all');
  const worker = context.serviceWorkers()[0];
  await worker?.evaluate(putRows, { notes: [], notebooks: [REACT], changed: 'all' as const });
  await expect(page.locator('.note')).toHaveCount(3);
  await expect(page.getByLabel('Filter notes')).toHaveValue('all');
});

test('keeps keyboard focus on a row link when another note changes', async ({
  context,
  extensionId,
}) => {
  const page = await openSeededPopup(context, extensionId, SEED);
  const link = page.getByRole('link', { name: 'Title a' });
  await link.focus();
  await expect(link).toBeFocused();
  const worker = context.serviceWorkers()[0];
  await worker?.evaluate(putRows, {
    notes: [{ ...SEED[2]!, sync: 'synced' as const }],
    notebooks: [],
  });
  await expect(
    page.getByText(
      "Sync failed: The Doc reached Google's size limit. Move this note to a new notebook.",
    ),
  ).toHaveCount(0);
  await expect(link).toBeFocused();
});

test('removes a deleted note and updates the counts', async ({ context, extensionId }) => {
  const page = await openSeededPopup(context, extensionId, SEED);
  await expect(page.locator('.note')).toHaveCount(2);
  const worker = context.serviceWorkers()[0];
  await worker?.evaluate(putRows, {
    notes: [{ ...SEED[2]!, deletedAt: T0 + 9999 }],
    notebooks: [],
  });
  await expect(page.locator('.note .snippet')).toHaveText(['Alpha snippet']);
  await expect(page.locator('.status-line')).toHaveText('Not connected · 1 note waiting');
});

test('keeps focus on the row link when that same note is rebuilt', async ({
  context,
  extensionId,
}) => {
  const page = await openSeededPopup(context, extensionId, SEED);
  await page.getByRole('link', { name: 'Beta page' }).focus();
  const worker = context.serviceWorkers()[0];
  await worker?.evaluate(putRows, {
    notes: [{ ...SEED[2]!, sync: 'synced' as const }],
    notebooks: [],
  });
  await expect(
    page.getByText(
      "Sync failed: The Doc reached Google's size limit. Move this note to a new notebook.",
    ),
  ).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Beta page' })).toBeFocused();
});
