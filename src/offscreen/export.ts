import { strToU8, Zip, ZipPassThrough } from 'fflate';
import { getImage, listNotebooks, listNotes, listNotesInNotebook } from '../shared/db.ts';
import { AppError } from '../shared/errors.ts';
import { buildMarkdown } from '../shared/markdown.ts';
import { uniqueFileNames } from '../shared/names.ts';

/** Store-only zip (no compression) of these files, built chunk by chunk. */
function zipFiles(files: readonly (readonly [string, Uint8Array])[]): Blob {
  const chunks: Uint8Array[] = [];
  let failure: Error | undefined;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else chunks.push(chunk);
  });
  for (const [name, data] of files) {
    const file = new ZipPassThrough(name);
    zip.add(file);
    file.push(data, true);
  }
  zip.end();
  if (failure) throw failure;
  return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}

/**
 * The export zip: `<notebook name>.md` per notebook plus `images/<noteId>.png`. An all-notebooks
 * export holds every notebook that has notes; a one-notebook export always holds its file.
 */
export async function buildZip(notebookId: string): Promise<Blob> {
  const [notebooks, notes] = await Promise.all([
    listNotebooks(),
    notebookId === 'all' ? listNotes() : listNotesInNotebook(notebookId),
  ]);
  const files: [string, Uint8Array][] = [];
  const imageIds = new Set<string>();
  for (const note of notes) {
    if (note.type !== 'image') continue;
    const blob = await getImage(note.id);
    if (blob === undefined) continue;
    files.push([`images/${note.id}.png`, new Uint8Array(await blob.arrayBuffer())]);
    imageIds.add(note.id);
  }
  const withNotes = new Set(notes.map((note) => note.notebookId));
  const included = notebooks.filter((notebook) =>
    notebookId === 'all' ? withNotes.has(notebook.id) : notebook.id === notebookId,
  );
  const names = uniqueFileNames(included.map((notebook) => notebook.name));
  included.forEach((notebook, i) => {
    files.push([`${names[i]}.md`, strToU8(buildMarkdown([notebook], notes, imageIds))]);
  });
  return zipFiles(files);
}

/** Builds the zip and returns a blob URL for it. The caller must `revoke` it. */
export async function buildExportUrl(notebookId: string): Promise<string> {
  try {
    return URL.createObjectURL(await buildZip(notebookId));
  } catch (error) {
    console.error('[offscreen] export failed', error);
    throw new AppError('export-failed');
  }
}

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const fromBase64 = (base64: string): Uint8Array =>
  Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** Google Docs exports (.docx, base64): one file becomes its blob URL, several a zip of them. */
export function buildDocsUrl(files: readonly { name: string; base64: string }[]): string {
  try {
    const [only] = files;
    if (files.length === 1 && only) {
      return URL.createObjectURL(
        new Blob([fromBase64(only.base64) as BlobPart], { type: DOCX_TYPE }),
      );
    }
    return URL.createObjectURL(
      zipFiles(files.map((file) => [file.name, fromBase64(file.base64)] as const)),
    );
  } catch (error) {
    console.error('[offscreen] Docs export failed', error);
    throw new AppError('export-failed');
  }
}
