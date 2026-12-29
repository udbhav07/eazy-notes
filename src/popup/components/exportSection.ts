import { openDownloadDialog } from './downloadDialog.ts';
import { errorMessage, text } from '../../shared/copy.ts';
import { listNotebooks } from '../../shared/db.ts';

const ALL = 'all';

/** Download one or all notebooks, as a local copy or a Google Docs copy (M-33, M-34). */
export function exportSection(): HTMLElement {
  const root = document.createElement('div');
  const picker = document.createElement('select');
  picker.setAttribute('aria-label', text.sectionExport);
  const exportButton = document.createElement('button');
  exportButton.type = 'button';
  exportButton.textContent = `${text.download}…`;
  const error = document.createElement('p');
  error.className = 'field-error';
  error.setAttribute('role', 'alert');
  const started = document.createElement('p');
  started.className = 'hint';
  started.setAttribute('role', 'status');
  root.append(picker, exportButton, error, started);

  const fail = (code: Parameters<typeof errorMessage>[0]): void => {
    error.textContent = errorMessage(code, 'other');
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

  // Local copy or Google Docs copy, asked in a dialog.
  exportButton.addEventListener('click', () => {
    error.textContent = '';
    started.textContent = '';
    const chosen = picker.selectedOptions[0];
    const notebook =
      chosen === undefined || chosen.value === ALL
        ? undefined
        : { id: chosen.value, name: chosen.textContent };
    openDownloadDialog({
      opener: exportButton,
      notebook,
      onStarted: () => {
        started.textContent = text.downloadStarted;
      },
    }).catch((failure: unknown) => {
      logFailure('download dialog')(failure);
      fail('export-failed');
    });
  });
  // Notebooks can be added or renamed while Settings is open.
  picker.addEventListener(
    'focus',
    () => void renderOptions().catch(logFailure('reading notebooks')),
  );

  void renderOptions().catch(logFailure('reading notebooks'));
  return root;
}
