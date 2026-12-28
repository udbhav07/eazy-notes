import { relativeTime, syncFailed, text } from '../../shared/copy.ts';
import type { Note } from '../../shared/types.ts';

const SNIPPET_MAX_CHARS = 300;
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

/**
 * One list row. An image note gets an `<img>` without `src`; the list fills it in once the
 * thumbnail has loaded.
 */
export function noteRow(note: Note, now: number): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'note';
  row.dataset.noteId = note.id;

  if (note.type === 'image') {
    const thumb = element('img', 'thumb');
    thumb.alt = text.screenshot;
    row.append(thumb);
  } else {
    row.append(element('p', 'snippet', note.plain.slice(0, SNIPPET_MAX_CHARS)));
  }

  const time = element('time', 'time', relativeTime(note.createdAt, now));
  time.dateTime = new Date(note.createdAt).toISOString();
  const { icon, label } = syncState(note);
  const state = element('span', `sync sync-${note.sync}`);
  const iconMark = element('span', 'icon', icon);
  iconMark.setAttribute('aria-hidden', 'true');
  state.append(iconMark, element('span', 'label', label));

  const meta = element('div', 'meta');
  meta.append(sourceLink(note), time, state);
  row.append(meta);
  return row;
}
