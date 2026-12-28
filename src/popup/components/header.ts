import { didntSync, headerLine, text, waiting } from '../../shared/copy.ts';

export type HeaderState = { notebookName: string; waiting: number; failed: number };
export type HeaderHandlers = { onSettings: () => void; onFailed: () => void };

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

  const update = (state: HeaderState): void => {
    const segments = [state.notebookName];
    if (state.waiting > 0) segments.push(waiting(state.waiting));
    line.replaceChildren(headerLine(segments));
    if (state.failed > 0) {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'link-button';
      link.textContent = didntSync(state.failed);
      link.addEventListener('click', handlers.onFailed);
      line.append(' · ', link);
    }
  };
  return { element, update };
}
