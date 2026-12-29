import { DB_CHANNEL, INBOX_ID } from '../shared/constants.ts';
import { getNote } from '../shared/db.ts';
import * as write from '../shared/db.write.ts';
import { validateNotebookName, nameKey } from '../shared/names.ts';
import { local } from '../shared/storage.ts';
import type { Notebook } from '../shared/types.ts';
import { ulid } from '../shared/ulid.ts';
import { refreshSaveMenuLater } from './menu.ts';
import { kick } from './sync/runner.ts';

/** Tells open popups the DB changed (`changed` is note IDs, or 'all' for notebook changes). */
function announce(changed: readonly string[] | 'all'): void {
  const channel = new BroadcastChannel(DB_CHANNEL);
  channel.postMessage({ changed });
  channel.close();
  // Notebook changes rename, add, remove or re-mark items in the right-click menu.
  if (changed === 'all') refreshSaveMenuLater();
}

function newNotebook(name: string, now: number): Notebook {
  validateNotebookName(name);
  return { id: ulid(now), name, nameKey: nameKey(name), createdAt: now, lastUsedAt: now };
}

/** Makes a notebook the active one and updates its `lastUsedAt`. */
export async function setActive(notebookId: string): Promise<void> {
  await write.touchNotebook(notebookId, Date.now());
  await local.activeNotebookId.set(notebookId);
  announce('all');
}

/** Creates a notebook (name rules, unique name) and optionally makes it active. */
export async function createNotebook(
  name: string,
  makeActive: boolean,
): Promise<{ notebookId: string }> {
  const notebook = newNotebook(name, Date.now());
  await write.createNotebook(notebook);
  if (makeActive) await local.activeNotebookId.set(notebook.id);
  announce('all');
  return { notebookId: notebook.id };
}

/** Renames a notebook and queues a `rename` op for its Doc. */
export async function renameNotebook(notebookId: string, name: string): Promise<void> {
  validateNotebookName(name);
  await write.renameNotebook(notebookId, name, nameKey(name));
  announce('all');
  kick();
}

/** Deletes a notebook; its notes move to Inbox, its Doc is left untouched. */
export async function deleteNotebook(notebookId: string): Promise<void> {
  await write.deleteNotebook(notebookId);
  if ((await local.activeNotebookId.get()) === notebookId) {
    await local.activeNotebookId.set(INBOX_ID);
  }
  announce('all');
}

/** Where a moved note goes: an existing notebook, or a new one created by name. */
export type MoveTarget = { notebookId: string } | { newNotebookName: string };

/** Moves a note to another notebook (§6.2). */
export async function moveNote(noteId: string, target: MoveTarget): Promise<void> {
  const created =
    'newNotebookName' in target ? newNotebook(target.newNotebookName, Date.now()) : undefined;
  const notebookId = created ? created.id : 'notebookId' in target ? target.notebookId : '';
  const { queued } = await write.moveNote(noteId, notebookId, created);
  announce([noteId]);
  if (created) refreshSaveMenuLater();
  if (queued) kick();
}

/** Soft-deletes a note for the undo window. */
export async function deleteNote(noteId: string): Promise<void> {
  await write.deleteNote(noteId, Date.now());
  announce([noteId]);
}

/** Restores a soft-deleted note within the undo window, with its original queue `seq`. */
export async function undoDelete(noteId: string): Promise<void> {
  const hadOp = (await getNote(noteId))?.deletedOp !== undefined;
  await write.undoDelete(noteId, Date.now());
  announce([noteId]);
  if (hadOp) kick();
}

/** Removes notes deleted longer ago than the undo window, with their images and thumbs. */
export async function sweep(): Promise<void> {
  const removed = await write.sweepDeleted(Date.now());
  if (removed.length > 0) announce(removed);
}
