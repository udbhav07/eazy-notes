// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capture, copy } from '../../../src/page/capture.ts';

function mount(html: string): HTMLElement {
  const parsed = new DOMParser().parseFromString(`<div id="root">${html}</div>`, 'text/html');
  document.body.replaceChildren(...parsed.body.childNodes);
  return document.getElementById('root')!;
}

function selectContents(node: Node): void {
  const range = document.createRange();
  range.selectNodeContents(node);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
}

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  (document.activeElement as HTMLElement | null)?.blur();
});

describe('capture', () => {
  it('returns empty plain text when nothing is selected', () => {
    mount('<p>text</p>');
    expect(capture()).toEqual({ plain: '' });
  });

  it('keeps headings, bold, italic and links as Markdown', () => {
    selectContents(
      mount(
        '<h2>Title</h2><p><strong>bold</strong> and <em>it</em> <a href="https://x.test/">link</a></p>',
      ),
    );
    expect(capture().markdown).toBe('## Title\n\n**bold** and _it_ [link](https://x.test/)');
  });

  it('keeps lists and fenced code blocks', () => {
    selectContents(mount('<ul><li>one</li><li>two</li></ul><pre><code>let a = 1;</code></pre>'));
    expect(capture().markdown).toBe('-   one\n-   two\n\n```\nlet a = 1;\n```');
  });

  it('converts tables with the GFM plugin', () => {
    selectContents(
      mount(
        '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
      ),
    );
    expect(capture().markdown).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |');
  });

  it('makes relative link and image URLs absolute', () => {
    selectContents(mount('<p><a href="/docs/page">docs</a> <img src="pic.png" alt="pic"></p>'));
    const base = new URL(document.baseURI);
    expect(capture().markdown).toBe(
      `[docs](${new URL('/docs/page', base).href}) ![pic](${new URL('pic.png', base).href})`,
    );
  });

  it('drops scripts and styles from the Markdown', () => {
    selectContents(mount('<p>keep</p><script>bad()</script><style>p{}</style>'));
    expect(capture().markdown).toBe('keep');
  });

  it('returns the selection text as plain', () => {
    selectContents(mount('<p>Hello <b>world</b></p>'));
    expect(capture().plain).toBe('Hello world');
  });

  it('reads a text box selection from its value, without Markdown', () => {
    const root = mount('<textarea id="t">first second third</textarea>');
    const box = root.querySelector('textarea')!;
    box.focus();
    box.setSelectionRange(6, 12);
    expect(capture()).toEqual({ plain: 'second' });
  });

  it('falls back to the page selection when a focused input has none', () => {
    const root = mount('<input id="i" value="abc"><p id="p">page text</p>');
    root.querySelector('input')!.focus();
    selectContents(root.querySelector('#p')!);
    expect(capture().plain).toBe('page text');
  });

  it('installs itself for executeScript in the isolated world', () => {
    expect(globalThis.eazyNotesCapture).toBe(capture);
  });
});

describe('copy', () => {
  it('runs the page copy command and is installed for the service worker', () => {
    const execCommand = vi.fn(() => true);
    document.execCommand = execCommand;
    copy();
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(globalThis.eazyNotesCopy).toBe(copy);
  });
});
