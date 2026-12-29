import { DOC_URL, DRIVE_FOLDER_URL } from '../../shared/constants.ts';
import {
  didntSync,
  errorMessage,
  headerLine,
  notConnectedWaiting,
  offlineWaiting,
  openNotebookInDocs,
  syncing,
  text,
  wrongAccount,
} from '../../shared/copy.ts';
import type { GoogleState } from '../../shared/storage.ts';
import { icon } from './icons.ts';

export type HeaderState = {
  notebookName: string;
  waiting: number;
  failed: number;
  /** Absent means "not connected". */
  google?: GoogleState;
  offline?: boolean;
  /** The active notebook's Doc, once it has one. */
  docId?: string;
  /** The Google Drive sync switch; off pauses syncing. */
  driveSync: boolean;
};
export type HeaderHandlers = {
  onSettings: () => void;
  onFailed: () => void;
  onNotebook: () => void;
  onConnect: () => void;
  onRetryNow: () => void;
  onDriveSync: (on: boolean) => void;
  /** Resolves to an error message, or undefined once the notebook exists and is active. */
  onCreateNotebook: (name: string) => Promise<string | undefined>;
};

/**
 * The Drive card's short state line with its dot, plus a warning bar with its button when
 * saving is held up (M-29, M-44). `action` without `warning` sits in the card.
 */
type Status = {
  line: string;
  dot?: 'ok' | 'pending';
  warning?: string;
  action?: { label: string; run: () => void; primary?: boolean };
};

function status(state: HeaderState, handlers: HeaderHandlers): Status {
  if (!state.driveSync) return { line: text.drivePaused };
  const google = state.google ?? { status: 'disconnected' };
  const retry = { label: text.retryNow, run: handlers.onRetryNow };
  const connect = { label: text.connect, run: handlers.onConnect, primary: true };
  switch (google.status) {
    case 'disconnected':
      return state.waiting === 0
        ? { line: text.notConnectedLine, action: connect }
        : {
            line: notConnectedWaiting(state.waiting),
            dot: 'pending',
            warning: text.queuedNotConnected,
            action: connect,
          };
    case 'connecting':
      return { line: text.connecting, dot: 'pending' };
    case 'reconnect':
      return {
        line: text.notConnectedLine,
        dot: 'pending',
        warning: headerLine(
          google.wrongAccountEmail === undefined
            ? [text.reconnectGoogle]
            : [text.reconnectGoogle, wrongAccount(google.wrongAccountEmail)],
        ),
        action: { label: text.reconnect, run: handlers.onConnect, primary: true },
      };
    case 'connected':
      if (google.pausedReason === 'driveFull') {
        return { line: text.syncHeld, dot: 'pending', warning: text.driveFull, action: retry };
      }
      if (state.waiting === 0) return { line: text.connectedAllSynced, dot: 'ok' };
      return state.offline === true
        ? {
            line: offlineWaiting(state.waiting),
            dot: 'pending',
            warning: text.queuedOffline,
            action: retry,
          }
        : { line: syncing(state.waiting), dot: 'pending' };
  }
}

function button(label: string, className: string): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = label;
  return node;
}

/** A link that stays in place, greyed out, while it has nowhere to go. */
function setLink(link: HTMLAnchorElement, href: string | undefined): void {
  if (href === undefined) {
    link.removeAttribute('href');
    link.setAttribute('aria-disabled', 'true');
  } else {
    link.href = href;
    link.removeAttribute('aria-disabled');
  }
}

