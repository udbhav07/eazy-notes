import { didntSync, text, waiting } from '../../shared/copy.ts';

export type HeaderState = { notebookName: string; waiting: number; failed: number };
export type HeaderHandlers = {
  onSettings: () => void;
  onFailed: () => void;
  onNotebook: () => void;
};

/** Active notebook and waiting/failed counts on one line, plus the Settings button (M-29). */
export function header(handlers: HeaderHandlers): {
  element: HTMLElement;
  update: (state: HeaderState) => void;
} {
  const element = document.createElement('header');
  const line = document.createElement('p');
  line.className = 'status-line';
  const settings = document.createElement('button');
  settings.type = 'button';
  settings.className = 'icon-button';
  settings.textContent = '⚙';
  settings.setAttribute('aria-label', text.settings);
  settings.addEventListener('click', handlers.onSettings);
  element.append(line, settings);

  // Built once, so keyboard focus survives every update.
  const notebook = document.createElement('button');
  notebook.type = 'button';
  notebook.className = 'notebook-button';
  notebook.setAttribute('aria-haspopup', 'listbox');
  notebook.addEventListener('click', handlers.onNotebook);
  const waitingText = document.createTextNode('');
  const failedSeparator = document.createTextNode('');
  const failed = document.createElement('button');
  failed.type = 'button';
  failed.className = 'link-button';
  failed.hidden = true;
  failed.addEventListener('click', handlers.onFailed);
  // The ▾ is drawn by CSS, so the line's text stays "Inbox · 3 waiting".
  line.append(notebook, waitingText, failedSeparator, failed);

  const update = (state: HeaderState): void => {
    notebook.textContent = state.notebookName;
    waitingText.data = state.waiting > 0 ? ` · ${waiting(state.waiting)}` : '';
    failedSeparator.data = state.failed > 0 ? ' · ' : '';
    failed.textContent = state.failed > 0 ? didntSync(state.failed) : '';
    failed.hidden = state.failed === 0;
  };
  return { element, update };
}
