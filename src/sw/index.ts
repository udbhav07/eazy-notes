import { onNotificationClicked, watchNotConnectedBadge } from './alerts.ts';
import { onAlarm, onCommand, onMenuClicked } from './commands.ts';
import { onGrantPort, onPermissionsAdded, onPermissionsRemoved } from './fallback.ts';
import { checkAccount } from './google/auth.ts';
import { onInstalled, onStartup } from './install.ts';
import { onRuntimeMessage } from './messages.ts';
import { watchListSnapshot } from './listSnapshot.ts';
import { onDownloadChanged } from './offscreenHost.ts';

// Every listener is registered synchronously at the top level, so Chrome can wake this worker
// for any of them (§2). Each one hands off to one service function.

/** Services report their own errors; this only makes sure nothing fails unseen. */
function run(task: Promise<void>, listener: string): void {
  task.catch((error: unknown) => {
    console.error(`[sw] ${listener} failed`, error);
  });
}

chrome.commands.onCommand.addListener((command, tab) => {
  run(onCommand(command, tab), `command ${command}`);
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  run(onMenuClicked(info, tab), 'context menu click');
});
chrome.runtime.onMessage.addListener(onRuntimeMessage);
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'grant') onGrantPort(port);
});
chrome.permissions.onAdded.addListener((permissions) => {
  run(onPermissionsAdded(permissions), 'permissions.onAdded');
});
chrome.permissions.onRemoved.addListener((permissions) => {
  run(onPermissionsRemoved(permissions), 'permissions.onRemoved');
});
chrome.downloads.onChanged.addListener(onDownloadChanged);
chrome.alarms.onAlarm.addListener((alarm) => {
  run(onAlarm(alarm), `alarm ${alarm.name}`);
});
chrome.runtime.onStartup.addListener(() => {
  run(onStartup(), 'onStartup');
});
chrome.runtime.onInstalled.addListener((details) => {
  run(onInstalled(details), 'onInstalled');
});
chrome.identity.onSignInChanged.addListener(() => {
  run(checkAccount(), 'identity.onSignInChanged');
});
chrome.notifications.onClicked.addListener((notificationId) => {
  run(onNotificationClicked(notificationId), 'notification click');
});

// One place sees every queue write (DB channel) and every Google status write (storage).
watchNotConnectedBadge();
watchListSnapshot();
