import { errorMessage, text, viewerTitle } from '../shared/copy.ts';
import { getImage, getNote } from '../shared/db.ts';

export type ViewerDeps = { getNote: typeof getNote; getImage: typeof getImage };

/** The `note` query parameter of `viewer.html?note=<id>`; undefined when absent or empty. */
export function noteIdFromSearch(search: string): string | undefined {
  const id = new URLSearchParams(search).get('note');
  return id === null || id === '' ? undefined : id;
}

function showMessage(root: HTMLElement, message: string): void {
  const paragraph = document.createElement('p');
  paragraph.className = 'message';
  paragraph.setAttribute('role', 'status');
  paragraph.textContent = message;
  root.replaceChildren(paragraph);
}

/**
 * Shows the full-size image of a note (M-14). A missing, deleted or non-image note shows
 * "This note no longer exists". Returns a function that revokes the object URL.
 */
export async function renderViewer(
  root: HTMLElement,
  noteId: string | undefined,
  deps: ViewerDeps = { getNote, getImage },
): Promise<() => void> {
  const gone = errorMessage('note-not-found', 'other');
  const note = noteId === undefined ? undefined : await deps.getNote(noteId);
  const blob =
    noteId === undefined || note?.type !== 'image' || note.deletedAt !== undefined
      ? undefined
      : await deps.getImage(noteId);
  if (!note || !blob) {
    showMessage(root, gone);
    return () => undefined;
  }
  const url = URL.createObjectURL(blob);
  const image = document.createElement('img');
  image.alt = text.screenshot;
  image.src = url;
  root.replaceChildren(image);
  document.title = viewerTitle;
  return () => URL.revokeObjectURL(url);
}

const root = document.getElementById('viewer');
if (root) {
  renderViewer(root, noteIdFromSearch(location.search))
    .then((revoke) =>
      window.addEventListener('pagehide', (event) => {
        // A page kept in the back/forward cache may be shown again, so it keeps its URL.
        if (!event.persisted) revoke();
      }),
    )
    .catch((error: unknown) => {
      console.error('[viewer] failed to show the image', error);
      showMessage(root, errorMessage('internal', 'other'));
    });
}
