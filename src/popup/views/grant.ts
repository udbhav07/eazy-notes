import { text } from '../../shared/copy.ts';

/** Placeholder until the grant view is built. */
export function renderGrant(root: HTMLElement, onBack: () => void): void {
  const message = document.createElement('p');
  message.textContent = text.grantExplanation;
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = text.back;
  back.addEventListener('click', onBack);
  root.replaceChildren(message, back);
}
