import type { BodyParagraph } from '../../../../src/sw/google/buildRemove';
import type { DocEndState, DocsRequest } from '../../../../src/sw/google/buildAppend';

/** Minimal Doc: a string whose index 1 is its first character; U+FFFC stands for an inline image. */
export class FakeDoc {
  ranges = new Map<string, { startIndex: number; endIndex: number }>();
  text: string;
  constructor(text: string) {
    this.text = text;
  }

  get state(): DocEndState {
    const last = this.paragraphs().at(-1)!;
    return {
      endIndex: this.text.length + 1,
      contentWidthPt: 400,
      endsEmpty: last.text === '\n' && last.endIndex - last.startIndex === 1,
    };
  }

  paragraphs(): BodyParagraph[] {
    const out: BodyParagraph[] = [];
    let start = 1;
    for (const line of this.text.split(/(?<=\n)/)) {
      out.push({
        startIndex: start,
        endIndex: start + line.length,
        text: line.replaceAll('\uFFFC', ''),
      });
      start += line.length;
    }
    return out;
  }

  slice(r: { startIndex: number; endIndex: number }): string {
    return this.text.slice(r.startIndex - 1, r.endIndex - 1);
  }

  apply(requests: DocsRequest[]): void {
    for (const r of requests) {
      if (r.insertText) this.insert(r.insertText.location.index, r.insertText.text);
      else if (r.insertInlineImage) this.insert(r.insertInlineImage.location.index, '\uFFFC');
      else if (r.createNamedRange)
        this.ranges.set(r.createNamedRange.name, r.createNamedRange.range);
      else if (r.deleteNamedRange) this.ranges.delete(r.deleteNamedRange.name);
      else if (r.deleteContentRange) this.remove(r.deleteContentRange.range);
    }
  }

  private insert(index: number, s: string): void {
    this.text = this.text.slice(0, index - 1) + s + this.text.slice(index - 1);
    for (const range of this.ranges.values()) {
      if (range.startIndex >= index) range.startIndex += s.length;
      if (range.endIndex > index) range.endIndex += s.length;
    }
  }

  private remove({ startIndex, endIndex }: { startIndex: number; endIndex: number }): void {
    this.text = this.text.slice(0, startIndex - 1) + this.text.slice(endIndex - 1);
    const shift = (i: number) =>
      i >= endIndex ? i - (endIndex - startIndex) : Math.min(i, startIndex);
    for (const range of this.ranges.values()) {
      range.startIndex = shift(range.startIndex);
      range.endIndex = shift(range.endIndex);
    }
  }
}
