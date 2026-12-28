import { AppError } from '../shared/errors.ts';

// Stubs with final signatures; T-4.2 implements them.
const notBuilt = (): Promise<never> => Promise.reject(new AppError('internal'));

/** Makes a notebook the active one and updates its `lastUsedAt`. */
export const setActive: (notebookId: string) => Promise<void> = notBuilt;

/** Creates a notebook (name rules, unique name) and optionally makes it active. */
export const createNotebook: (
  name: string,
  makeActive: boolean,
) => Promise<{ notebookId: string }> = notBuilt;

/** Renames a notebook and queues a `rename` op for its Doc. */
export const renameNotebook: (notebookId: string, name: string) => Promise<void> = notBuilt;

/** Deletes a notebook; its notes move to Inbox, its Doc is left untouched. */
export const deleteNotebook: (notebookId: string) => Promise<void> = notBuilt;

/** Where a moved note goes: an existing notebook, or a new one created by name. */
export type MoveTarget = { notebookId: string } | { newNotebookName: string };

/** Moves a note to another notebook (§6.2). */
export const moveNote: (noteId: string, target: MoveTarget) => Promise<void> = notBuilt;

/** Soft-deletes a note for the undo window. */
export const deleteNote: (noteId: string) => Promise<void> = notBuilt;

/** Restores a soft-deleted note within the undo window, with its original queue `seq`. */
export const undoDelete: (noteId: string) => Promise<void> = notBuilt;

/** Removes notes deleted longer ago than the undo window, with their images and thumbs. */
export function sweep(): Promise<void> {
  return Promise.resolve();
}
