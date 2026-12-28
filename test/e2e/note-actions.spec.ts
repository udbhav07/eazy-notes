import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { Note, Notebook } from '../../src/shared/types.ts';
import { expect, test } from './fixtures.ts';

// Move and delete in the note list (M-19 local part, M-26, journey 5). Notes are seeded straight
// into IndexedDB; the popup talks to the real service worker for every action.

const T0 = 1_700_000_000_000;
const UNDO_WINDOW_MS = 5000;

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

const REACT: Notebook = {
  id: 'react',
  name: 'React',
  nameKey: 'react',
  createdAt: T0,
  lastUsedAt: T0,
};

async function putRows(args: {
  notes: Note[];
  notebooks: Notebook[];
  broadcast?: string[];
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
  if (args.broadcast) {
    const channel = new BroadcastChannel('db');
    channel.postMessage({ changed: args.broadcast });
    channel.close();
  }
}

function readNote(worker: Worker, id: string): Promise<Note | undefined> {
  return worker.evaluate(
    (noteId) =>
      new Promise<Note | undefined>((done, fail) => {
        const open = indexedDB.open('eazy-notes');
        open.onerror = () => fail(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const request = open.result.transaction('notes').objectStore('notes').get(noteId);
          request.onerror = () => fail(request.error ?? new Error('read failed'));
          request.onsuccess = () => {
            open.result.close();
            done(request.result as Note | undefined);
          };
        };
      }),
    id,
  );
}

async function openPopup(
  context: BrowserContext,
  extensionId: string,
  notes: Note[],
): Promise<{ page: Page; worker: Worker }> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect
    .poll(() => worker.evaluate(() => chrome.storage.local.get('activeNotebookId')))
    .toEqual({ activeNotebookId: 'inbox' });
  await worker.evaluate(putRows, { notes, notebooks: [REACT] });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.locator('.note')).toHaveCount(notes.length);
  return { page, worker };
}

const status = (page: Page) => page.locator('.status-slot');
const row = (page: Page, id: string) => page.locator(`.note[data-note-id="${id}"]`);

test.describe('move', () => {
  test('journey 5: Move to… → "rea" → Enter moves the note and keeps the active notebook', async ({
    context,
    extensionId,
  }) => {
    const { page, worker } = await openPopup(context, extensionId, [note('a'), note('b')]);
    await row(page, 'a').getByRole('button', { name: 'Move to…' }).click();
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('rea');
    await expect(page.getByRole('option')).toHaveText(['React']);
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText('Moved to React notes');
    await expect(page.locator('.note')).toHaveCount(1);
    await expect(row(page, 'a')).toHaveCount(0);
    expect((await readNote(worker, 'a'))?.notebookId).toBe('react');
    expect(await worker.evaluate(() => chrome.storage.local.get('activeNotebookId'))).toEqual({
      activeNotebookId: 'inbox',
    });
  });

  test('creates the notebook in the same step', async ({ context, extensionId }) => {
    const { page, worker } = await openPopup(context, extensionId, [note('a')]);
    await row(page, 'a').getByRole('button', { name: 'Move to…' }).click();
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('Rust');
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText('Moved to Rust notes');
    const moved = await readNote(worker, 'a');
    expect(moved?.notebookId).not.toBe('inbox');
  });

  test('labels the current notebook and cannot pick it', async ({ context, extensionId }) => {
    const { page } = await openPopup(context, extensionId, [note('a')]);
    await row(page, 'a').getByRole('button', { name: 'Move to…' }).click();
    const current = page.getByRole('option', { name: /Inbox/ });
    await expect(current).toHaveAttribute('aria-disabled', 'true');
    await expect(current).toContainText('current');
    await current.click({ force: true });
    await expect(page.getByRole('combobox')).toBeVisible();
  });

  test('Esc cancels and returns focus to the Move button', async ({ context, extensionId }) => {
    const { page, worker } = await openPopup(context, extensionId, [note('a')]);
    const move = row(page, 'a').getByRole('button', { name: 'Move to…' });
    await move.click();
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(move).toBeFocused();
    expect((await readNote(worker, 'a'))?.notebookId).toBe('inbox');
  });

  test('shows a name error inline and keeps the note where it was', async ({
    context,
    extensionId,
  }) => {
    const { page, worker } = await openPopup(context, extensionId, [note('a')]);
    await row(page, 'a').getByRole('button', { name: 'Move to…' }).click();
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('Go ');
    await expect(page.getByRole('option')).toHaveText(['Create "Go "']);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Remove spaces at the start or end');
    expect((await readNote(worker, 'a'))?.notebookId).toBe('inbox');
  });
});

