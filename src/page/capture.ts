import TurndownService from 'turndown';
// @ts-expect-error -- turndown-plugin-gfm ships no type declarations.
import { gfm as untypedGfm } from 'turndown-plugin-gfm';

/** What capture returns to the service worker (Architecture §6.1 step 5). */
export type CaptureResult = {
  plain: string;
  /** Absent for text-box selections, which have no formatting. */
  markdown?: string;
};

declare global {
  // Installed in the extension's isolated world by page/capture.js; the page itself can't see it.
  var eazyNotesCapture: (() => CaptureResult) | undefined;
  var eazyNotesCopy: (() => void) | undefined;
}

const gfm = untypedGfm as TurndownService.Plugin;

function focusedElement(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function textControlSelection(el: Element | null): string | undefined {
  if (el?.tagName !== 'INPUT' && el?.tagName !== 'TEXTAREA') return undefined;
  const control = el as HTMLInputElement | HTMLTextAreaElement;
  try {
    const { selectionStart, selectionEnd, value } = control;
    if (selectionStart === null || selectionEnd === null) return undefined;
    return value.slice(selectionStart, selectionEnd);
  } catch {
    // Input types without a text selection (email, number) can throw.
    return undefined;
  }
}

function toMarkdown(selection: Selection): string {
  const container = document.createElement('div');
  for (let i = 0; i < selection.rangeCount; i += 1) {
    container.append(selection.getRangeAt(i).cloneContents());
  }
  // Relative URLs mean nothing once the note leaves the page, so pin them to absolute ones.
  container
    .querySelectorAll('a[href]')
    .forEach((a) => a.setAttribute('href', (a as HTMLAnchorElement).href));
  container
    .querySelectorAll('img[src]')
    .forEach((img) => img.setAttribute('src', (img as HTMLImageElement).src));
  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });
  turndown.use(gfm);
  turndown.remove(['script', 'style', 'noscript', 'template']);
  return turndown.turndown(container);
}

/** Reads the selection in this frame as plain text and Markdown. Stores nothing. */
export function capture(): CaptureResult {
  const inputText = textControlSelection(focusedElement());
  if (inputText !== undefined && inputText !== '') return { plain: inputText };
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return { plain: '' };
  return { plain: selection.toString(), markdown: toMarkdown(selection) };
}

globalThis.eazyNotesCapture = capture;

/** Runs the page's own copy command so a canvas app fills the clipboard (fallback A, §6.3). */
export function copy(): void {
  document.execCommand('copy');
}

globalThis.eazyNotesCopy = copy;
