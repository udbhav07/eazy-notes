import { DOC_URL, DRIVE_FOLDER_URL } from '../../shared/constants.ts';
import {
  didntSync,
  headerLine,
  notConnected,
  offline,
  openInDocs,
  syncing,
  text,
  wrongAccount,
} from '../../shared/copy.ts';
import type { GoogleState } from '../../shared/storage.ts';

export type HeaderState = {
  notebookName: string;
  waiting: number;
  failed: number;
  /** Absent means "not connected". */
  google?: GoogleState;
  offline?: boolean;
  /** The active notebook's Doc, once it has one. */
  docId?: string;
};
export type HeaderHandlers = {
  onSettings: () => void;
  onFailed: () => void;
  onNotebook: () => void;
  onConnect: () => void;
  onRetryNow: () => void;
};

type Status = { line: string; action?: { label: string; run: () => void } };

/** The sync state as one line plus its button (M-29, M-44). */
function status(state: HeaderState, handlers: HeaderHandlers): Status {
  const google = state.google ?? { status: 'disconnected' };
  const retry = { label: text.retryNow, run: handlers.onRetryNow };
  switch (google.status) {
    case 'disconnected':
      return {
        line: notConnected(state.waiting),
        action: { label: text.connect, run: handlers.onConnect },
      };
    case 'connecting':
      return { line: text.connecting };
    case 'reconnect':
      return {
        line: headerLine(
          google.wrongAccountEmail === undefined
            ? [text.reconnectGoogle]
            : [text.reconnectGoogle, wrongAccount(google.wrongAccountEmail)],
        ),
        action: { label: text.reconnect, run: handlers.onConnect },
      };
    case 'connected':
      if (google.pausedReason === 'driveFull') return { line: text.driveFull, action: retry };
      if (state.waiting === 0) return { line: '' };
      return state.offline === true
        ? { line: offline(state.waiting), action: retry }
        : { line: syncing(state.waiting) };
  }
}

function externalLink(label: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.textContent = label;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

/** Active notebook, sync state and counts on one line, plus the Settings button (M-29, M-30). */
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
  const actions = document.createElement('div');
  actions.className = 'header-actions';
  element.append(line, settings, actions);

  // Built once, so keyboard focus survives every update.
  const notebook = document.createElement('button');
  notebook.type = 'button';
  notebook.className = 'notebook-button';
  notebook.setAttribute('aria-haspopup', 'listbox');
  notebook.addEventListener('click', handlers.onNotebook);
  const statusText = document.createTextNode('');
  const failedSeparator = document.createTextNode('');
  const failed = document.createElement('button');
  failed.type = 'button';
  failed.className = 'link-button';
  failed.hidden = true;
  failed.addEventListener('click', handlers.onFailed);
  // The ▾ is drawn by CSS, so the line's text stays "Inbox · 3 waiting".
  line.append(notebook, statusText, failedSeparator, failed);
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'status-action';
  let run: () => void = () => undefined;
  action.addEventListener('click', () => run());
  const docLink = externalLink('');
  const folderLink = externalLink(text.openDriveFolder);
  actions.append(action, docLink, folderLink);

  const update = (state: HeaderState): void => {
    const current = status(state, handlers);
    notebook.textContent = state.notebookName;
    statusText.data = current.line === '' ? '' : ` · ${current.line}`;
    failedSeparator.data = state.failed > 0 ? ' · ' : '';
    failed.textContent = state.failed > 0 ? didntSync(state.failed) : '';
    failed.hidden = state.failed === 0;
    run = current.action?.run ?? run;
    // A hidden button can't keep focus.
    if (current.action === undefined && document.activeElement === action) notebook.focus();
    action.hidden = current.action === undefined;
    if (current.action) action.textContent = current.action.label;
    const connected = state.google?.status === 'connected';
    docLink.hidden = !connected || state.docId === undefined;
    if (!docLink.hidden) {
      docLink.textContent = openInDocs(state.notebookName);
      docLink.href = `${DOC_URL}${encodeURIComponent(state.docId ?? '')}`;
    }
    const folderId = state.google?.folderId;
    folderLink.hidden = folderId === undefined || state.google?.status === 'disconnected';
    if (!folderLink.hidden) {
      folderLink.href = `${DRIVE_FOLDER_URL}${encodeURIComponent(folderId ?? '')}`;
    }
  };
  return { element, update };
}
