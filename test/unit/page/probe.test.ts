// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { probe } from '../../../src/page/probe.ts';

function mount(html: string): void {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...parsed.body.childNodes);
}

function selectText(node: Node): void {
  const range = document.createRange();
  range.selectNodeContents(node);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
}

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  (document.activeElement as HTMLElement | null)?.blur();
  vi.unstubAllGlobals();
});

describe('probe', () => {
  it('reports the trimmed selection length without any page text', () => {
    mount('<p id="p">  hello world  </p>');
    selectText(document.getElementById('p')!);
    const facts = probe();
    expect(facts.selLen).toBe('hello world'.length);
    expect(JSON.stringify(facts)).not.toContain('hello');
  });

  it('reports 0 for a whitespace-only selection', () => {
    mount('<p id="p">   </p>');
    selectText(document.getElementById('p')!);
    expect(probe().selLen).toBe(0);
  });

  it('reads the selection length of a text box from its value', () => {
    mount('<textarea id="t">abc def</textarea>');
    const box = document.getElementById('t') as HTMLTextAreaElement;
    box.focus();
    box.setSelectionRange(4, 7);
    expect(probe()).toMatchObject({ selLen: 3, activeTag: 'TEXTAREA', isPassword: false });
  });

  it('reports an input type without text selection as unreadable', () => {
    mount('<input id="n" type="number" value="42">');
    document.getElementById('n')!.focus();
    expect(probe()).toMatchObject({ selLen: 0, activeTag: 'INPUT' });
  });

  it.each([
    '<input id="f" type="password" value="secret">',
    '<input id="f" autocomplete="current-password" value="secret">',
    '<input id="f" autocomplete="section-login new-password" value="secret">',
    '<input id="f" autocomplete="one-time-code" value="123456">',
  ])('flags a focused secret field and hides its selection: %s', (html) => {
    mount(html);
    const field = document.getElementById('f') as HTMLInputElement;
    field.focus();
    field.select();
    expect(probe()).toMatchObject({ isPassword: true, selLen: 0 });
  });

  it('follows focus through shadow roots', () => {
    mount('<div id="host"></div>');
    const root = document.getElementById('host')!.attachShadow({ mode: 'open' });
    const field = document.createElement('input');
    field.type = 'password';
    root.append(field);
    field.focus();
    expect(probe()).toMatchObject({ activeTag: 'INPUT', isPassword: true });
  });

  it('treats a focused canvas as canvas-like', () => {
    mount('<canvas id="c" tabindex="0"></canvas>');
    document.getElementById('c')!.focus();
    expect(probe()).toMatchObject({ activeTag: 'CANVAS', isCanvasLike: true });
  });

  it.each(['about:blank', 'about:srcdoc'])(
    'treats a focused, empty textarea in an %s frame as canvas-like (Docs)',
    (href) => {
      vi.stubGlobal('location', { href });
      mount('<textarea id="t"></textarea>');
      document.getElementById('t')!.focus();
      expect(probe().isCanvasLike).toBe(true);
    },
  );

  it('does not treat a focused, empty text input in an about:blank frame as canvas-like', () => {
    vi.stubGlobal('location', { href: 'about:blank' });
    mount('<input id="t" type="text">');
    document.getElementById('t')!.focus();
    expect(probe().isCanvasLike).toBe(false);
  });

  // jsdom has no isContentEditable, so the tests set it the way Chrome reports it.
  function focusContentEditable(): void {
    mount('<div id="e" contenteditable="true" tabindex="0"></div>');
    const editor = document.getElementById('e')!;
    Object.defineProperty(editor, 'isContentEditable', { value: true });
    editor.focus();
  }

  it.each(['about:blank', 'about:srcdoc'])(
    'treats a focused, empty contenteditable in an %s frame as canvas-like (Docs)',
    (href) => {
      vi.stubGlobal('location', { href });
      focusContentEditable();
      expect(probe()).toMatchObject({ activeTag: 'DIV', isCanvasLike: true });
    },
  );

  it('does not treat an empty contenteditable on a normal page as canvas-like (Gmail)', () => {
    focusContentEditable();
    expect(probe()).toMatchObject({ activeTag: 'DIV', isCanvasLike: false });
  });

  it('does not treat an empty text box on a normal page as canvas-like', () => {
    mount('<textarea id="t"></textarea>');
    document.getElementById('t')!.focus();
    expect(probe().isCanvasLike).toBe(false);
  });

  it('reports the focus and content type of an HTML page', () => {
    mount('<p>text</p>');
    expect(probe()).toMatchObject({ isPdf: false, activeTag: 'BODY', isPassword: false });
    expect(typeof probe().hasFocus).toBe('boolean');
  });

  it('flags a PDF document', () => {
    vi.spyOn(document, 'contentType', 'get').mockReturnValue('application/pdf');
    expect(probe().isPdf).toBe(true);
    vi.restoreAllMocks();
  });
});
