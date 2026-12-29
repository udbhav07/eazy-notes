import { strToU8, Zip, ZipPassThrough } from 'fflate';
import { getImage, listNotebooks, listNotes, listNotesInNotebook } from '../shared/db.ts';
import { AppError } from '../shared/errors.ts';
import { localIsoDate } from '../shared/time.ts';
import type { Note, Notebook } from '../shared/types.ts';

const MARKDOWN_SPECIALS = /[\\`*_{}[\]()<>#+\-.!|~]/g;
// Alternatives, in order: an escaped character (left alone), an inline link or image, an autolink,
// a reference definition line.
const MARKDOWN_LINK =
  /\\.|!?\[((?:\\.|[^\\[\]]|\[(?:\\.|[^\\[\]])*\])*)\]\(\s*<?([^)\s>]*)>?[^)]*\)|<([a-z][a-z0-9+.-]*:[^>\s]*)>|^ {0,3}\[(?:\\.|[^\\\]])+\]:[ \t]*<?([^\s>]*)>?.*$/gim;
// Whatever the pass above could not parse (links nested deeper than one level): break every
// unescaped `](` that doesn't lead to an http(s) address, and the `<` of raw HTML links.
const UNSAFE_LINK_OPENER = /(?<!(?<!\\)(?:\\\\)*\\)\]\(\s*<?(?!https?:\/\/)/gi;
const RAW_HTML_LINK = /<(?=[a-z][^>]*\bhref\s*=\s*(?!["']?\s*https?:\/\/))/gi;
const isWebLink = (value: string): boolean => /^https?:\/\//i.test(value);

/** Backslash-escapes plain text so Markdown shows it literally; newlines become hard breaks. */
export function escapeMarkdown(plain: string): string {
  return plain.replace(MARKDOWN_SPECIALS, '\\$&').replace(/\r?\n/g, '  \n');
}

/** Keeps only http/https links; any other link, autolink or reference definition is neutralised. */
export function keepWebLinks(markdown: string): string {
  return markdown
    .replace(
      MARKDOWN_LINK,
      (whole, label?: string, href?: string, auto?: string, definition?: string) => {
        if (whole.startsWith('\\')) return whole;
        if (label !== undefined) return isWebLink(href ?? '') ? whole : label;
        if (auto !== undefined) return isWebLink(auto) ? whole : auto;
        return isWebLink(definition ?? '') ? whole : '';
      },
    )
    .replace(UNSAFE_LINK_OPENER, ']\\(')
    .replace(RAW_HTML_LINK, '&lt;');
}

const noteBody = (note: Note, hasImage: boolean): string => {
  if (note.type === 'image') return hasImage ? `![Screenshot](images/${note.id}.png)` : '';
  return note.markdown === undefined ? escapeMarkdown(note.plain) : keepWebLinks(note.markdown);
};

/** The `notes.md` text for these notes: notebook, then source page, in time order. */
export function buildMarkdown(
  notebooks: readonly Notebook[],
  notes: readonly Note[],
  imageIds: ReadonlySet<string>,
): string {
  const sections: string[] = [];
  for (const notebook of notebooks) {
    const inNotebook = notes
      .filter((note) => note.notebookId === notebook.id)
      .sort((a, b) => a.createdAt - b.createdAt);
    if (inNotebook.length === 0) continue;
    sections.push(`# ${escapeMarkdown(notebook.name)}`);
    const pages = new Map<string, Note[]>();
    for (const note of inNotebook) pages.set(note.url, [...(pages.get(note.url) ?? []), note]);
    for (const [url, pageNotes] of pages) {
      const first = pageNotes[0]!;
      const address = isWebLink(url) ? `<${url}>` : escapeMarkdown(url);
      sections.push(
        `## ${escapeMarkdown(first.title)}`,
        `${address}  \n${localIsoDate(first.createdAt)}`,
      );
      for (const note of pageNotes) {
        const body = noteBody(note, imageIds.has(note.id));
        if (body !== '') sections.push(body);
      }
    }
  }
  return `${sections.join('\n\n')}\n`;
}

/** Store-only zip (no compression) of `notes.md` and `images/<noteId>.png`, built chunk by chunk. */
export async function buildZip(notebookId: string): Promise<Blob> {
  const [notebooks, notes] = await Promise.all([
    listNotebooks(),
    notebookId === 'all' ? listNotes() : listNotesInNotebook(notebookId),
  ]);
  const chunks: Uint8Array[] = [];
  let failure: Error | undefined;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else chunks.push(chunk);
  });
  const add = (name: string, data: Uint8Array): void => {
    const file = new ZipPassThrough(name);
    zip.add(file);
    file.push(data, true);
  };
  const imageIds = new Set<string>();
  for (const note of notes) {
    if (note.type !== 'image') continue;
    const blob = await getImage(note.id);
    if (blob === undefined) continue;
    add(`images/${note.id}.png`, new Uint8Array(await blob.arrayBuffer()));
    imageIds.add(note.id);
  }
  add('notes.md', strToU8(buildMarkdown(notebooks, notes, imageIds)));
  zip.end();
  if (failure) throw failure;
  return new Blob(chunks as BlobPart[], { type: 'application/zip' });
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
