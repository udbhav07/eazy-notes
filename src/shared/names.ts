import { NOTEBOOK_NAME_MAX } from './constants.ts';
import { AppError } from './errors.ts';

/**
 * Notebook name rules (PRD Key rules): 1–60 UTF-16 code units, no whitespace at the start or end.
 * Throws `AppError` with `name-empty`, `name-spaces` or `name-too-long`; uniqueness is checked by the DB.
 */
export function validateNotebookName(name: string): void {
  const trimmed = name.trim();
  if (trimmed === '') throw new AppError('name-empty');
  if (trimmed !== name) throw new AppError('name-spaces');
  if (name.length > NOTEBOOK_NAME_MAX) throw new AppError('name-too-long');
}

/** Case-insensitive uniqueness key for the `byNameKey` index (Architecture §5.2). */
export function nameKey(name: string): string {
  return name.normalize('NFC').toLocaleLowerCase('und');
}
