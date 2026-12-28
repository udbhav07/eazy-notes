import { describe, expect, it } from 'vitest';
import { AppError } from '../../../../src/shared/errors';
import { buildAppend } from '../../../../src/sw/google/buildAppend';
import { buildRemove } from '../../../../src/sw/google/buildRemove';
import { FakeDoc } from './docModel';

function docWith(...notes: string[]): FakeDoc {
  const doc = new FakeDoc('\n');
  notes.forEach((text, i) =>
    doc.apply(buildAppend(doc.state, { kind: 'text', text }, `r${i}`).requests),
  );
  return doc;
}

function remove(doc: FakeDoc, name: string): void {
  const r = doc.ranges.get(name)!;
  doc.apply(buildRemove({ name, ...r }, doc.paragraphs()));
}

describe('buildRemove', () => {
  it.each([0, 1, 2])('removes note %i with its separator and keeps the final newline', (n) => {
    const doc = docWith('a', 'b', 'c');
    remove(doc, `r${n}`);
    const left = ['a', 'b', 'c'].filter((_, i) => i !== n);
    expect(doc.text).toBe(left.map((t) => t + '\n\n').join(''));
    expect(doc.ranges.has(`r${n}`)).toBe(false);
  });

  it('leaves the lone final newline when the only note goes', () => {
    const doc = docWith('only');
    remove(doc, 'r0');
    expect(doc.text).toBe('\n');
  });

  it('keeps the other ranges exact', () => {
    const doc = docWith('a', 'bb');
    remove(doc, 'r0');
    expect(doc.slice(doc.ranges.get('r1')!)).toBe('bb');
  });

  it('removes a multi-paragraph note and an emoji note', () => {
    const doc = docWith('x', 'l1\nl2 😀', 'y');
    remove(doc, 'r1');
    expect(doc.text).toBe('x\n\ny\n\n');
  });

  it('removes an image note', () => {
    const doc = new FakeDoc('\n');
    doc.apply(buildAppend(doc.state, { kind: 'text', text: 'a' }, 'r0').requests);
    doc.apply(buildAppend(doc.state, { kind: 'image', uri: 'u', widthCss: 10 }, 'img').requests);
    remove(doc, 'img');
    expect(doc.text).toBe('a\n\n');
  });

  it('emits deleteNamedRange in the same batch', () => {
    const doc = docWith('a');
    const r = doc.ranges.get('r0')!;
    expect(buildRemove({ name: 'r0', ...r }, doc.paragraphs())[0]).toEqual({
      deleteNamedRange: { name: 'r0' },
    });
  });

  it('keeps the final newline when the note is the final paragraph, taking the empty one before it', () => {
    const doc = new FakeDoc('a\n\nb\n');
    doc.ranges.set('r', { startIndex: 4, endIndex: 5 });
    remove(doc, 'r');
    expect(doc.text).toBe('a\n\n');
  });

  it('removes only the note when the user typed right after it', () => {
    const doc = docWith('a', 'b');
    const r = doc.ranges.get('r0')!;
    doc.text = doc.text.replace('a\n\n', 'a\nuser\n');
    doc.apply(buildRemove({ name: 'r0', ...r }, doc.paragraphs()));
    expect(doc.text).toBe('user\nb\n\n');
  });

  it('throws when the range is outside the body', () => {
    expect(() =>
      buildRemove({ name: 'x', startIndex: 50, endIndex: 60 }, new FakeDoc('\n').paragraphs()),
    ).toThrow(AppError);
  });
});
