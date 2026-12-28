import type { DebugInfo } from '../shared/messages.ts';

// Alert functions are stubs with final signatures; T-7.10 implements them.

/** Notification, "!" badge and toast line when notes become ⚠ (M-53). */
export const alertSyncFailed: (failed: number) => Promise<void> = () => Promise.resolve();

/** Notification, "!" badge and toast line when the Drive-full pause starts (M-53). */
export function alertDriveFull(): Promise<void> {
  return Promise.resolve();
}

/** Clears the Drive-full notification when the pause ends. */
export function clearDriveFullAlert(): Promise<void> {
  return Promise.resolve();
}

/** Opens eazy-notes when the user clicks a sync alert. */
export const onNotificationClicked: (notificationId: string) => Promise<void> = () =>
  Promise.resolve();

/** Text for "Copy debug info". Never note content, titles, URLs or tokens (§14). */
export function getDebugInfo(): Promise<DebugInfo> {
  return Promise.resolve({ version: chrome.runtime.getManifest().version });
}
