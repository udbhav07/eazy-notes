import {
  DB_CHANNEL,
  INBOX_ID,
  POPUP_INTENT_GRANT_MS,
  POPUP_INTENT_SWITCHER_MS,
} from '../shared/constants.ts';
import { text, versionLabel } from '../shared/copy.ts';
import { getNotebook } from '../shared/db.ts';
import { request, type Reply } from '../shared/messages.ts';
import { local, session } from '../shared/storage.ts';
import { notebookPicker } from './components/notebookPicker.ts';
import { renderConfirm } from './views/confirm.ts';
import { renderGrant } from './views/grant.ts';
import { parseChanged, renderList, type ViewHandle } from './views/list.ts';
import { renderSettings } from './views/settings.ts';

// Warms the shared database connection: its first read is slow on a large library, so it runs
// while the page starts and storage is read. The result is unused.
getNotebook(INBOX_ID).catch((error: unknown) => {
  console.error('[popup] db warm-up failed', error);
});

type ViewName = 'list' | 'settings' | 'grant' | 'confirm' | 'switcher' | 'dropdown';

const viewHost = document.getElementById('view');
const footer = document.getElementById('version');
if (!viewHost || !footer) throw new Error('popup.html is missing its containers');
const root: HTMLElement = viewHost;
const title = document.getElementById('app-title');
if (title) title.textContent = text.appName;

let current: ViewHandle | undefined;

function show(view: ViewName): void {
  current?.dispose();
  current = undefined;
  const back = (): void => show('list');
  switch (view) {
    case 'list':
      current = renderList(root, {
        onSettings: () => show('settings'),
        onNotebook: () => show('dropdown'),
      });
      break;
    case 'settings':
      current = renderSettings(root, () => {
        back();
        root.querySelector<HTMLElement>('[aria-label="Settings"]')?.focus();
      });
      break;
    case 'grant':
      renderGrant(root);
      break;
    case 'confirm':
      renderConfirm(root, back);
      break;
    case 'switcher':
    case 'dropdown':
      showPicker(
        view,
        view === 'switcher'
          ? () => window.close()
          : () => {
              back();
              root.querySelector<HTMLElement>('.notebook-button')?.focus();
            },
      );
      break;
  }
}

/** The quick switcher closes the popup when done; the header dropdown returns to the list. */
function showPicker(mode: 'switcher' | 'dropdown', done: () => void): void {
  const finish = async (change: Promise<{ ok: true } | { ok: false; message: string }>) => {
    const outcome = await change;
    if (outcome.ok) done();
    return outcome.ok ? undefined : outcome.message;
  };
  local.activeNotebookId.get().then(
    (stored) => {
      const picker = notebookPicker({
        mode,
        current: stored ?? INBOX_ID,
        onPick: (notebookId) => finish(request({ type: 'setActive', notebookId }).then(toOutcome)),
        onCreate: (name) =>
          finish(request({ type: 'createNotebook', name, makeActive: true }).then(toOutcome)),
        onExit: done,
      });
      root.replaceChildren(picker.element);
      picker.focus();
    },
    (error: unknown) => {
      console.error('[popup] reading the active notebook failed', error);
      show('list');
    },
  );
}

function toOutcome(reply: Reply<unknown>): { ok: true } | { ok: false; message: string } {
  return reply.ok ? { ok: true } : { ok: false, message: reply.error.message };
}

/** Reads and clears the hand-off from a hotkey; a stale or missing intent opens the list. */
async function firstView(): Promise<ViewName> {
  const intent = await session.popupIntent.get();
  if (!intent) return 'list';
  await session.popupIntent.remove();
  const age = Date.now() - intent.at;
  if (intent.view === 'switcher') return age <= POPUP_INTENT_SWITCHER_MS ? 'switcher' : 'list';
  return age <= POPUP_INTENT_GRANT_MS ? 'grant' : 'list';
}

async function openHousekeeping(): Promise<void> {
  const reply = await request({ type: 'sweep' });
  if (!reply.ok) console.error('[popup] sweep failed', reply.error);
  await chrome.action.setBadgeText({ text: '' });
  // The popup never decides the badge: the SW puts the not-connected "!" back if it still applies.
  const badge = await request({ type: 'refreshBadge' });
  if (!badge.ok) console.error('[popup] refreshBadge failed', badge.error);
}

async function showVersion(output: HTMLElement): Promise<void> {
  const reply = await request({ type: 'getDebugInfo' });
  output.textContent = reply.ok ? versionLabel(reply.data.version) : reply.error.message;
}

// The SW posts this when the hotkey is pressed while the popup is already open (§6.3).
chrome.runtime.onMessage.addListener(
  (message: unknown, _sender, sendResponse: (reply: { ok: true }) => void) => {
    if (typeof message === 'object' && message !== null && 'show' in message) {
      if (message.show === 'switcher') {
        show('switcher');
        // The SW treats an unanswered message as "no popup" and would draw a second switcher.
        sendResponse({ ok: true });
      }
    }
    return false;
  },
);

const channel = new BroadcastChannel(DB_CHANNEL);
channel.onmessage = (event: MessageEvent<unknown>) => current?.refresh(parseChanged(event.data));

firstView()
  .then(show, (error: unknown) => {
    console.error('[popup] reading popupIntent failed', error);
    show('list');
  })
  .catch((error: unknown) => {
    console.error('[popup] first render failed', error);
  });
openHousekeeping().catch((error: unknown) => {
  console.error('[popup] open housekeeping failed', error);
});
showVersion(footer).catch((error: unknown) => {
  console.error('[popup] getDebugInfo failed', error);
});
