import { AppError } from '../../shared/errors';
import { DOC_ALMOST_FULL_RATIO, DOC_SIZE_LIMIT } from '../../shared/constants';

/** One Docs `batchUpdate` request; the builders only produce the shapes in Architecture §6.4. */
export interface DocRange {
  startIndex: number;
  endIndex: number;
}
export interface DocsRequest {
  insertText?: { location: { index: number }; text: string };
  insertInlineImage?: { location: { index: number }; uri: string; objectSize?: unknown };
  updateParagraphStyle?: { range: DocRange; paragraphStyle: unknown; fields: string };
  deleteParagraphBullets?: { range: DocRange };
  updateTextStyle?: { range: DocRange; textStyle: unknown; fields: string };
  createNamedRange?: { name: string; range: DocRange };
  deleteContentRange?: { range: DocRange };
  deleteNamedRange?: { name: string };
}

/** What the last read of the Doc says about its end (all indices in UTF-16 units). */
export interface DocEndState {
  /** `endIndex` of the last paragraph. */
  endIndex: number;
  /** The final paragraph holds no text. */
  endsEmpty: boolean;
  /** Content width in pt; caps the image width. */
  contentWidthPt: number;
}

export type AppendContent =
  { kind: 'text'; text: string } | { kind: 'image'; uri: string; widthCss: number };

export interface AppendPlan {
  requests: DocsRequest[];
  /** New `endIndex` once the requests have been applied. */
  endIndex: number;
  /** The Doc is past the M-47 warning size. */
  nearFull: boolean;
}

/**
 * Builds the requests that append one note as its own paragraph followed by an empty one (M-39, M-40).
 * `text` must already be sanitised. The user's own last paragraph is never restyled.
 */
export function buildAppend(
  state: DocEndState,
  content: AppendContent,
  rangeName: string,
): AppendPlan {
  if (content.kind === 'text' && content.text === '') throw new AppError('internal');
  const at = state.endIndex - 1;
  const emptyDoc = state.endsEmpty && state.endIndex === 2;
  const prefix = emptyDoc ? '' : state.endsEmpty ? '\n' : '\n\n';
  const start = at + prefix.length;
  const isText = content.kind === 'text';
  const noteLength = isText ? content.text.length : 1;
  const inserted = prefix + (isText ? content.text : '') + '\n';

  const requests: DocsRequest[] = [{ insertText: { location: { index: at }, text: inserted } }];
  if (!isText) {
    const width = Math.min(state.contentWidthPt, content.widthCss * 0.75);
    requests.push({
      insertInlineImage: {
        location: { index: start },
        uri: content.uri,
        objectSize: { width: { magnitude: width, unit: 'PT' } },
      },
    });
  }

  const endIndex = state.endIndex + inserted.length + (isText ? 0 : 1);
  // Reset from the first new paragraph; the user's last paragraph (non-empty case) ends at `at + 1`.
  const range = { startIndex: state.endsEmpty ? at : at + 1, endIndex };
  requests.push(
    {
      updateParagraphStyle: {
        range,
        paragraphStyle: { namedStyleType: 'NORMAL_TEXT' },
        fields: '*',
      },
    },
    { deleteParagraphBullets: { range } },
    { updateTextStyle: { range, textStyle: {}, fields: '*' } },
    {
      createNamedRange: {
        name: rangeName,
        range: { startIndex: start, endIndex: start + noteLength },
      },
    },
  );

  return { requests, endIndex, nearFull: endIndex > DOC_ALMOST_FULL_RATIO * DOC_SIZE_LIMIT };
}
