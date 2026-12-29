import { fallbackSwitch } from '../popup/components/fallbackSwitch.ts';
import { googleSection } from '../popup/components/googleSection.ts';
import { shortcutText, text, type Platform } from '../shared/copy.ts';

declare const __SUPPORT_URL__: string;
declare const __PRIVACY_POLICY_URL__: string;

const SHORTCUTS_URL = 'chrome://extensions/shortcuts';
const COMMAND_LABELS: Readonly<Record<string, string>> = {
  'save-selection': text.shortcutSaveSelection,
  screenshot: text.shortcutScreenshot,
  'switch-notebook': text.shortcutSwitchNotebook,
};

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`welcome.html is missing #${id}`);
  return node;
}

function setText(id: string, content: string): HTMLElement {
  const node = byId(id);
  node.textContent = content;
  return node;
}

function externalLink(label: string, href: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.textContent = label;
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

async function readPlatform(): Promise<Platform> {
  try {
    return (await chrome.runtime.getPlatformInfo()).os === 'mac' ? 'mac' : 'other';
  } catch (error) {
    console.error('[welcome] getPlatformInfo failed', error);
    return 'other';
  }
}

/** The three shortcuts with their actual keys; true when one that ships with a key lost it. */
async function renderShortcuts(): Promise<boolean> {
  const [commands, platform] = await Promise.all([chrome.commands.getAll(), readPlatform()]);
  const declared = chrome.runtime.getManifest().commands ?? {};
  let anyTaken = false;
  const rows = commands
    .filter((command) => command.name !== undefined && command.name in COMMAND_LABELS)
    .map((command) => {
      const name = command.name as string;
      const shortcut = command.shortcut ?? '';
      const taken = shortcut === '' && Boolean(declared[name]?.suggested_key);
      anyTaken ||= taken;
      const row = document.createElement('li');
      const keys = document.createElement('kbd');
      keys.textContent = shortcutText(shortcut, platform);
      row.append(`${COMMAND_LABELS[name]}: `, keys);
      if (taken) {
        const hint = document.createElement('span');
        hint.className = 'warning';
        hint.textContent = ` ${text.shortcutTaken}`;
        row.append(hint);
      }
      return row;
    });
  byId('shortcuts').replaceChildren(...rows);
  return anyTaken;
}

async function showPinHint(): Promise<void> {
  const settings = await chrome.action.getUserSettings();
  if (!settings.isOnToolbar) {
    const hint = setText('pin', text.pinHint);
    hint.hidden = false;
  }
}

function logFailure(what: string): (error: unknown) => void {
  return (error) => console.error(`[welcome] ${what} failed`, error);
}

setText('title', text.appName);
setText('shortcuts-heading', text.sectionShortcuts);
setText('notebooks-heading', text.sectionNotebooks);
setText('notebooks', text.welcomeNotebooks);
setText('google-heading', text.sectionGoogle);
setText('fallback-heading', text.sectionCopyFallback);
setText('about-heading', text.sectionAbout);
setText('uninstall', text.uninstallWarning);
byId('google').append(googleSection());
byId('fallback').append(fallbackSwitch());

const links = byId('links');
if (__SUPPORT_URL__) links.append(externalLink(text.support, __SUPPORT_URL__), ' ');
if (__PRIVACY_POLICY_URL__) links.append(externalLink(text.privacyPolicy, __PRIVACY_POLICY_URL__));

// chrome:// pages can't be opened by a plain link.
const changeShortcuts = setText('change-shortcuts', text.changeShortcuts);
changeShortcuts.addEventListener('click', () => {
  chrome.tabs.create({ url: SHORTCUTS_URL }).catch(logFailure('opening shortcuts'));
});

renderShortcuts()
  .then((anyTaken) => {
    if (!anyTaken) return;
    changeShortcuts.classList.add('attention');
    changeShortcuts.setAttribute('aria-describedby', 'shortcuts-warning');
    setText('shortcuts-warning', text.shortcutTaken).hidden = false;
  })
  .catch(logFailure('reading shortcuts'));
showPinHint().catch(logFailure('reading toolbar state'));
