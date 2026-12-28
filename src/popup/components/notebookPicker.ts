import { createNotebookNamed, errorMessage, text } from '../../shared/copy.ts';
import { listNotebooks } from '../../shared/db.ts';
import { AppError } from '../../shared/errors.ts';
import { validateNotebookName } from '../../shared/names.ts';
import type { Notebook } from '../../shared/types.ts';

/** Where the picker is used: hotkey switcher, header dropdown, or a note's "Move to…". */
export type PickerMode = 'switcher' | 'dropdown' | 'move';

export type PickerOptions = {
  mode: PickerMode;
  /** Highlighted as the active notebook; in move mode, the note's notebook (not pickable). */
  current?: string;
  /** Resolve with an error text to show inline, or nothing on success. */
  onPick: (notebookId: string) => Promise<string | undefined>;
  onCreate: (name: string) => Promise<string | undefined>;
  onExit: () => void;
};

export type Choice =
  | { kind: 'notebook'; notebook: Notebook; disabled: boolean }
  | { kind: 'create'; name: string }
  | { kind: 'new' };

/** Notebooks matching `query`, most recently used first (M-18); a create entry when none match. */
export function buildChoices(
  notebooks: readonly Notebook[],
  query: string,
  mode: PickerMode,
  current: string | undefined,
): Choice[] {
  const needle = query.trim().toLowerCase();
  const matching = notebooks
    .filter((notebook) => notebook.name.toLowerCase().includes(needle))
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .map((notebook): Choice => ({
      kind: 'notebook',
      notebook,
      disabled: mode === 'move' && notebook.id === current,
    }));
  if (matching.length > 0)
    return mode === 'dropdown' && needle === '' ? [...matching, { kind: 'new' }] : matching;
  return needle === '' ? [] : [{ kind: 'create', name: query }];
}

const isEnabled = (choice: Choice): boolean => choice.kind !== 'notebook' || !choice.disabled;

function describe(choice: Choice): string {
  if (choice.kind === 'new') return text.newNotebook;
  if (choice.kind === 'create') return createNotebookNamed(choice.name);
  return choice.notebook.name;
}

/**
 * The notebook picker (M-16, M-18): an ARIA combobox (input + listbox). Arrow keys move,
 * Enter picks, Esc exits. Call `focus()` once it is in the page.
 */
export function notebookPicker(options: PickerOptions): {
  element: HTMLElement;
  focus: () => void;
} {
  let notebooks: Notebook[] = [];
  let choices: Choice[] = [];
  let highlighted = -1;
  let creating = false;
  let busy = false;

  const element = document.createElement('div');
  element.className = 'picker';
  const input = document.createElement('input');
  input.type = 'text';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'picker-list');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-label', text.searchNotebooks);
  input.setAttribute('aria-describedby', 'picker-error');
  input.autocomplete = 'off';
  const list = document.createElement('ul');
  list.id = 'picker-list';
  list.className = 'picker-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', text.sectionNotebooks);
  const error = document.createElement('p');
  error.id = 'picker-error';
  error.className = 'picker-error';
  error.setAttribute('role', 'alert');
  element.append(input, error, list);

  const setHighlight = (index: number): void => {
    highlighted = index;
    list.querySelectorAll<HTMLElement>('[role="option"]').forEach((option, i) => {
      option.setAttribute('aria-selected', String(i === index));
      if (i === index) {
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      }
    });
    if (index < 0) input.removeAttribute('aria-activedescendant');
  };

  const move = (step: 1 | -1): void => {
    for (let i = highlighted + step; i >= 0 && i < choices.length; i += step) {
      if (choices[i] && isEnabled(choices[i] as Choice)) return setHighlight(i);
    }
  };

  const showError = (message: string): void => {
    error.textContent = message;
  };

  const run = async (task: Promise<string | undefined>): Promise<void> => {
    busy = true;
    input.disabled = true;
    try {
      const failure = await task;
      if (failure !== undefined) showError(failure);
    } finally {
      busy = false;
      input.disabled = false;
      input.focus();
    }
  };

  const create = async (name: string): Promise<void> => {
    try {
      validateNotebookName(name);
    } catch (thrown) {
      const code = thrown instanceof AppError ? thrown.code : 'internal';
      showError(errorMessage(code, 'other'));
      return;
    }
    await run(options.onCreate(name));
  };

  const activate = (index: number): void => {
    const choice = choices[index];
    if (busy || !choice || !isEnabled(choice)) return;
    showError('');
    if (choice.kind === 'notebook') void run(options.onPick(choice.notebook.id));
    else if (choice.kind === 'create') void create(choice.name);
    else startCreating();
  };

  const render = (): void => {
    list.hidden = creating;
    if (creating) return setHighlight(-1);
    choices = buildChoices(notebooks, input.value, options.mode, options.current);
    list.replaceChildren(
      ...choices.map((choice, index) => {
        const option = document.createElement('li');
        option.id = `picker-option-${index}`;
        option.className = 'picker-option';
        option.setAttribute('role', 'option');
        option.append(describe(choice));
        if (choice.kind === 'notebook') {
          if (choice.disabled) {
            option.setAttribute('aria-disabled', 'true');
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = text.current;
            option.append(tag);
          } else if (choice.notebook.id === options.current) {
            option.setAttribute('aria-current', 'true');
            option.classList.add('active-notebook');
          }
        }
        option.addEventListener('click', () => activate(index));
        return option;
      }),
    );
    setHighlight(choices.findIndex(isEnabled));
  };

  function startCreating(): void {
    creating = true;
    input.value = '';
    input.setAttribute('aria-label', text.newNotebook);
    input.placeholder = text.newNotebook;
    input.setAttribute('aria-expanded', 'false');
    render();
    // A click on the entry moved focus away from the field.
    input.focus();
  }

  const stopCreating = (): void => {
    creating = false;
    input.value = '';
    input.setAttribute('aria-label', text.searchNotebooks);
    input.placeholder = '';
    input.setAttribute('aria-expanded', 'true');
    showError('');
    render();
  };

  input.addEventListener('input', () => {
    showError('');
    render();
  });
  input.addEventListener('keydown', (event) => {
    if (busy) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (creating) void create(input.value);
      else activate(highlighted);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (creating) stopCreating();
      else options.onExit();
    }
  });

  listNotebooks().then(
    (loaded) => {
      notebooks = loaded;
      render();
    },
    (failure: unknown) => {
      console.error('[popup] notebook list read failed', failure);
      showError(errorMessage('internal', 'other'));
    },
  );
  return { element, focus: () => input.focus() };
}
