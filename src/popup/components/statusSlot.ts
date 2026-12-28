import { errorMessage } from '../../shared/copy.ts';

export type StatusAction = {
  label: string;
  /** Resolves with an error text to show in the slot, or nothing on success (which clears it). */
  run: () => Promise<string | undefined>;
};

/** Why the slot emptied: its action succeeded, its time ran out, or it was replaced or cleared. */
export type ClearInfo = { reason: 'done' | 'timeout' | 'replaced'; hadFocus: boolean };

export type StatusOptions = {
  action?: StatusAction;
  /** The message, and any error that replaces it, disappears after this long. */
  ms?: number;
  /** Called once when this message goes away, so the owner can put keyboard focus somewhere. */
  onClear?: (info: ClearInfo) => void;
};

export type StatusSlot = {
  element: HTMLElement;
  show: (message: string, options?: StatusOptions) => void;
  /** Changes the text but keeps the action button, so keyboard focus stays on it. */
  setMessage: (message: string) => void;
  focusAction: () => void;
  clear: () => void;
};

/**
 * The live region for results such as "Deleted. Undo". It is always in the page, so screen
 * readers announce text added later.
 */
export function statusSlot(): StatusSlot {
  const element = document.createElement('div');
  element.className = 'status-slot';
  element.setAttribute('role', 'status');
  let message = document.createElement('span');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onClear: StatusOptions['onClear'];

  const dismiss = (reason: ClearInfo['reason']): void => {
    clearTimeout(timer);
    const hadFocus = element.contains(document.activeElement);
    const callback = onClear;
    onClear = undefined;
    element.replaceChildren();
    callback?.({ reason, hadFocus });
  };

  const show: StatusSlot['show'] = (text, options = {}) => {
    dismiss('replaced');
    const { action, ms } = options;
    onClear = options.onClear;
    message = document.createElement('span');
    message.textContent = text;
    element.replaceChildren(message);
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.addEventListener('click', () => {
        button.disabled = true;
        action.run().then(
          (failure) => (failure === undefined ? dismiss('done') : show(failure, { ms })),
          (error: unknown) => {
            console.error('[popup] status action failed', error);
            show(errorMessage('internal', 'other'), { ms });
          },
        );
      });
      element.append(button);
    }
    if (ms !== undefined) timer = setTimeout(() => dismiss('timeout'), ms);
  };

  return {
    element,
    show,
    setMessage: (text) => {
      message.textContent = text;
    },
    focusAction: () => element.querySelector('button')?.focus(),
    clear: () => dismiss('replaced'),
  };
}
