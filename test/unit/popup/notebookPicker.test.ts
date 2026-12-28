// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildChoices, notebookPicker } from '../../../src/popup/components/notebookPicker.ts';
import type { Notebook } from '../../../src/shared/types.ts';

const db = vi.hoisted(() => ({ listNotebooks: vi.fn() }));
vi.mock('../../../src/shared/db.ts', () => ({ listNotebooks: db.listNotebooks }));

function notebook(id: string, name: string, lastUsedAt: number): Notebook {
  return { id, name, nameKey: name.toLowerCase(), createdAt: 0, lastUsedAt };
}
const INBOX = notebook('inbox', 'Inbox', 30);
const REACT = notebook('react', 'React', 20);
const RUST = notebook('rust', 'Rust', 10);
const ALL = [RUST, INBOX, REACT];

describe('buildChoices', () => {
  it('lists the most recently used first', () => {
    const names = buildChoices(ALL, '', 'switcher', undefined).map((c) =>
      c.kind === 'notebook' ? c.notebook.name : c.kind,
    );
    expect(names).toEqual(['Inbox', 'React', 'Rust']);
  });

  it('filters without regard to case', () => {
    const matches = buildChoices(ALL, 'REA', 'switcher', undefined);
    expect(matches).toEqual([{ kind: 'notebook', notebook: REACT, disabled: false }]);
  });

  it('offers to create the typed text when nothing matches', () => {
    expect(buildChoices(ALL, 'Go', 'switcher', undefined)).toEqual([
      { kind: 'create', name: 'Go' },
    ]);
  });

  it('offers nothing for an empty query and no notebooks', () => {
    expect(buildChoices([], '', 'switcher', undefined)).toEqual([]);
  });

  it('disables the current notebook in move mode only', () => {
    const move = buildChoices(ALL, '', 'move', 'react');
    expect(move.map((c) => c.kind === 'notebook' && c.disabled)).toEqual([false, true, false]);
    const dropdown = buildChoices(ALL, '', 'switcher', 'react');
    expect(dropdown.every((c) => c.kind === 'notebook' && !c.disabled)).toBe(true);
  });

  it('adds "New notebook…" to the dropdown when nothing is typed', () => {
    expect(buildChoices(ALL, '', 'dropdown', undefined).at(-1)).toEqual({ kind: 'new' });
    expect(buildChoices(ALL, 'rea', 'dropdown', undefined).some((c) => c.kind === 'new')).toBe(
      false,
    );
  });
});

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

function press(input: HTMLElement, key: string): void {
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function open(options: Partial<Parameters<typeof notebookPicker>[0]> = {}) {
  const onPick = vi.fn(() => Promise.resolve(undefined));
  const onCreate = vi.fn(() => Promise.resolve(undefined));
  const onExit = vi.fn();
  const picker = notebookPicker({ mode: 'switcher', onPick, onCreate, onExit, ...options });
  document.body.replaceChildren(picker.element);
  picker.focus();
  await flush();
  const input = picker.element.querySelector('input') as HTMLInputElement;
  const optionTexts = (): (string | null)[] =>
    Array.from(picker.element.querySelectorAll('[role="option"]'), (o) => o.textContent);
  return { picker, input, onPick, onCreate, onExit, optionTexts };
}

beforeEach(() => {
  // jsdom does not implement scrolling.
  Element.prototype.scrollIntoView = vi.fn();
  db.listNotebooks.mockResolvedValue(ALL);
});

describe('notebookPicker', () => {
  it('focuses the search box and is an ARIA combobox over a listbox', async () => {
    const { input, picker } = await open();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('role')).toBe('combobox');
    expect(picker.element.querySelector('[role="listbox"]')?.id).toBe(
      input.getAttribute('aria-controls'),
    );
    expect(input.getAttribute('aria-activedescendant')).toBe('picker-option-0');
  });

  it('picks the highlighted notebook with Enter after typing', async () => {
    const { input, onPick, optionTexts } = await open();
    type(input, 'rea');
    expect(optionTexts()).toEqual(['React']);
    press(input, 'Enter');
    expect(onPick).toHaveBeenCalledExactlyOnceWith('react');
  });

  it('moves with the arrow keys and picks the second row', async () => {
    const { input, onPick } = await open();
    press(input, 'ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe('picker-option-1');
    press(input, 'ArrowUp');
    press(input, 'ArrowUp');
    expect(input.getAttribute('aria-activedescendant')).toBe('picker-option-0');
    press(input, 'ArrowDown');
    press(input, 'Enter');
    expect(onPick).toHaveBeenCalledExactlyOnceWith('react');
  });

  it('exits on Esc', async () => {
    const { input, onExit } = await open();
    press(input, 'Escape');
    expect(onExit).toHaveBeenCalledOnce();
  });

  it('offers Create "<typed>" and creates it on Enter', async () => {
    const { input, onCreate, optionTexts } = await open();
    type(input, 'Go');
    expect(optionTexts()).toEqual(['Create "Go"']);
    press(input, 'Enter');
    expect(onCreate).toHaveBeenCalledExactlyOnceWith('Go');
  });

  it('shows a name error inline and does not call onCreate', async () => {
    const { input, onCreate, picker } = await open();
    type(input, 'Go ');
    press(input, 'Enter');
    expect(onCreate).not.toHaveBeenCalled();
    expect(picker.element.querySelector('[role="alert"]')?.textContent).toBe(
      'Remove spaces at the start or end',
    );
  });

  it('shows the error text returned by the service', async () => {
    const { input, picker } = await open({
      onCreate: vi.fn(() => Promise.resolve('A notebook with this name already exists')),
    });
    type(input, 'Go');
    press(input, 'Enter');
    await flush();
    expect(picker.element.querySelector('[role="alert"]')?.textContent).toBe(
      'A notebook with this name already exists',
    );
    expect(input.disabled).toBe(false);
  });

  it('labels the current notebook in move mode and cannot pick it', async () => {
    const { input, onPick, optionTexts } = await open({ mode: 'move', current: 'inbox' });
    expect(optionTexts()).toEqual(['Inboxcurrent', 'React', 'Rust']);
    // The first enabled row is highlighted, so Enter skips the disabled current notebook.
    expect(input.getAttribute('aria-activedescendant')).toBe('picker-option-1');
    type(input, 'inbox');
    press(input, 'Enter');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('marks the active notebook', async () => {
    const { picker } = await open({ current: 'react' });
    expect(picker.element.querySelector('[aria-current="true"]')?.textContent).toBe('React');
  });

  it('creates through the "New notebook…" entry in the dropdown, and Esc steps back first', async () => {
    const { input, onCreate, onExit, optionTexts } = await open({ mode: 'dropdown' });
    expect(optionTexts().at(-1)).toBe('New notebook…');
    press(input, 'ArrowUp');
    for (let i = 0; i < 3; i++) press(input, 'ArrowDown');
    press(input, 'Enter');
    expect(input.getAttribute('aria-label')).toBe('New notebook…');
    press(input, 'Escape');
    expect(onExit).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-label')).toBe('Search notebooks');
    for (let i = 0; i < 3; i++) press(input, 'ArrowDown');
    press(input, 'Enter');
    type(input, 'Go');
    press(input, 'Enter');
    expect(onCreate).toHaveBeenCalledExactlyOnceWith('Go');
  });
});
