import { deleteNotebookConfirm, errorMessage, text } from '../../shared/copy.ts';

export type ConfirmOptions = {
  /** Name of the notebook being deleted. */
  name: string;
  /** Runs the delete; resolves with an error message to show, or undefined on success. */
  onConfirm: () => Promise<string | undefined>;
};

/** Confirm deleting a notebook, with Delete and Cancel (M-21). Without options it only offers a way back. */
export function renderConfirm(
  root: HTMLElement,
  onBack: () => void,
  options?: ConfirmOptions,
): void {
  const question = document.createElement('p');
  question.textContent = options ? deleteNotebookConfirm(options.name) : '';
  const error = document.createElement('p');
  error.setAttribute('role', 'alert');
  error.className = 'field-error';
  const actions = document.createElement('div');
  actions.className = 'actions';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = text.cancel;
  cancel.addEventListener('click', onBack);
  actions.append(cancel);

  if (options) {
    const { onConfirm } = options;
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.textContent = text.delete;
    confirm.addEventListener('click', () => {
      confirm.disabled = true;
      onConfirm()
        .then((message) => {
          if (message === undefined) return onBack();
          error.textContent = message;
          confirm.disabled = false;
        })
        .catch((failure: unknown) => {
          console.error('[popup] delete notebook failed', failure);
          error.textContent = errorMessage('internal', 'other');
          confirm.disabled = false;
        });
    });
    actions.prepend(confirm);
  }
  root.replaceChildren(question, error, actions);
  cancel.focus();
}