test.describe('delete', () => {
  test('an unsynced note says "Deleted." and Undo brings it back', async ({
    context,
    extensionId,
  }) => {
    const { page } = await openPopup(context, extensionId, [note('a'), note('b')]);
    await row(page, 'a').getByRole('button', { name: 'Delete' }).click();
    await expect(status(page)).toContainText('Deleted.');
    await expect(row(page, 'a')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(row(page, 'a')).toHaveCount(1);
    await expect(status(page)).toHaveText('');
  });

  test('a synced note says it is still in Google Docs', async ({ context, extensionId }) => {
    const { page } = await openPopup(context, extensionId, [note('a', { sync: 'synced' })]);
    await row(page, 'a').getByRole('button', { name: 'Delete' }).click();
    await expect(status(page)).toContainText('Deleted here. Still in Google Docs.');
  });

  test('Undo can be reached with Tab', async ({ context, extensionId }) => {
    const { page } = await openPopup(context, extensionId, [note('a')]);
    await row(page, 'a').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await page.getByLabel('Search notes').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  });

  test('Undo disappears after 5 s and the service worker rejects a late undo', async ({
    context,
    extensionId,
  }) => {
    const { page } = await openPopup(context, extensionId, [note('a')]);
    await row(page, 'a').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0, {
      timeout: UNDO_WINDOW_MS + 2000,
    });
    const reply = await page.evaluate((): Promise<{ ok: boolean; error?: { code: string } }> =>
      chrome.runtime.sendMessage({ type: 'undoDelete', noteId: 'a' }),
    );
    expect(reply.ok).toBe(false);
    expect(reply.error?.code).toBe('undo-expired');
    await expect(row(page, 'a')).toHaveCount(0);
  });

  test('after Undo, focus goes to the restored row Delete button', async ({
    context,
    extensionId,
  }) => {
    const { page } = await openPopup(context, extensionId, [note('a'), note('b')]);
    await row(page, 'a').getByRole('button', { name: 'Delete' }).click();
    const undo = page.getByRole('button', { name: 'Undo' });
    await expect(undo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(row(page, 'a')).toHaveCount(1);
    await expect(row(page, 'a').getByRole('button', { name: 'Delete' })).toBeFocused();
  });

  test('when Undo times out with focus on it, focus goes to the search box', async ({
    context,
    extensionId,
  }) => {
    const { page } = await openPopup(context, extensionId, [note('a')]);
    await row(page, 'a').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0, {
      timeout: UNDO_WINDOW_MS + 2000,
    });
    await expect(page.getByLabel('Search notes')).toBeFocused();
  });

  test('the text switches once the deleted note turns synced, and Undo stays', async ({
    context,
    extensionId,
  }) => {
    const { page, worker } = await openPopup(context, extensionId, [note('a')]);
    await row(page, 'a').getByRole('button', { name: 'Delete' }).click();
    await expect(status(page)).toContainText('Deleted.');
    const deleted = await readNote(worker, 'a');
    if (!deleted) throw new Error('note vanished');
    await worker.evaluate(putRows, {
      notes: [{ ...deleted, sync: 'synced' as const }],
      notebooks: [],
      broadcast: ['a'],
    });
    await expect(status(page)).toContainText('Deleted here. Still in Google Docs.');
    await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  });
});
