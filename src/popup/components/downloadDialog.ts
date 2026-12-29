import { openChoiceDialog } from './choiceDialog.ts';
import { downloadNotebook, localCopyHint, text } from '../../shared/copy.ts';
import { getNotebook } from '../../shared/db.ts';
import { request } from '../../shared/messages.ts';
import { local } from '../../shared/storage.ts';

/** Why the Google Docs copy can't be made now, or undefined when it can. */
export async function docsBlockedReason(notebookId: string): Promise<string | undefined> {
  const [google, driveSync] = await Promise.all([local.google.get(), local.driveSync.get()]);
  if (google?.status !== 'connected' || driveSync === false) return text.docsNeedsGoogle;
  if (notebookId === 'all') return undefined;
  return (await getNotebook(notebookId))?.docId === undefined ? text.docsNoDoc : undefined;
}

/**
 * Asks for a local copy (.md + images) or a Google Docs copy (.docx) of one notebook, or of all
 * of them when `notebook` is undefined, then starts that download.
 */
export async function openDownloadDialog(options: {
  opener: HTMLElement;
  notebook?: { id: string; name: string };
  onStarted: () => void;
}): Promise<void> {
  const notebookId = options.notebook?.id ?? 'all';
  const docsBlocked = await docsBlockedReason(notebookId);
  const start = async (message: Parameters<typeof request>[0]): Promise<string | undefined> => {
    const reply = await request(message);
    if (!reply.ok) return reply.error.message;
    options.onStarted();
    return undefined;
  };
  openChoiceDialog({
    title: options.notebook ? downloadNotebook(options.notebook.name) : text.downloadAll,
    message: text.chooseFormat,
    opener: options.opener,
    choices: [
      {
        label: text.localCopy,
        hint: localCopyHint(options.notebook?.name),
        run: () => start({ type: 'export', notebookId }),
      },
      {
        label: text.docsCopy,
        hint: docsBlocked ?? text.docsCopyHint,
        disabled: docsBlocked !== undefined,
        run: () => start({ type: 'exportDocs', notebookId }),
      },
    ],
  });
}
