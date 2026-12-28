/** Facts about one frame for the save decision (Architecture §6.1 step 3). Never carries page text. */
export type ProbeFacts = {
  hasFocus: boolean;
  /** Trimmed length of the selection; 0 when nothing is selected or the input can't report one. */
  selLen: number;
  /** Tag of the focused element, followed through shadow roots; '' when nothing has focus. */
  activeTag: string;
  isPassword: boolean;
  isCanvasLike: boolean;
  isPdf: boolean;
};

/**
 * Injected with executeScript({ func: probe, allFrames: true }), so it must stay self-contained:
 * no imports and no references outside its own body.
 */
export function probe(): ProbeFacts {
  const SECRET_AUTOCOMPLETE = ['current-password', 'new-password', 'one-time-code'];
  const TEXT_SINK_URLS = ['about:blank', 'about:srcdoc'];

  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  const activeTag = active?.tagName ?? '';

  const isTextControl = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
    el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA';

  const inputSelectionLength = (el: HTMLInputElement | HTMLTextAreaElement): number => {
    try {
      const { selectionStart, selectionEnd, value } = el;
      if (selectionStart === null || selectionEnd === null) return 0;
      return value.slice(selectionStart, selectionEnd).trim().length;
    } catch {
      // Input types without a text selection (email, number) can throw; they count as unreadable.
      return 0;
    }
  };

  const autocomplete = (active?.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
  const isPassword =
    isTextControl(active) &&
    ((active.tagName === 'INPUT' && (active as HTMLInputElement).type === 'password') ||
      autocomplete.some((token) => SECRET_AUTOCOMPLETE.includes(token)));

  const documentSelLen = (document.getSelection()?.toString() ?? '').trim().length;
  const selLen = isPassword
    ? 0
    : isTextControl(active)
      ? inputSelectionLength(active)
      : documentSelLen;

  // Docs' text-event frame: an about:blank document whose editable element holds focus with no selection.
  const isEditable =
    activeTag === 'TEXTAREA' || (active as HTMLElement | null)?.isContentEditable === true;
  const isTextSink = TEXT_SINK_URLS.includes(location.href) && isEditable && selLen === 0;

  return {
    hasFocus: document.hasFocus(),
    selLen,
    activeTag,
    isPassword,
    isCanvasLike: activeTag === 'CANVAS' || isTextSink,
    isPdf: document.contentType === 'application/pdf',
  };
}
