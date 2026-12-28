/** The polite live region where later tasks announce results (delete + Undo). */
export function statusSlot(): HTMLElement {
  const slot = document.createElement('div');
  slot.className = 'status-slot';
  slot.setAttribute('aria-live', 'polite');
  return slot;
}
