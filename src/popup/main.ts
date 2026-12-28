import { DB_CHANNEL, POPUP_INTENT_GRANT_MS } from '../shared/constants.ts';
import { versionLabel } from '../shared/copy.ts';
import { request } from '../shared/messages.ts';
import { session } from '../shared/storage.ts';
import { statusSlot } from './components/statusSlot.ts';
import { renderConfirm } from './views/confirm.ts';
import { renderGrant } from './views/grant.ts';
import { parseChanged, renderList, type ViewHandle } from './views/list.ts';
import { renderSettings } from './views/settings.ts';

type ViewName = 'list' | 'settings' | 'grant' | 'confirm';

const viewHost = document.getElementById('view');
const footer = document.getElementById('version');
const slotHost = document.getElementById('status-slot-host');
if (!viewHost || !footer || !slotHost) throw new Error('popup.html is missing its containers');
const root: HTMLElement = viewHost;
slotHost.append(statusSlot());

let current: ViewHandle | undefined;

function show(view: ViewName): void {
  current?.dispose();
  current = undefined;
  const back = (): void => show('list');
  switch (view) {
    case 'list':
      current = renderList(root, { onSettings: () => show('settings') });
      break;
    case 'settings':
      renderSettings(root, back);
      break;
    case 'grant':
      renderGrant(root, back);
      break;
    case 'confirm':
      renderConfirm(root, back);
      break;
  }
}

/** Reads and clears the hand-off from a hotkey; a stale or missing intent opens the list. */
async function firstView(): Promise<ViewName> {
  const intent = await session.popupIntent.get();
  if (!intent) return 'list';
  await session.popupIntent.remove();
  const age = Date.now() - intent.at;
  // The switcher view arrives with T-4.3; until then its intent opens the list.
  return intent.view === 'grant' && age <= POPUP_INTENT_GRANT_MS ? 'grant' : 'list';
}

async function openHousekeeping(): Promise<void> {
  const reply = await request({ type: 'sweep' });
  if (!reply.ok) console.error('[popup] sweep failed', reply.error);
  await chrome.action.setBadgeText({ text: '' });
}

async function showVersion(output: HTMLElement): Promise<void> {
  const reply = await request({ type: 'getDebugInfo' });
  output.textContent = reply.ok ? versionLabel(reply.data.version) : reply.error.message;
}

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
