import { localIsoDate } from './time.ts';
import type { Note, Notebook } from './types.ts';

// Markdown for export (M-34) and "Copy as Markdown". Pure: no DB, no DOM.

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

/** One note as Markdown for the clipboard: its text, then a link to the page it came from. */
export function noteAsMarkdown(note: Note): string {
  const body = noteBody(note, false);
  if (!isWebLink(note.url)) return body;
  const label = escapeMarkdown(note.title === '' ? note.url : note.title);
  const source = `Source: [${label}](<${note.url}>)`;
  return body === '' ? source : `${body}\n\n${source}`;
}
