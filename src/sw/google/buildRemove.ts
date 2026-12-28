import { AppError } from '../../shared/errors';
import type { DocsRequest } from './buildAppend';

export interface NoteRange {
  name: string;
  startIndex: number;
  endIndex: number;
}

/** A body paragraph as read from the Doc. */
export interface BodyParagraph {
  startIndex: number;
  endIndex: number;
  text: string;
}

const isEmpty = (p: BodyParagraph): boolean => p.text === '\n' && p.endIndex - p.startIndex === 1;

/**
 * Builds the requests that remove a note and its separator, never the Doc's final newline (M-19).
 * Throws if the range does not sit in the body; the caller has already checked the note exists.
 */
export function buildRemove(range: NoteRange, body: BodyParagraph[]): DocsRequest[] {
  const i = body.findIndex((p) => p.startIndex < range.endIndex && range.endIndex <= p.endIndex);
  const note = body[i];
  if (!note || range.startIndex < 1) throw new AppError('internal');

  const next = body[i + 1];
  const prev = body.find((p) => p.endIndex === range.startIndex);
  let startIndex = range.startIndex;
  let endIndex = note.endIndex;
  if (!next) {
    // The note's paragraph is the final one: keep its newline, and drop the empty paragraph before it.
    endIndex -= 1;
    if (prev && isEmpty(prev)) startIndex = prev.startIndex;
  } else if (isEmpty(next) && next.endIndex === body[body.length - 1]?.endIndex) {
    // The separator is the Doc's final paragraph, so take the one before the note instead.
    if (prev && isEmpty(prev)) startIndex = prev.startIndex;
    endIndex = note.endIndex;
  } else if (isEmpty(next)) {
    endIndex = next.endIndex;
  }
  return [
    { deleteNamedRange: { name: range.name } },
    { deleteContentRange: { range: { startIndex, endIndex } } },
  ];
}
