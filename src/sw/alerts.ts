import { DB_VERSION } from '../shared/constants.ts';
import { syncFailedAlert, text } from '../shared/copy.ts';
import { openDb } from '../shared/db.ts';
import type { DebugInfo } from '../shared/messages.ts';
import { local } from '../shared/storage.ts';
import type { QueueOpStatus } from '../shared/types.ts';

const SYNC_FAILED_ID = 'sync-failed';
const DRIVE_FULL_ID = 'drive-full';
const ALERT_ICON_URL = 'icons/icon-128.png';
const ALERT_BADGE = '!';

/** Badge first: a failed notification must never abort sync or hide the alert. */
async function showAlert(id: string, message: string): Promise<void> {
  await chrome.action.setBadgeText({ text: ALERT_BADGE });
  try {
    // The same id replaces the previous notification of its kind.
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: ALERT_ICON_URL,
      title: text.notificationTitle,
      message,
    });
  } catch (error) {
    console.error('[sw] notification failed', error);
  }
}

/** Notification, "!" badge and toast line when notes become ⚠ (M-53). */
export async function alertSyncFailed(failed: number): Promise<void> {
  await local.pendingAlerts.set({ ...(await local.pendingAlerts.get()), syncFailed: failed });
  await showAlert(SYNC_FAILED_ID, syncFailedAlert(failed));
}

/** Notification, "!" badge and toast line when the Drive-full pause starts (M-53). */
export async function alertDriveFull(): Promise<void> {
  await local.pendingAlerts.set({ ...(await local.pendingAlerts.get()), driveFull: true });
  await showAlert(DRIVE_FULL_ID, text.driveFullAlert);
}

/** Clears the Drive-full notification when the pause ends. */
export async function clearDriveFullAlert(): Promise<void> {
  await chrome.notifications.clear(DRIVE_FULL_ID);
  const pending = (await local.pendingAlerts.get()) ?? {};
  await local.pendingAlerts.set({ ...pending, driveFull: undefined });
}

/** Opens eazy-notes when the user clicks a sync alert. */
export async function onNotificationClicked(notificationId: string): Promise<void> {
  if (notificationId !== SYNC_FAILED_ID && notificationId !== DRIVE_FULL_ID) return;
  await chrome.notifications.clear(notificationId);
  try {
    await chrome.action.openPopup();
  } catch (error) {
    console.error('[sw] openPopup refused after notification click', error);
    await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') });
  }
}

async function countQueue(): Promise<Record<QueueOpStatus, number>> {
  const counts: Record<QueueOpStatus, number> = { ready: 0, running: 0, waiting: 0, failed: 0 };
  for (const op of await (await openDb()).getAll('queue')) counts[op.status]++;
  return counts;
}

/** Text for "Copy debug info". Never note content, titles, URLs or tokens (§14). */
export async function getDebugInfo(): Promise<DebugInfo> {
  const google = await local.google.get();
  return {
    version: chrome.runtime.getManifest().version,
    chromeVersion: /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? 'unknown',
    os: (await chrome.runtime.getPlatformInfo()).os,
    googleStatus: google?.status ?? 'disconnected',
    pausedReason: google?.pausedReason,
    queue: await countQueue(),
    errorLog: (await local.errorLog.get()) ?? [],
    schemaVersion: DB_VERSION,
  };
}
