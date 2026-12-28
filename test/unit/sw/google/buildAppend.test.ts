import { describe, expect, it } from 'vitest';
import { buildAppend, type DocsRequest } from '../../../../src/sw/google/buildAppend';
import { AppError } from '../../../../src/shared/errors';
import { sanitize } from '../../../../src/shared/sanitize';
import { DOC_SIZE_LIMIT } from '../../../../src/shared/constants';
import { FakeDoc } from './docModel';

const starts: [string, string, string[]][] = [
  ['empty Doc', '\n', []],
  ['one paragraph', 'X\n', ['X\n']],
  ['ends with an empty paragraph', 'X\n\n', ['X\n', '\n']],
  ['heading text (same shape as plain text)', 'Title\n', ['Title\n']],
  ['bullet text (same shape as plain text)', 'item\n', ['item\n']],
];

describe('buildAppend', () => {
  describe.each(starts)('three appends from %s', (_name, start, kept) => {
    it('lays out [note][empty] and covers exactly each note', () => {
      const doc = new FakeDoc(start);
      const notes = ['one', 'two 😀 x', sanitize('thr\u0000ee\r\nfour\u0007')];
      notes.forEach((text, i) =>
        doc.apply(buildAppend(doc.state, { kind: 'text', text }, `r${i}`).requests),
      );

      const sep = start === '\n' ? [] : start.endsWith('\n\n') ? [] : ['\n'];
      const expected = [
        ...kept,
        ...sep,
        ...notes.flatMap((n) => [...n.split('\n').map((l) => l + '\n'), '\n']),
      ];
      expect(doc.paragraphs().map((p) => p.text)).toEqual(expected);
      notes.forEach((text, i) => expect(doc.slice(doc.ranges.get(`r${i}`)!)).toBe(text));
      expect(doc.text.endsWith('\n\n')).toBe(true);
    });
  });

  it('keeps emoji whole: ranges and indices count UTF-16 units', () => {
    const doc = new FakeDoc('\n');
    const plan = buildAppend(doc.state, { kind: 'text', text: '😀' }, 'r');
    doc.apply(plan.requests);
    expect(doc.ranges.get('r')).toEqual({ startIndex: 1, endIndex: 3 });
    expect(plan.endIndex).toBe(doc.state.endIndex);
  });

  it.each([
    ['\n', 1],
    ['X\n', 3], // after the user's own terminator
    ['X\n\n', 3], // the old empty paragraph is reset
  ])('resets all three styles over the same new range from %j', (start, from) => {
    const doc = new FakeDoc(start);
    const plan = buildAppend(doc.state, { kind: 'text', text: 'n' }, 'r');
    const range = { startIndex: from, endIndex: plan.endIndex };
    const find = (k: keyof DocsRequest) => plan.requests.find((r) => r[k])?.[k];
    expect(find('updateParagraphStyle')).toMatchObject({ range });
    expect(find('deleteParagraphBullets')).toEqual({ range });
    expect(find('updateTextStyle')).toMatchObject({ range });
  });

  it.each([
    ['empty Doc', '\n'],
    ['ends with text', 'X\n'],
    ['ends empty', 'X\n\n'],
  ])('appends an inline image from %s as its own paragraph with a width cap', (_n, start) => {
    const doc = new FakeDoc(start);
    const uri = 'https://drive.google.com/uc?export=download&id=f';
    const plan = buildAppend(doc.state, { kind: 'image', uri, widthCss: 1000 }, 'img');
    expect(plan.requests[1]).toMatchObject({
      insertInlineImage: { uri, objectSize: { width: { magnitude: 400, unit: 'PT' } } },
    });
    doc.apply(plan.requests);
    const kept = start === '\n' ? [] : ['X\n'];
    const sep = start === 'X\n' ? ['\n'] : start === 'X\n\n' ? ['\n'] : [];
    expect(doc.paragraphs().map((p) => p.text)).toEqual([...kept, ...sep, '\n', '\n']);
    expect(doc.slice(doc.ranges.get('img')!)).toBe('\uFFFC');
    expect(plan.endIndex).toBe(doc.state.endIndex);
  });

  it('scales down only', () => {
    const plan = buildAppend(
      { endIndex: 2, endsEmpty: true, contentWidthPt: 400 },
      { kind: 'image', uri: 'u', widthCss: 100 },
      'r',
    );
    expect(plan.requests[1]).toMatchObject({
      insertInlineImage: { objectSize: { width: { magnitude: 75 } } },
    });
  });

  it('fails fast on empty text', () => {
    expect(() => buildAppend(new FakeDoc('\n').state, { kind: 'text', text: '' }, 'r')).toThrow(
      AppError,
    );
  });

  it('flags a Doc only once the new end passes 80% of the size limit', () => {
    const at = (endIndex: number) =>
      buildAppend(
        { endIndex, endsEmpty: true, contentWidthPt: 400 },
        { kind: 'text', text: 'abc' },
        'r',
      );
    const limit = 0.8 * DOC_SIZE_LIMIT;
    // A 3-character note on an empty-ending Doc adds 5 units ("\n", text, "\n").
    expect(at(2).nearFull).toBe(false);
    expect(at(limit - 5).nearFull).toBe(false); // new end == limit exactly
    expect(at(limit - 4).nearFull).toBe(true);
  });
});
