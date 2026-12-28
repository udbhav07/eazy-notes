import { text } from '../../shared/copy.ts';

const GRANT_PORT = 'grant';

/**
 * One-time clipboard permission request (M-08, §8.3). The port tells the service worker whether
 * the popup closed before the user answered; Chrome's prompt closes it too, so Allow's outcome
 * reaches the worker through `permissions.onAdded`.
 */
export function renderGrant(root: HTMLElement): void {
  const port = chrome.runtime.connect({ name: GRANT_PORT });
  const message = document.createElement('p');
  message.textContent = text.grantExplanation;
  const allow = actionButton(text.allow, () => {
    // Both calls stay in this click: Chrome shows the prompt only inside a user gesture.
    port.postMessage({ type: 'requesting' });
    chrome.permissions.request({ permissions: ['clipboardRead'] }).then(
      (granted) => {
        if (!granted) port.postMessage({ type: 'denied' });
        window.close();
      },
      (error: unknown) => {
        console.error('[popup] permission request failed', error);
        port.postMessage({ type: 'denied' });
        window.close();
      },
    );
  });
  const notNow = actionButton(text.notNow, () => {
    port.postMessage({ type: 'denied' });
    window.close();
  });
  root.replaceChildren(message, allow, notNow);
  allow.focus();
}

function actionButton(label: string, onClick: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.addEventListener('click', onClick);
  return node;
}
