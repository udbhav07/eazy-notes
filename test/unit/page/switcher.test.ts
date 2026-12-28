// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { switcher, type SwitcherLabels } from '../../../src/page/switcher.ts';

const NOTEBOOKS = [
  { id: 'inbox', name: 'Inbox' },
  { id: 'react', name: 'React' },
  { id: 'rust', name: 'Rust' },
];
const LABELS: SwitcherLabels = {
  search: 'Search notebooks',
  createBefore: 'Create "',
  createAfter: '"',
};

const SELF_CLOSE_MS = 240_000;

let roots: ShadowRoot[];
let attachShadow: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.querySelector('eazy-notes-switcher')?.remove();
  globalThis.eazyNotesSwitcher = undefined;
});

function input(): HTMLInputElement {
  const found = roots.at(-1)?.querySelector('input');
  if (!found) throw new Error('no switcher input');
  return found;
}

const options = (): (string | null)[] =>
  Array.from(roots.at(-1)?.querySelectorAll('[role="option"]') ?? [], (o) => o.textContent);

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  input().dispatchEvent(event);
  return event;
}

function type(value: string): void {
  input().value = value;
  input().dispatchEvent(new Event('input'));
}

describe('switcher', () => {
  it('draws a combobox over a closed shadow root with every notebook', () => {
    void switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    expect(attachShadow).toHaveBeenCalledWith({ mode: 'closed' });
    expect(input().getAttribute('role')).toBe('combobox');
    expect(input().getAttribute('aria-label')).toBe('Search notebooks');
    expect(options()).toEqual(['Inbox', 'React', 'Rust']);
    expect(roots.at(-1)?.querySelector('.active')?.textContent).toBe('Inbox');
  });

  it('resolves with the notebook picked after typing, then removes itself', async () => {
    const result = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    type('REA');
    expect(options()).toEqual(['React']);
    press('Enter');
    await expect(result).resolves.toEqual({ pick: 'react' });
    expect(document.querySelector('eazy-notes-switcher')).toBeNull();
  });

  it('moves with the arrow keys', async () => {
    const result = switcher(NOTEBOOKS, undefined, LABELS, SELF_CLOSE_MS);
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowUp');
    press('Enter');
    await expect(result).resolves.toEqual({ pick: 'react' });
  });

  it('offers to create the typed text when nothing matches', async () => {
    const result = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    type('Go');
    expect(options()).toEqual(['Create "Go"']);
    press('Enter');
    await expect(result).resolves.toEqual({ create: 'Go' });
  });

  it('resolves null on Esc and on a click outside', async () => {
    const escaped = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    press('Escape');
    await expect(escaped).resolves.toBeNull();

    const clicked = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await expect(clicked).resolves.toBeNull();
    expect(document.querySelector('eazy-notes-switcher')).toBeNull();
  });

  it('does not stack a second switcher', async () => {
    void switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    await expect(switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS)).resolves.toBeNull();
    expect(document.querySelectorAll('eazy-notes-switcher')).toHaveLength(1);
  });

  it('opens again when the earlier switcher was removed by the page', () => {
    void switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    document.querySelector('eazy-notes-switcher')?.remove();
    void switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    expect(document.querySelectorAll('eazy-notes-switcher')).toHaveLength(1);
  });

  it('drops aria-activedescendant when nothing is listed', () => {
    void switcher([], undefined, LABELS, SELF_CLOSE_MS);
    expect(input().hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('keeps typed keys from reaching the page', () => {
    void switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    const reached = vi.fn();
    document.addEventListener('keydown', reached);
    press('a');
    document.removeEventListener('keydown', reached);
    expect(reached).not.toHaveBeenCalled();
  });

  it('gives focus back to the page element that had it', async () => {
    const field = document.createElement('textarea');
    document.body.append(field);
    field.focus();
    const result = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    press('Escape');
    await result;
    expect(document.activeElement).toBe(field);
    field.remove();
  });

  it('closes itself silently when nobody picks, restoring focus', async () => {
    vi.useFakeTimers();
    const field = document.createElement('textarea');
    document.body.append(field);
    field.focus();
    const result = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    vi.advanceTimersByTime(SELF_CLOSE_MS - 1);
    expect(document.querySelector('eazy-notes-switcher')).not.toBeNull();
    vi.advanceTimersByTime(1);
    await expect(result).resolves.toBeNull();
    expect(document.querySelector('eazy-notes-switcher')).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(globalThis.eazyNotesSwitcher).toBeUndefined();
    field.remove();
  });

  it('does not close a second time after a pick', async () => {
    vi.useFakeTimers();
    const result = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    press('Enter');
    await expect(result).resolves.toEqual({ pick: 'inbox' });
    // A leaked first timer would fire inside the second switcher's window and clear its global.
    vi.advanceTimersByTime(1000);
    const next = switcher(NOTEBOOKS, 'inbox', LABELS, SELF_CLOSE_MS);
    const host = document.querySelector('eazy-notes-switcher');
    vi.advanceTimersByTime(SELF_CLOSE_MS - 1);
    expect(host).not.toBeNull();
    expect(globalThis.eazyNotesSwitcher).toBe(host);
    press('Escape');
    await next;
  });
});
