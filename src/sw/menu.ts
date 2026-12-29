import { INBOX_ID } from '../shared/constants.ts';
import { menuNotebook, text } from '../shared/copy.ts';
import { listNotebooks } from '../shared/db.ts';
import { local } from '../shared/storage.ts';
import type { Notebook } from '../shared/types.ts';

export const SAVE_MENU_ID = 'save-selection';
const SAVE_TO_PREFIX = 'save-to:';

/** The notebook a "Save to ▸ <notebook>" item saves to; undefined for any other item. */
export function menuNotebookId(menuItemId: string | number): string | undefined {
  const id = String(menuItemId);
  return id.startsWith(SAVE_TO_PREFIX) ? id.slice(SAVE_TO_PREFIX.length) : undefined;
}

function create(properties: chrome.contextMenus.CreateProperties): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create(properties, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(`contextMenus.create failed: ${error.message}`));
      else resolve();
    });
  });
}

/** Inbox first, then by name. */
function menuOrder(a: Notebook, b: Notebook): number {
  if (a.id === INBOX_ID) return -1;
  if (b.id === INBOX_ID) return 1;
  return a.name.localeCompare(b.name);
}

async function build(): Promise<void> {
  const [notebooks, activeId] = await Promise.all([listNotebooks(), local.activeNotebookId.get()]);
  // Removing everything first means a reload or an update never hits a duplicate-id error.
  await chrome.contextMenus.removeAll();
  await create({ id: SAVE_MENU_ID, title: text.menuSave, contexts: ['selection'] });
  // With one notebook a submenu is just an extra click, so the item itself saves.
  if (notebooks.length < 2) return;
  const current = activeId ?? INBOX_ID;
  for (const notebook of [...notebooks].sort(menuOrder)) {
    // shortcut: Chrome shows "%s" in a title as the selected text, so a name with "%s" reads oddly; escape it if users hit this.
    await create({
      id: `${SAVE_TO_PREFIX}${notebook.id}`,
      parentId: SAVE_MENU_ID,
      title: menuNotebook(notebook.name, notebook.id === current),
      contexts: ['selection'],
    });
  }
}

let running: Promise<void> = Promise.resolve();

/**
 * Rebuilds "Save to eazy-notes ▸ <notebook>" (M-02). Runs one at a time, so two quick notebook
 * changes can't interleave their removeAll and create calls.
 */
export function refreshSaveMenu(): Promise<void> {
  const next = running.then(build, build);
  running = next.catch(() => undefined);
  return next;
}

/** For notebook changes: a menu failure is logged, never turned into a failed rename or delete. */
export function refreshSaveMenuLater(): void {
  refreshSaveMenu().catch((error: unknown) => {
    console.error('[sw] save menu refresh failed', error);
  });
}
