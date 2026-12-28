import { DOC_DEFAULT_CONTENT_WIDTH_PT, DOC_DEFAULT_MARGIN_PT } from '../../shared/constants.ts';
import { DOCS_API, GoogleError, googleRequest } from './client.ts';
import type { DocEndState, DocsRequest } from './buildAppend';
import type { BodyParagraph } from './buildRemove';

// The field masks of Architecture §7.4 (the remove read also asks for `revisionId`, which its write needs).
const PARAGRAPHS =
  'body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content))))';
const END_STATE_FIELDS = `revisionId,documentStyle,${PARAGRAPHS}`;
const REMOVE_FIELDS = `revisionId,namedRanges,${PARAGRAPHS}`;

interface Dimension {
  magnitude?: number;
}

interface RawDoc {
  revisionId: string;
  documentStyle?: {
    pageSize?: { width?: Dimension };
    marginLeft?: Dimension;
    marginRight?: Dimension;
  };
  namedRanges?: Record<
    string,
    { namedRanges: { name: string; ranges: { startIndex: number; endIndex: number }[] }[] }
  >;
  body?: {
    content?: {
      startIndex?: number;
      endIndex: number;
      paragraph?: { elements?: { textRun?: { content?: string } }[] };
    }[];
  };
}

export interface NamedRangeInfo {
  name: string;
  startIndex: number;
  endIndex: number;
}

const read = (docId: string, fields: string): Promise<RawDoc> =>
  googleRequest<RawDoc>(
    'GET',
    `${DOCS_API}/documents/${encodeURIComponent(docId)}?fields=${encodeURIComponent(fields)}`,
  );

/** `GET documents/{id}?fields=revisionId`: the cheap staleness check. */
export async function getRevisionId(docId: string): Promise<string> {
  return (await read(docId, 'revisionId')).revisionId;
}

function paragraphs(doc: RawDoc): { start: number; end: number; text: string; plain: boolean }[] {
  return (doc.body?.content ?? []).flatMap((item) => {
    if (!item.paragraph) return [];
    const elements = item.paragraph.elements ?? [];
    return [
      {
        start: item.startIndex ?? 0,
        end: item.endIndex,
        text: elements.map((e) => e.textRun?.content ?? '').join(''),
        // An image or other non-text element makes the paragraph non-empty.
        plain: elements.every((e) => e.textRun !== undefined),
      },
    ];
  });
}

/** `GET documents/{id}` for where `buildAppend` writes, plus the revision it was read at. */
export async function getEndState(docId: string): Promise<{ revisionId: string } & DocEndState> {
  const doc = await read(docId, END_STATE_FIELDS);
  const last = paragraphs(doc).at(-1);
  if (!last) throw new GoogleError(200, undefined, 'Doc has no body paragraphs');
  const style = doc.documentStyle;
  const width = style?.pageSize?.width?.magnitude;
  return {
    revisionId: doc.revisionId,
    endIndex: last.end,
    endsEmpty: last.plain && last.text === '\n',
    contentWidthPt:
      width === undefined
        ? DOC_DEFAULT_CONTENT_WIDTH_PT
        : width -
          (style?.marginLeft?.magnitude ?? DOC_DEFAULT_MARGIN_PT) -
          (style?.marginRight?.magnitude ?? DOC_DEFAULT_MARGIN_PT),
  };
}

/** `GET documents/{id}?fields=namedRanges`: for the lost-reply check. */
export async function getNamedRanges(docId: string): Promise<NamedRangeInfo[]> {
  return flatten((await read(docId, 'namedRanges')).namedRanges);
}

function flatten(raw: RawDoc['namedRanges']): NamedRangeInfo[] {
  return Object.values(raw ?? {}).flatMap((group) =>
    group.namedRanges.flatMap(({ name, ranges }) =>
      ranges.map((r) => ({ name, startIndex: r.startIndex, endIndex: r.endIndex })),
    ),
  );
}

/** `GET documents/{id}` for a note removal: ranges and body paragraphs (text from text runs only). */
export async function getRemoveState(
  docId: string,
): Promise<{ revisionId: string; namedRanges: NamedRangeInfo[]; body: BodyParagraph[] }> {
  const doc = await read(docId, REMOVE_FIELDS);
  return {
    revisionId: doc.revisionId,
    namedRanges: flatten(doc.namedRanges),
    body: paragraphs(doc).map(({ start, end, text }) => ({
      startIndex: start,
      endIndex: end,
      text,
    })),
  };
}

/**
 * `POST documents/{id}:batchUpdate` guarded by `requiredRevisionId`. Returns the new revision id; if the reply
 * lacks it (R-22) one extra read fetches it. A stale revision throws `GoogleError` 400 "does not match the latest revision".
 */
export async function batchUpdate(
  docId: string,
  requests: DocsRequest[],
  requiredRevisionId: string,
): Promise<string> {
  const reply = await googleRequest<{ writeControl?: { requiredRevisionId?: string } }>(
    'POST',
    `${DOCS_API}/documents/${encodeURIComponent(docId)}:batchUpdate`,
    { json: { requests, writeControl: { requiredRevisionId } } },
  );
  return reply.writeControl?.requiredRevisionId ?? (await getRevisionId(docId));
}
