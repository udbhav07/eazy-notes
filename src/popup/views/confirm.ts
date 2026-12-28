import { text } from '../../shared/copy.ts';

/** Placeholder until the confirm view is built. */
export function renderConfirm(root: HTMLElement, onBack: () => void): void {
  const message = document.createElement('p');
  message.textContent = text.cancel;
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = text.back;
  back.addEventListener('click', onBack);
  root.replaceChildren(message, back);
}
