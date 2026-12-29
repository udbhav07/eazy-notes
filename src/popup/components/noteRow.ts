import { ROW_PREVIEW_CHARS } from '../../shared/constants.ts';
import { relativeTime, syncFailed, text } from '../../shared/copy.ts';
import type { Note } from '../../shared/types.ts';

const OPENABLE_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'file:']);
const FALLBACK_REASON = 'google-retry-limit';

/** Only these schemes may become a link; anything else (javascript:, data:) stays plain text. */
export function isOpenableUrl(url: string): boolean {
  try {
    return OPENABLE_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** The icon and the text label every note shows for its sync state (M-24). */
export function syncState(note: Note): { icon: string; label: string } {
  if (note.sync === 'synced') return { icon: '✓', label: text.synced };
  if (note.sync === 'pending') return { icon: '⏳', label: text.waitingToSync };
  return { icon: '⚠', label: syncFailed(note.syncReason ?? FALLBACK_REASON) };
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  content?: string,
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  created.className = className;
  if (content !== undefined) created.textContent = content;
  return created;
}

function sourceLink(note: Note): HTMLElement {
  const title = note.title === '' ? note.url : note.title;
  if (!isOpenableUrl(note.url)) return element('span', 'source', title);
  const link = element('a', 'source', title);
  link.href = note.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

/** "developer.chrome.com" for web pages, so a row says where it came from even without a title. */
export function siteName(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.hostname.replace(/^www\./, '')
      : undefined;
  } catch {
    return undefined;
  }
}

export type RowActions = {
  onMove: (note: Note) => void;
  /** Resolves when the reply is in; the row's buttons stay disabled until then. */
  onDelete: (note: Note) => Promise<void>;
  /** Re-queues a ⚠ note (M-42). */
  onRetry: (note: Note) => Promise<void>;
  /** Copies a text note as Markdown. */
  onCopy: (note: Note) => void;
};

function actionButtons(note: Note, actions: RowActions): HTMLElement {
  const move = element('button', 'move-button', text.moveTo);
  move.type = 'button';
  move.addEventListener('click', () => actions.onMove(note));
  const remove = element('button', 'delete-button', text.delete);
  remove.type = 'button';
  remove.addEventListener('click', () => {
    move.disabled = true;
    remove.disabled = true;
    const enable = (): void => {
      move.disabled = false;
      remove.disabled = false;
    };
    actions.onDelete(note).then(enable, enable);
  });
  const buttons = element('div', 'note-actions');
  if (note.sync === 'failed') {
    const retry = element('button', 'retry-button', text.retry);
    retry.type = 'button';
    retry.addEventListener('click', () => {
      retry.disabled = true;
      const enable = (): void => {
        retry.disabled = false;
      };
      actions.onRetry(note).then(enable, enable);
    });
    buttons.append(retry);
  }
  if (note.type === 'text') {
    const copy = element('button', 'copy-button', text.copyMarkdown);
    copy.type = 'button';
    copy.setAttribute('aria-label', text.copyMarkdownLabel);
    copy.addEventListener('click', () => actions.onCopy(note));
    buttons.append(copy);
  }
  buttons.append(move, remove);
  return buttons;
}

/**
 * One list row. An image note gets an `<img>` without `src`; the list fills it in once the
 * thumbnail has loaded.
 */
export function noteRow(note: Note, now: number, actions?: RowActions): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'note';
  row.dataset.noteId = note.id;

  if (note.type === 'image') {
    const thumb = element('img', 'thumb');
    thumb.alt = text.screenshot;
    const link = element('a', 'thumb-link');
    link.href = `viewer.html?note=${encodeURIComponent(note.id)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', text.openScreenshot);
    link.append(thumb);
    row.append(link);
  } else {
    row.append(element('p', 'snippet', note.plain.slice(0, ROW_PREVIEW_CHARS)));
  }

  const time = element('time', 'time', relativeTime(note.createdAt, now));
  time.dateTime = new Date(note.createdAt).toISOString();
  const { icon, label } = syncState(note);
  const state = element('span', `sync sync-${note.sync}`);
  const iconMark = element('span', 'icon', icon);
  iconMark.setAttribute('aria-hidden', 'true');
  state.append(iconMark, element('span', 'label', label));

  const meta = element('div', 'meta');
  const site = siteName(note.url);
  meta.append(sourceLink(note));
  // A title-less row already shows the address, so the site would only repeat it.
  if (site !== undefined && note.title !== '') meta.append(element('span', 'site', site));
  meta.append(time, state);
  row.append(meta);
  if (actions) row.append(actionButtons(note, actions));
  return row;
}
