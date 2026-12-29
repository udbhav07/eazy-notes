import { openChoiceDialog } from '../components/choiceDialog.ts';
import { exportSection } from '../components/exportSection.ts';
import { fallbackSwitch } from '../components/fallbackSwitch.ts';
import { googleSection } from '../components/googleSection.ts';
import { renderConfirm } from './confirm.ts';
import type { ViewHandle } from './list.ts';
import { INBOX_ID } from '../../shared/constants.ts';
import {
  errorMessage,
  removeWarning,
  shortcutText,
  text,
  versionText,
  type Platform,
} from '../../shared/copy.ts';
import { listNotebooks, listNotes } from '../../shared/db.ts';
import { request } from '../../shared/messages.ts';
import type { Notebook } from '../../shared/types.ts';

declare const __SUPPORT_URL__: string;
declare const __PRIVACY_POLICY_URL__: string;

const SHORTCUTS_URL = 'chrome://extensions/shortcuts';
const COMMAND_LABELS: Readonly<Record<string, string>> = {
  'save-selection': text.shortcutSaveSelection,
  screenshot: text.shortcutScreenshot,
  'switch-notebook': text.shortcutSwitchNotebook,
  _execute_action: text.shortcutOpenPopup,
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  content = '',
  className = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = content;
  node.className = className;
  return node;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const node = element('button', label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function section(title: string, ...children: Node[]): HTMLElement {
  const node = element('section', '', 'settings-section');
  node.append(element('h2', title), ...children);
  return node;
}

function externalLink(label: string, href: string): HTMLAnchorElement {
  const link = element('a', label);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

async function readPlatform(): Promise<Platform> {
  try {
    return (await chrome.runtime.getPlatformInfo()).os === 'mac' ? 'mac' : 'other';
  } catch (error) {
    console.error('[popup] getPlatformInfo failed', error);
    return 'other';
  }
}

/** One row per command, read fresh each time Settings opens (M-33). */
export async function renderShortcuts(list: HTMLElement): Promise<void> {
  const [commands, platform] = await Promise.all([chrome.commands.getAll(), readPlatform()]);
  const declared = chrome.runtime.getManifest().commands ?? {};
  const rows = commands.map((command) => {
    const name = command.name ?? '';
    const row = element('li', '', 'row');
    const shortcut = command.shortcut ?? '';
    row.append(
      element('span', `${COMMAND_LABELS[name] ?? command.description ?? ''}: `),
      element('kbd', shortcutText(shortcut, platform)),
    );
    // Only a command that ships with a default key can have lost it to another add-on.
    if (shortcut === '' && declared[name]?.suggested_key) {
      row.append(element('span', ` ${text.shortcutTaken}`, 'hint'));
    }
    row.append(
      button(text.change, () => {
        chrome.tabs.create({ url: SHORTCUTS_URL }).catch((error: unknown) => {
          console.error('[popup] opening shortcuts failed', error);
        });
      }),
    );
    return row;
  });
  list.replaceChildren(...rows);
}

/** Inbox first, then the rest in the order they were created. */
export function sortNotebooks(notebooks: readonly Notebook[]): Notebook[] {
  return [...notebooks].sort((a, b) =>
    a.id === INBOX_ID ? -1 : b.id === INBOX_ID ? 1 : a.createdAt - b.createdAt,
  );
}

type RowAction = 'rename' | 'delete';
/** Where focus goes after the notebook rows are rebuilt; 'heading' is the Notebooks heading. */
export type SettingsFocus = { notebookId: string; action: RowAction } | 'heading';

type NotebookActions = {
  rename: (notebook: Notebook, row: HTMLElement) => void;
  remove: (notebook: Notebook, row: HTMLElement) => void;
};

function notebookRow(notebook: Notebook, actions: NotebookActions): HTMLElement {
  const row = element('li', '', 'row');
  row.dataset.notebookId = notebook.id;
  row.append(element('span', notebook.name, 'name'));
  if (notebook.id === INBOX_ID) return row;
  const rename = button(text.rename, () => actions.rename(notebook, row));
  rename.dataset.action = 'rename';
  const remove = button(text.delete, () => actions.remove(notebook, row));
  remove.dataset.action = 'delete';
  row.append(rename, remove);
  return row;
}

/**
 * Swaps a row for a name field; Enter saves, Escape cancels, errors show under the field.
 * `done` runs on save or cancel; the returned function closes the field without calling it.
 */
function editRow(notebook: Notebook, row: HTMLElement, done: () => void): () => void {
  const original = [...row.childNodes];
  const input = element('input');
  input.value = notebook.name;
  input.setAttribute('aria-label', text.rename);
  const error = element('p', '', 'field-error');
  error.setAttribute('role', 'alert');
  const saveButton = button(text.rename, () => save());
  const cancelButton = button(text.cancel, () => done());
  const setBusy = (busy: boolean): void => {
    input.disabled = busy;
    saveButton.disabled = busy;
    cancelButton.disabled = busy;
  };
  const fail = (message: string): void => {
    error.textContent = message;
    setBusy(false);
    input.focus();
  };
  const save = (): void => {
    if (input.disabled) return;
    if (input.value === notebook.name) return done();
    setBusy(true);
    request({ type: 'renameNotebook', notebookId: notebook.id, name: input.value })
      .then((reply) => (reply.ok ? done() : fail(reply.error.message)))
      .catch((failure: unknown) => {
        console.error('[popup] rename notebook failed', failure);
        fail(errorMessage('internal', 'other'));
      });
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') save();
    if (event.key === 'Escape' && !input.disabled) done();
  });
  row.replaceChildren(input, saveButton, cancelButton, error);
  input.focus();
  input.select();
  return () => row.replaceChildren(...original);
}

async function copyDebugInfo(feedback: HTMLElement): Promise<void> {
  const reply = await request({ type: 'getDebugInfo' });
  if (!reply.ok) {
    feedback.textContent = reply.error.message;
    return;
  }
  await navigator.clipboard.writeText(JSON.stringify(reply.data, null, 2));
  feedback.textContent = text.copied;
}

async function showVersion(output: HTMLElement): Promise<void> {
  const reply = await request({ type: 'getDebugInfo' });
  if (reply.ok) output.textContent = versionText(reply.data.version);
}

function aboutSection(): HTMLElement {
  const feedback = element('p', '', 'hint');
  feedback.setAttribute('role', 'status');
  const version = element('p', '', 'version');
  showVersion(version).catch((failure: unknown) => {
    console.error('[popup] reading the version failed', failure);
  });
  const links = element('p');
  if (__SUPPORT_URL__) links.append(externalLink(text.support, __SUPPORT_URL__), ' ');
  if (__PRIVACY_POLICY_URL__)
    links.append(externalLink(text.privacyPolicy, __PRIVACY_POLICY_URL__));
  return section(
    text.sectionAbout,
    version,
    element('p', text.oneWaySync),
    element('p', text.uninstallWarning),
    links,
    button(text.copyDebugInfo, () => {
      copyDebugInfo(feedback).catch((failure: unknown) => {
        console.error('[popup] copy debug info failed', failure);
        feedback.textContent = errorMessage('internal', 'other');
      });
    }),
    element('p', text.debugInfoHint, 'hint'),
    feedback,
  );
}

/** Removing the extension deletes local notes, so it offers a download first. */
function removeSection(): HTMLElement {
  const feedback = element('p', '', 'hint');
  feedback.setAttribute('role', 'status');
  const open = button(text.removeButton, () => {
    listNotes()
      .then((notes) => {
        openChoiceDialog({
          title: text.removeTitle,
          message: removeWarning(notes.length),
          opener: open,
          choices: [
            {
              label: text.removeDownloadFirst,
              run: async () => {
                const reply = await request({ type: 'export', notebookId: 'all', uninstall: true });
                if (!reply.ok) return reply.error.message;
                feedback.textContent = text.removeAfterDownload;
                return undefined;
              },
            },
            {
              label: text.removeNow,
              danger: true,
              run: () =>
                chrome.management.uninstallSelf({ showConfirmDialog: true }).then(
                  () => undefined,
                  // Rejects when the user cancels Chrome's own confirmation; nothing to report.
                  (failure: unknown) => {
                    console.info('[popup] uninstall not done', failure);
                    return undefined;
                  },
                ),
            },
          ],
        });
      })
      .catch((failure: unknown) => {
        console.error('[popup] reading notes failed', failure);
        feedback.textContent = errorMessage('internal', 'other');
      });
  });
  open.className = 'danger';
  const card = section(text.sectionRemove, element('p', text.removeHint, 'hint'), open, feedback);
  card.classList.add('danger-zone');
  return card;
}

/**
 * Settings (M-20, M-21, M-33, M-51), opened from the list header. `focus` says what to focus
 * once the notebook rows are drawn. `refresh` re-reads the notebooks (main.ts passes DB broadcasts to it); after a delete the
 * confirm view hands back to a fresh Settings, and the handle forwards to it.
 */
export function renderSettings(
  root: HTMLElement,
  onBack: () => void,
  focus?: SettingsFocus,
): ViewHandle {
  let reopened: ViewHandle | undefined;
  const dispose = (): void => reopened?.dispose();
  const notebooksList = element('ul', '', 'rows');
  const shortcutsList = element('ul', '', 'rows');
  const notebooksSection = section(text.sectionNotebooks, notebooksList);
  const notebooksHeading = notebooksSection.querySelector('h2');
  notebooksHeading?.setAttribute('tabindex', '-1');
  let pendingFocus = focus;
  let closeEdit: (() => void) | undefined;

  const applyFocus = (): void => {
    if (pendingFocus === undefined) return;
    const target =
      pendingFocus === 'heading'
        ? notebooksHeading
        : (notebooksList.querySelector<HTMLElement>(
            `[data-notebook-id="${CSS.escape(pendingFocus.notebookId)}"] [data-action="${pendingFocus.action}"]`,
          ) ?? notebooksHeading);
    pendingFocus = undefined;
    target?.focus();
  };

  /** The focused row control, so a rebuild can put focus back on it. */
  const rememberFocus = (): (() => void) => {
    const focused = document.activeElement;
    const row = focused?.closest<HTMLElement>('[data-notebook-id]');
    const id = row?.dataset.notebookId;
    const action = (focused as HTMLElement | null)?.dataset.action;
    if (!id || !action || !notebooksList.contains(focused)) return () => undefined;
    return () => {
      pendingFocus = { notebookId: id, action: action as RowAction };
      applyFocus();
    };
  };

  const readNotebooks = async (): Promise<void> => {
    if (closeEdit) return;
    const notebooks = sortNotebooks(await listNotebooks());
    const restoreFocus = pendingFocus === undefined ? rememberFocus() : applyFocus;
    notebooksList.replaceChildren(...notebooks.map((notebook) => notebookRow(notebook, actions)));
    restoreFocus();
  };
  // One re-read at a time, so overlapping refreshes cannot interleave their rebuilds.
  let queue: Promise<void> = Promise.resolve();
  const refreshNotebooks = (): Promise<void> => {
    queue = queue.then(readNotebooks).catch(logRefreshFailure);
    return queue;
  };
  const actions: NotebookActions = {
    rename: (notebook, row) => {
      closeEdit?.();
      closeEdit = editRow(notebook, row, () => {
        closeEdit = undefined;
        pendingFocus = { notebookId: notebook.id, action: 'rename' };
        void refreshNotebooks();
      });
    },
    remove: (notebook, row) => {
      const neighbour = (row.nextElementSibling ??
        row.previousElementSibling) as HTMLElement | null;
      const neighbourId = neighbour?.dataset.notebookId;
      let deleted = false;
      renderConfirm(
        root,
        () => {
          const next: SettingsFocus = deleted
            ? neighbourId && neighbourId !== INBOX_ID
              ? { notebookId: neighbourId, action: 'rename' }
              : 'heading'
            : { notebookId: notebook.id, action: 'delete' };
          reopened = renderSettings(root, onBack, next);
        },
        {
          name: notebook.name,
          onConfirm: async () => {
            const reply = await request({ type: 'deleteNotebook', notebookId: notebook.id });
            deleted = reply.ok;
            return reply.ok ? undefined : reply.error.message;
          },
        },
      );
    },
  };
  const heading = element('header');
  heading.append(button(text.back, onBack), element('h1', text.settings));
  const scroller = element('div', '', 'scroller');
  scroller.append(
    heading,
    section(text.sectionGoogle, googleSection()),
    notebooksSection,
    section(text.sectionShortcuts, shortcutsList),
    section(text.sectionCopyFallback, fallbackSwitch()),
    section(text.sectionExport, exportSection()),
    aboutSection(),
    removeSection(),
  );
  root.replaceChildren(scroller);
  void refreshNotebooks();
  renderShortcuts(shortcutsList).catch((failure: unknown) => {
    console.error('[popup] reading shortcuts failed', failure);
  });
  const refresh: ViewHandle['refresh'] = (changed) => {
    // Notebook writes broadcast 'all'; note-only changes do not touch this view.
    if (reopened) reopened.refresh(changed);
    else if (changed === undefined || changed === 'all') void refreshNotebooks();
  };
  return { refresh, dispose };
}

function logRefreshFailure(failure: unknown): void {
  console.error('[popup] reading notebooks failed', failure);
}
