import { BACKUP_REMINDER_DAYS } from '../../shared/constants.ts';
import { errorMessage, lastBackup, text } from '../../shared/copy.ts';
import { listNotebooks } from '../../shared/db.ts';
import { request } from '../../shared/messages.ts';
import { local } from '../../shared/storage.ts';
import { daysSince } from '../../shared/time.ts';

type ChangeListener = Parameters<typeof chrome.storage.onChanged.addListener>[0];
/** The previous render's listener, removed on re-render so they don't stack. */
let listener: ChangeListener | undefined;

const ALL = 'all';

/** The "Last backup" line, and whether it is due: never exported, or 7 or more days ago (M-35). */
export function backupReminder(
  lastExportAt: number | undefined,
  now: number,
): { message: string; due: boolean } {
  if (lastExportAt === undefined) return { message: text.lastBackupNever, due: true };
  const days = daysSince(lastExportAt, now);
  return { message: lastBackup(days), due: days >= BACKUP_REMINDER_DAYS };
}

/** Export one or all notebooks, and the "Last backup" line, always shown here (M-33, M-34, M-35). */
export function exportSection(): HTMLElement {
  const root = document.createElement('div');
  const backup = document.createElement('p');
  const picker = document.createElement('select');
  picker.setAttribute('aria-label', text.sectionExport);
  const exportButton = document.createElement('button');
  exportButton.type = 'button';
  exportButton.textContent = text.exportNow;
  const error = document.createElement('p');
  error.className = 'field-error';
  error.setAttribute('role', 'alert');
  root.append(backup, picker, exportButton, error);

  const fail = (code: Parameters<typeof errorMessage>[0]): void => {
    error.textContent = errorMessage(code, 'other');
  };

  const renderBackup = async (): Promise<void> => {
    const { message, due } = backupReminder(await local.lastExportAt.get(), Date.now());
    backup.textContent = message;
    backup.classList.toggle('due', due);
  };

  const renderOptions = async (): Promise<void> => {
    const chosen = picker.value || ALL;
    const options = [new Option(text.exportAll, ALL)];
    for (const notebook of await listNotebooks())
      options.push(new Option(notebook.name, notebook.id));
    picker.replaceChildren(...options);
    picker.value = options.some((option) => option.value === chosen) ? chosen : ALL;
  };

  const logFailure = (what: string) => (failure: unknown) => {
    console.error(`[popup] ${what} failed`, failure);
  };

  exportButton.addEventListener('click', () => {
    error.textContent = '';
    exportButton.disabled = true;
    request({ type: 'export', notebookId: picker.value || ALL })
      .then((reply) => {
        if (!reply.ok) fail(reply.error.code);
      })
      .catch((failure: unknown) => {
        logFailure('export request')(failure);
        fail('export-failed');
      })
      .finally(() => {
        exportButton.disabled = false;
      });
  });
  // Notebooks can be added or renamed while Settings is open.
  picker.addEventListener(
    'focus',
    () => void renderOptions().catch(logFailure('reading notebooks')),
  );

  if (listener) chrome.storage.onChanged.removeListener(listener);
  listener = (changes, area) => {
    if (area === 'local' && 'lastExportAt' in changes) {
      void renderBackup().catch(logFailure('reading last backup'));
    }
  };
  chrome.storage.onChanged.addListener(listener);
  void renderOptions().catch(logFailure('reading notebooks'));
  void renderBackup().catch(logFailure('reading last backup'));
  return root;
}
