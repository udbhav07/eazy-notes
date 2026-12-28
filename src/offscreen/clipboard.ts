import { AppError } from '../shared/errors.ts';

/** Runs `action` on a temporary focused textarea holding `value`, then removes it. */
function withTextarea<T>(
  doc: Document,
  value: string,
  action: (area: HTMLTextAreaElement) => T,
): T {
  const area = doc.createElement('textarea');
  area.value = value;
  doc.body.append(area);
  area.focus();
  try {
    return action(area);
  } finally {
    area.remove();
  }
}

/** Reads the clipboard's text ("" for an image or nothing). Throws `clipboard-denied` if paste is refused. */
export function readClipboard(doc: Document): string {
  return withTextarea(doc, '', (area) => {
    if (!doc.execCommand('paste')) throw new AppError('clipboard-denied');
    return area.value;
  });
}

/** Puts exactly `text` on the clipboard, `""` included (R-21). */
export function writeClipboard(doc: Document, text: string): void {
  // The copy event overrides the data, so any string works; the textarea only needs a selection to fire it.
  const onCopy = (event: ClipboardEvent): void => {
    event.clipboardData?.setData('text/plain', text);
    event.preventDefault();
  };
  doc.addEventListener('copy', onCopy);
  try {
    const copied = withTextarea(doc, ' ', (area) => {
      area.select();
      return doc.execCommand('copy');
    });
    if (!copied) throw new AppError('clipboard-denied');
  } finally {
    doc.removeEventListener('copy', onCopy);
  }
}
