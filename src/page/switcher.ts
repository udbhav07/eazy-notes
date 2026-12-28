export type SwitcherNotebook = { id: string; name: string };
export type SwitcherLabels = { search: string; createBefore: string; createAfter: string };
/** What the user chose: a notebook, a new name to create, or nothing (Esc, click outside). */
export type SwitcherChoice = { pick: string } | { create: string } | null;

declare global {
  // The switcher's host while it is on screen, so a second hotkey press doesn't stack a second one.
  var eazyNotesSwitcher: HTMLElement | undefined;
}

/**
 * In-page quick switcher drawn top right; used only when `action.openPopup()` is refused (R-2).
 * Injected with executeScript({ func: switcher, args }), so it must stay self-contained: no
 * imports and no references outside its own body. The returned choice goes back to the service
 * worker, which does the saving, because page scripts can't message it (§7.2).
 */
export function switcher(
  notebooks: SwitcherNotebook[],
  activeId: string | undefined,
  labels: SwitcherLabels,
  selfCloseMs: number,
): Promise<SwitcherChoice> {
  const STYLES = `
    :host { all: initial !important; position: fixed !important; top: 16px !important;
      right: 16px !important; z-index: 2147483647 !important; display: block !important; }
    .box { width: 280px; padding: 8px; border-radius: 8px; background: #fff; color: #1f2328;
      font: 14px/1.4 system-ui, sans-serif; box-shadow: 0 2px 12px rgb(0 0 0 / 35%); }
    input { box-sizing: border-box; width: 100%; padding: 6px 8px; font: inherit; color: inherit;
      background: #fff; border: 1px solid #8c959f; border-radius: 4px; }
    ul { margin: 6px 0 0; padding: 0; list-style: none; max-height: 240px; overflow-y: auto; }
    li { padding: 6px 8px; border-radius: 4px; cursor: pointer; }
    li[aria-selected='true'] { background: #0b57d0; color: #fff; }
    li.active { font-weight: 600; }
  `;
  if (globalThis.eazyNotesSwitcher?.isConnected) return Promise.resolve(null);

  return new Promise<SwitcherChoice>((resolve) => {
    const previous = document.activeElement;
    // Focusing the field clears a text selection in the page; put it back when closing.
    const selection = getSelection();
    const ranges = Array.from({ length: selection?.rangeCount ?? 0 }, (_, i) =>
      selection?.getRangeAt(i).cloneRange(),
    );
    const host = document.createElement('eazy-notes-switcher');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];
    const box = document.createElement('div');
    box.className = 'box';
    const input = document.createElement('input');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'list');
    input.setAttribute('aria-label', labels.search);
    input.autocomplete = 'off';
    const list = document.createElement('ul');
    list.id = 'list';
    list.setAttribute('role', 'listbox');
    box.append(input, list);
    root.append(box);
    globalThis.eazyNotesSwitcher = host;

    type Row = { label: string; choice: SwitcherChoice; active: boolean };
    let rows: Row[] = [];
    let highlighted = 0;

    const finish = (choice: SwitcherChoice) => {
      clearTimeout(closeTimer);
      document.removeEventListener('pointerdown', outside, true);
      host.remove();
      globalThis.eazyNotesSwitcher = undefined;
      selection?.removeAllRanges();
      ranges.forEach((range) => range && selection?.addRange(range));
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
      resolve(choice);
    };
    // Nobody picked: leave quietly, so a stuck worker can't leave the switcher on screen for good.
    const closeTimer = setTimeout(() => finish(null), selfCloseMs);
    const outside = (event: Event) => {
      if (event.target !== host) finish(null);
    };

    const render = () => {
      const typed = input.value;
      const needle = typed.trim().toLowerCase();
      rows = notebooks
        .filter((notebook) => notebook.name.toLowerCase().includes(needle))
        .map((notebook) => ({
          label: notebook.name,
          choice: { pick: notebook.id },
          active: notebook.id === activeId,
        }));
      if (rows.length === 0 && needle !== '') {
        rows = [
          {
            label: labels.createBefore + typed + labels.createAfter,
            choice: { create: typed },
            active: false,
          },
        ];
      }
      highlighted = 0;
      list.replaceChildren(
        ...rows.map((row, index) => {
          const item = document.createElement('li');
          item.id = `option-${index}`;
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', String(index === highlighted));
          if (row.active) item.className = 'active';
          item.textContent = row.label;
          item.addEventListener('click', () => finish(row.choice));
          return item;
        }),
      );
      if (rows.length > 0) input.setAttribute('aria-activedescendant', 'option-0');
      else input.removeAttribute('aria-activedescendant');
    };

    const highlight = (next: number) => {
      highlighted = next;
      list.querySelectorAll('li').forEach((item, index) => {
        item.setAttribute('aria-selected', String(index === next));
      });
      input.setAttribute('aria-activedescendant', `option-${next}`);
    };

    input.addEventListener('input', render);
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'ArrowDown' && highlighted < rows.length - 1) highlight(highlighted + 1);
      else if (event.key === 'ArrowUp' && highlighted > 0) highlight(highlighted - 1);
      else if (event.key === 'Enter') finish(rows[highlighted]?.choice ?? null);
      else if (event.key === 'Escape') finish(null);
      else return;
      event.preventDefault();
    });
    for (const type of ['keyup', 'keypress']) {
      input.addEventListener(type, (event) => event.stopPropagation());
    }
    document.addEventListener('pointerdown', outside, true);

    render();
    document.documentElement.append(host);
    input.focus();
  });
}