function externalLink(label: string, kind: 'doc' | 'folder'): HTMLAnchorElement {
  const link = document.createElement('a');
  link.className = kind === 'doc' ? 'big-link' : 'big-link secondary';
  const name = document.createElement('span');
  name.textContent = label;
  link.append(icon(kind), name);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

/**
 * The top of the list (M-29, M-30): the current notebook with a New notebook form, Settings,
 * the Google Drive sync card, and the links to the Doc and the Drive folder.
 */
export function header(handlers: HeaderHandlers): {
  element: HTMLElement;
  update: (state: HeaderState) => void;
} {
  const element = document.createElement('header');

  // Built once, so keyboard focus survives every update.
  const label = document.createElement('span');
  label.id = 'notebook-label';
  label.className = 'field-label';
  label.textContent = text.currentNotebook;
  const notebook = button('', 'notebook-button');
  notebook.id = 'notebook-button';
  notebook.setAttribute('aria-haspopup', 'listbox');
  notebook.setAttribute('aria-labelledby', `${label.id} ${notebook.id}`);
  notebook.addEventListener('click', handlers.onNotebook);
  const add = button('+', 'icon-button add-notebook');
  add.setAttribute('aria-label', text.newNotebookButton);
  add.setAttribute('aria-expanded', 'false');
  const settings = button('', 'icon-button settings-button');
  settings.append(icon('gear'));
  settings.setAttribute('aria-label', text.settings);
  settings.addEventListener('click', handlers.onSettings);
  const top = document.createElement('div');
  top.className = 'top-bar';
  top.append(notebook, add, settings);

  const form = document.createElement('div');
  form.className = 'new-notebook';
  form.hidden = true;
  const nameInput = document.createElement('input');
  nameInput.setAttribute('aria-label', text.newNotebookName);
  nameInput.placeholder = text.newNotebookName;
  const create = button(text.create, 'primary');
  const cancel = button(text.cancel, '');
  const formError = document.createElement('p');
  formError.className = 'field-error';
  formError.setAttribute('role', 'alert');
  form.append(nameInput, create, cancel, formError);
  const closeForm = (): void => {
    form.hidden = true;
    nameInput.value = '';
    formError.textContent = '';
    add.setAttribute('aria-expanded', 'false');
    add.focus();
  };
  const setBusy = (busy: boolean): void => {
    nameInput.disabled = busy;
    create.disabled = busy;
    cancel.disabled = busy;
  };
  const submit = (): void => {
    if (nameInput.disabled) return;
    setBusy(true);
    handlers
      .onCreateNotebook(nameInput.value)
      .catch((failure: unknown) => {
        console.error('[popup] create notebook failed', failure);
        return errorMessage('internal', 'other');
      })
      .then((message) => {
        setBusy(false);
        if (message === undefined) return closeForm();
        formError.textContent = message;
        nameInput.focus();
      })
      .catch(() => undefined);
  };
  add.addEventListener('click', () => {
    if (!form.hidden) return closeForm();
    form.hidden = false;
    add.setAttribute('aria-expanded', 'true');
    nameInput.focus();
  });
  create.addEventListener('click', submit);
  cancel.addEventListener('click', closeForm);
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submit();
    if (event.key === 'Escape' && !nameInput.disabled) {
      event.preventDefault();
      closeForm();
    }
  });

  const card = document.createElement('section');
  card.className = 'drive-card';
  const cardTitle = document.createElement('span');
  cardTitle.id = 'drive-sync-title';
  cardTitle.className = 'card-title';
  cardTitle.textContent = text.driveSync;
  const toggle = button('', 'switch');
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-labelledby', cardTitle.id);
  let driveOn = true;
  toggle.addEventListener('click', () => handlers.onDriveSync(!driveOn));
  const cardTop = document.createElement('div');
  cardTop.className = 'card-top';
  cardTop.append(toggle);
  const line = document.createElement('p');
  line.className = 'status-line';
  const statusText = document.createTextNode('');
  const failedSeparator = document.createTextNode('');
  const failed = button('', 'link-button');
  failed.hidden = true;
  failed.addEventListener('click', handlers.onFailed);
  line.append(statusText, failedSeparator, failed);
  const titles = document.createElement('div');
  titles.append(cardTitle, line);
  cardTop.prepend(titles);
  const action = button('', 'status-action');
  let run: () => void = () => undefined;
  action.addEventListener('click', () => run());
  card.append(cardTop);
  // The warning text and its button; `action` moves here while there is a warning.
  const warnBar = document.createElement('div');
  warnBar.className = 'warn-bar';
  warnBar.setAttribute('role', 'status');
  const bang = document.createElement('span');
  bang.className = 'bang';
  bang.setAttribute('aria-hidden', 'true');
  bang.textContent = '!';
  const warnText = document.createElement('span');
  warnText.className = 'warn-text';
  warnBar.append(bang, warnText);

  const docLink = externalLink('', 'doc');
  const folderLink = externalLink(text.openDriveFolder, 'folder');
  const links = document.createElement('div');
  links.className = 'header-actions';
  links.append(docLink, folderLink);

  element.append(label, top, form, card, warnBar, links);

  const update = (state: HeaderState): void => {
    const current = status(state, handlers);
    notebook.textContent = state.notebookName;
    driveOn = state.driveSync;
    toggle.setAttribute('aria-checked', String(state.driveSync));
    statusText.data = current.line;
    // The coloured dot before the line is drawn by CSS.
    if (current.dot === undefined) delete line.dataset.dot;
    else line.dataset.dot = current.dot;
    warnBar.hidden = current.warning === undefined;
    warnText.textContent = current.warning ?? '';
    // Inside the warning bar while there is one, otherwise next to the switch.
    const home = current.warning === undefined ? cardTop : warnBar;
    if (action.parentElement !== home) {
      const hadFocus = document.activeElement === action;
      if (home === cardTop) cardTop.insertBefore(action, toggle);
      else warnBar.append(action);
      if (hadFocus) action.focus();
    }
    action.classList.toggle('primary', current.action?.primary === true);
    failedSeparator.data = state.failed > 0 ? ' · ' : '';
    failed.textContent = state.failed > 0 ? didntSync(state.failed) : '';
    failed.hidden = state.failed === 0;
    run = current.action?.run ?? run;
    // A hidden button can't keep focus.
    if (current.action === undefined && document.activeElement === action) toggle.focus();
    action.hidden = current.action === undefined;
    if (current.action) action.textContent = current.action.label;
    const google = state.google;
    const linked = state.driveSync && google !== undefined && google.status !== 'disconnected';
    const docName = docLink.querySelector('span');
    if (docName) docName.textContent = openNotebookInDocs(state.notebookName);
    setLink(
      docLink,
      linked && google.status === 'connected' && state.docId !== undefined
        ? `${DOC_URL}${encodeURIComponent(state.docId)}`
        : undefined,
    );
    setLink(
      folderLink,
      linked && google.folderId !== undefined
        ? `${DRIVE_FOLDER_URL}${encodeURIComponent(google.folderId)}`
        : undefined,
    );
  };
  return { element, update };
}
