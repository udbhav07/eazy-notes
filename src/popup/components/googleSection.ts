import { DRIVE_FOLDER_URL } from '../../shared/constants.ts';
import { errorMessage, text, wrongAccount } from '../../shared/copy.ts';
import { request } from '../../shared/messages.ts';
import { local, type GoogleState } from '../../shared/storage.ts';

function button(label: string, onClick: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.addEventListener('click', onClick);
  return node;
}

type ChangeListener = Parameters<typeof chrome.storage.onChanged.addListener>[0];
/** The previous render's listener, removed on re-render so they don't stack. */
let listener: ChangeListener | undefined;

/** Connect / Disconnect / Reconnect, the account email and the Drive folder link (M-33, M-36, M-43, M-45). */
export function googleSection(): HTMLElement {
  const root = document.createElement('div');
  const status = document.createElement('p');
  const error = document.createElement('p');
  error.className = 'field-error';
  error.setAttribute('role', 'alert');
  const actions = document.createElement('div');
  root.append(status, actions, error);

  const act = (type: 'connectGoogle' | 'disconnectGoogle'): void => {
    error.textContent = '';
    request({ type })
      .then((reply) => {
        if (!reply.ok) error.textContent = errorMessage(reply.error.code, 'other');
      })
      .catch((e: unknown) => {
        console.error('[popup] google request failed', e);
        error.textContent = errorMessage('internal', 'other');
      });
  };

  const render = ({ status: state, email, folderId, wrongAccountEmail }: GoogleState): void => {
    const busy = state === 'connecting';
    status.textContent =
      state === 'connected'
        ? (email ?? '')
        : busy
          ? text.connecting
          : state === 'reconnect'
            ? wrongAccountEmail === undefined
              ? text.reconnectGoogle
              : wrongAccount(wrongAccountEmail)
            : '';
    const children: Node[] = [];
    if (state === 'connected')
      children.push(button(text.disconnect, () => act('disconnectGoogle')));
    else {
      const connect = button(state === 'reconnect' ? text.reconnect : text.connect, () =>
        act('connectGoogle'),
      );
      connect.disabled = busy;
      children.push(connect);
    }
    if (folderId !== undefined && state !== 'disconnected') {
      const link = document.createElement('a');
      link.textContent = text.openDriveFolder;
      link.href = `${DRIVE_FOLDER_URL}${encodeURIComponent(folderId)}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      children.push(link);
    }
    actions.replaceChildren(...children);
  };

  const refresh = (): void => {
    local.google
      .get()
      .then((google) => render(google ?? { status: 'disconnected' }))
      .catch((e: unknown) => console.error('[popup] reading google state failed', e));
  };
  refresh();
  if (listener) chrome.storage.onChanged.removeListener(listener);
  listener = (changes, area) => {
    if (area === 'local' && 'google' in changes) refresh();
  };
  chrome.storage.onChanged.addListener(listener);
  return root;
}
