import { text } from '../../shared/copy.ts';

/** Placeholder until the settings view is built. */
export function renderSettings(root: HTMLElement, onBack: () => void): void {
  const message = document.createElement('p');
  message.textContent = text.settings;
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = text.back;
  back.addEventListener('click', onBack);
  root.replaceChildren(message, back);
}
