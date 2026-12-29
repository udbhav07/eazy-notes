import { errorMessage, text } from '../../shared/copy.ts';

export type DialogChoice = {
  label: string;
  hint?: string;
  /** Shown greyed out with its hint; not clickable. */
  disabled?: boolean;
  danger?: boolean;
  /** Resolves to an error message to show in the dialog, or undefined to close it. */
  run: () => Promise<string | undefined>;
};

/**
 * A modal list of choices plus Cancel. The native <dialog> traps focus and closes on Escape;
 * focus goes back to `opener` when it closes.
 */
export function openChoiceDialog(options: {
  title: string;
  message?: string;
  choices: readonly DialogChoice[];
  opener?: HTMLElement;
}): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.className = 'choice-dialog';
  const title = document.createElement('h2');
  title.id = 'choice-dialog-title';
  title.textContent = options.title;
  dialog.setAttribute('aria-labelledby', title.id);
  dialog.append(title);
  if (options.message !== undefined) {
    const message = document.createElement('p');
    message.textContent = options.message;
    dialog.append(message);
  }
  const error = document.createElement('p');
  error.className = 'field-error';
  error.setAttribute('role', 'alert');
  const buttons: HTMLButtonElement[] = [];
  const setBusy = (busy: boolean): void => {
    for (const button of buttons) button.disabled = busy || button.dataset.off === 'true';
  };
  for (const choice of options.choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = choice.danger === true ? 'choice danger' : 'choice';
    const label = document.createElement('span');
    label.className = 'choice-label';
    label.textContent = choice.label;
    button.append(label);
    if (choice.hint !== undefined) {
      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = choice.hint;
      button.append(hint);
    }
    if (choice.disabled === true) {
      button.dataset.off = 'true';
      button.disabled = true;
    }
    button.addEventListener('click', () => {
      error.textContent = '';
      setBusy(true);
      void choice
        .run()
        .catch((failure: unknown) => {
          console.error('[popup] dialog choice failed', failure);
          return errorMessage('internal', 'other');
        })
        .then((message) => {
          setBusy(false);
          if (message === undefined) dialog.close();
          else error.textContent = message;
        });
    });
    buttons.push(button);
  }
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'choice-cancel';
  cancel.textContent = text.cancel;
  cancel.addEventListener('click', () => dialog.close());
  buttons.push(cancel);
  dialog.append(...buttons, error);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (options.opener?.isConnected === true) options.opener.focus();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
