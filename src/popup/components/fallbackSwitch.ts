import { text } from '../../shared/copy.ts';

const CLIPBOARD: chrome.permissions.Permissions = { permissions: ['clipboardRead'] };

/** The copy-fallback switch (M-08, M-33): on means `clipboardRead` is granted; Chrome is the truth. */
export function fallbackSwitch(): HTMLElement {
  const root = document.createElement('div');
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  label.append(input, ` ${text.fallbackSwitch}`);
  const why = document.createElement('p');
  why.className = 'hint';
  why.textContent = text.fallbackWhy;
  const how = document.createElement('ul');
  how.className = 'explain';
  for (const line of [
    text.fallbackDocs,
    text.fallbackPdf,
    text.fallbackClipboard,
    text.fallbackOff,
  ]) {
    const item = document.createElement('li');
    item.textContent = line;
    how.append(item);
  }
  root.append(label, why, how);
  const sync = async (): Promise<void> => {
    input.checked = await chrome.permissions.contains(CLIPBOARD);
  };
  input.addEventListener('change', () => {
    // Request in the same click; Chrome's prompt may close the popup, and the service worker records the change.
    const change = input.checked
      ? chrome.permissions.request(CLIPBOARD).then(() => undefined)
      : chrome.permissions.remove(CLIPBOARD).then(() => undefined);
    change.then(sync).catch((error: unknown) => {
      console.error('[popup] copy fallback switch failed', error);
      sync().catch(() => undefined);
    });
  });
  sync().catch((error: unknown) => {
    console.error('[popup] reading clipboard permission failed', error);
  });
  return root;
}
