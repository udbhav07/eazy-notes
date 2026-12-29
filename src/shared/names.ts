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

/** Characters a file name can't hold (Architecture §6.3 "Export"), plus control characters. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
const UNSAFE_FILE_NAME = /[/\\:*?"<>|\u0000-\u001F\u007F]/g;

/** Notebook name made safe for a file name: no `/\:*?"<>|` or control characters, no leading dots, no trailing spaces. */
export const safeFileName = (name: string): string =>
  name.replace(UNSAFE_FILE_NAME, '').replace(/^\.+/, '').trimEnd();

/** File names for these notebooks, made safe and unique ("Notes", "Notes (2)"), in the same order. */
export function uniqueFileNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = safeFileName(name) || 'notebook';
    let candidate = base;
    for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = `${base} (${i})`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}
