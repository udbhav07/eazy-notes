// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../../../src/page/ui.ts';

const VISIBLE_MS = 4000;
const FADE_MS = 200;
const FRAME_MS = 16;

let roots: ShadowRoot[] = [];
let attachShadow: ReturnType<typeof vi.fn>;

function hosts(): NodeListOf<Element> {
  return document.querySelectorAll('eazy-notes-toast');
}

function status(): HTMLElement {
  const found = roots.at(-1)?.querySelector<HTMLElement>('[role="status"]');
  if (!found) throw new Error('no toast status element');
  return found;
}

beforeEach(() => {
  vi.useFakeTimers();
  roots = [];
  const attach = Object.getOwnPropertyDescriptor(Element.prototype, 'attachShadow')?.value as (
    this: Element,
    init: ShadowRootInit,
  ) => ShadowRoot;
  attachShadow = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
    this: Element,
    init: ShadowRootInit,
  ) {
    const root = attach.call(this, init);
    roots.push(root);
    return root;
  });
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('toast', () => {
  it('uses a closed shadow root with adopted styles and a polite status role', () => {
    toast('Added to Inbox notes');
    expect(attachShadow).toHaveBeenCalledWith({ mode: 'closed' });
    expect(roots[0]?.adoptedStyleSheets).toHaveLength(1);
    expect(status().getAttribute('aria-live')).toBe('polite');
  });

  it('creates the host empty and fills the text on the next frame', () => {
    toast('Added to Inbox notes');
    expect(status().textContent).toBe('');
    vi.advanceTimersByTime(FRAME_MS);
    expect(status().textContent).toBe('Added to Inbox notes');
  });

  it('shows the second line under the first', () => {
    toast('Added to Inbox notes', "2 notes didn't sync. Open eazy-notes to retry.");
    vi.advanceTimersByTime(FRAME_MS);
    expect(Array.from(status().children, (line) => line.textContent)).toEqual([
      'Added to Inbox notes',
      "2 notes didn't sync. Open eazy-notes to retry.",
    ]);
  });

  it('treats text as text, never as markup', () => {
    toast('<img src=x onerror=alert(1)>');
    vi.advanceTimersByTime(FRAME_MS);
    expect(status().querySelector('img')).toBeNull();
    expect(status().textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('replaces the text of the showing toast instead of stacking', () => {
    toast('first');
    vi.advanceTimersByTime(VISIBLE_MS - FRAME_MS);
    toast('second');
    vi.advanceTimersByTime(FRAME_MS);
    expect(hosts()).toHaveLength(1);
    expect(status().textContent).toBe('second');
    vi.advanceTimersByTime(VISIBLE_MS - FRAME_MS - 1);
    expect(hosts()).toHaveLength(1);
  });

  it('stays up for the time it is given, then fades', () => {
    toast("Couldn't read the selection. Try again.", undefined, 5000);
    vi.advanceTimersByTime(4999);
    expect(status().classList.contains('fading')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(status().classList.contains('fading')).toBe(true);
  });

  it('fades after about 4 s and is then fully removed', () => {
    toast('Added to Inbox notes');
    vi.advanceTimersByTime(VISIBLE_MS);
    expect(status().classList.contains('fading')).toBe(true);
    vi.advanceTimersByTime(FADE_MS);
    expect(hosts()).toHaveLength(0);
    expect(globalThis.eazyNotesToast).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never takes focus', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    toast('Added to Inbox notes');
    vi.advanceTimersByTime(FRAME_MS);
    expect(document.activeElement).toBe(button);
    expect(status().hasAttribute('tabindex')).toBe(false);
    button.remove();
  });

  it('recreates the host if the page removed it', () => {
    toast('first');
    hosts()[0]?.remove();
    toast('second');
    vi.advanceTimersByTime(FRAME_MS);
    expect(hosts()).toHaveLength(1);
    expect(status().textContent).toBe('second');
  });
});
