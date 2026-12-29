import {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  NOTEBOOK_NAME_MAX,
  TOAST_PREVIEW_MAX_CHARS,
  TOAST_PREVIEW_WORDS,
} from './constants.ts';
import type { ErrorCode } from './errors.ts';
import type { SyncReason } from './types.ts';

// Every user-facing string (PRD, Architecture). Pure: callers pass in platform, counts and time.

export type Platform = 'mac' | 'other';

const APP_NAME = 'eazy-notes';
const RIGHT_CLICK_SAVE = `right-click → Save to ${APP_NAME}`;

/** "1 note", "3 notes". */
export function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** "React" → "React notes", but "React notes" stays as is (never "notes notes", M-22). */
export function notebookNotes(name: string): string {
  return /\bnotes$/i.test(name) ? name : `${name} notes`;
}

// Apple's modifier order: Control, Option, Shift, Command.
const MAC_MODIFIERS: Readonly<Record<string, string>> = {
  MacCtrl: '⌃',
  Alt: '⌥',
  Option: '⌥',
  Shift: '⇧',
  Ctrl: '⌘',
  Command: '⌘',
};
const MAC_MODIFIER_ORDER = '⌃⌥⇧⌘';

/**
 * Display text for a shortcut as `chrome.commands.getAll()` reports it ('' when unset).
 * On a Mac, "Ctrl+Shift+X" becomes "⇧⌘X"; text already in symbols is kept.
 */
export function shortcutText(shortcut: string, platform: Platform): string {
  if (shortcut === '') return text.shortcutNotSet;
  if (platform !== 'mac') return shortcut;
  const keys = shortcut.split('+').map((key) => MAC_MODIFIERS[key] ?? key);
  const rank = (key: string): number => {
    const index = MAC_MODIFIER_ORDER.indexOf(key);
    return index === -1 ? MAC_MODIFIER_ORDER.length : index;
  };
  return keys.sort((a, b) => rank(a) - rank(b)).join('');
}

/** The platform's copy key: "Ctrl+C", or "⌘C" on a Mac. */
export function copyKey(platform: Platform): string {
  return platform === 'mac' ? '⌘C' : 'Ctrl+C';
}

/** The first few words of saved text, for the copy-fallback toast. */
export function preview(saved: string): string {
  const words = saved.trim().split(/\s+/);
  const head = Array.from(words.slice(0, TOAST_PREVIEW_WORDS).join(' '));
  const cut = head.length > TOAST_PREVIEW_MAX_CHARS || words.length > TOAST_PREVIEW_WORDS;
  return cut ? `${head.slice(0, TOAST_PREVIEW_MAX_CHARS).join('')}…` : head.join('');
}

/** Fixed strings. */
export const text = {
  appName: APP_NAME,
  notificationTitle: APP_NAME,
  menuSave: `Save to ${APP_NAME}`,
  shortcutNotSet: 'Not set',
  inboxName: 'Inbox',

  // Toasts and badges
  nothingSelected: 'Nothing selected',
  setupNeeded: 'One-time setup needed',
  clickIconToFinishSetup: `Click the ${APP_NAME} icon to finish setup`,
  clickIconToSwitch: `Click the ${APP_NAME} icon to switch notebooks`,
  cantReadSelection: `Can't read the selection here. Use ${RIGHT_CLICK_SAVE}`,
  tooFast: 'Too fast, try again',

  // Popup – note list
  noMatches: 'No notes match',
  allNotebooks: 'All notebooks',
  didntSyncFilter: "Didn't sync",
  synced: 'Synced',
  waitingToSync: 'Waiting to sync',
  screenshot: 'Screenshot',
  openScreenshot: 'Open screenshot full size',
  searchNotes: 'Search notes',
  filterNotes: 'Filter notes',
  retry: 'Retry',
  moveTo: 'Move to…',
  delete: 'Delete',
  deleted: 'Deleted.',
  deletedStillInDocs: 'Deleted here. Still in Google Docs.',
  undo: 'Undo',
  settings: 'Settings',
  back: 'Back',
  dismiss: 'Dismiss',

  // Header (M-29)
  connecting: 'Connecting to Google…',
  reconnectGoogle: 'Reconnect Google',
  driveFull: 'Google Drive is full. Free space, then retry',
  connect: 'Connect',
  connectGoogle: 'Connect Google',
  reconnect: 'Reconnect',
  disconnect: 'Disconnect',
  retryNow: 'Retry now',
  openDriveFolder: 'Open Drive folder',

  // Notebook picker
  newNotebook: 'New notebook…',
  current: 'current',
  searchNotebooks: 'Search notebooks',

  // Settings
  sectionGoogle: 'Google',
  sectionNotebooks: 'Notebooks',
  sectionShortcuts: 'Shortcuts',
  sectionCopyFallback: 'Copy fallback',
  sectionExport: 'Export',
  sectionAbout: 'About',
  rename: 'Rename',
  change: 'Change',
  shortcutSaveSelection: 'Save selected text',
  shortcutScreenshot: 'Take a screenshot',
  shortcutSwitchNotebook: 'Switch notebook',
  shortcutOpenPopup: `Open ${APP_NAME}`,
  shortcutTaken: 'This shortcut is used by another extension, so it was left unset.',
  changeShortcuts: 'Change shortcuts',
  fallbackSwitch: 'Make the shortcut work in PDFs and Google Docs',
  oneWaySync: "Changes you make in Google Docs stay in Docs; deleting here doesn't delete there",
  uninstallWarning:
    'Uninstalling deletes local notes. Your Google Docs and exports are the backups.',
  support: 'Support',
  privacyPolicy: 'Privacy policy',
  copyDebugInfo: 'Copy debug info',
  exportAll: 'Export all notebooks',
  exportNow: 'Export now',
  lastBackupNever: 'Last backup: Never',

  // Popup – permission request (M-08)
  grantExplanation:
    'To save from PDFs and Google Docs, eazy-notes reads the text you copy, only when you press the shortcut there.',
  allow: 'Allow',
  notNow: 'Not now',

  // Popup – confirm
  cancel: 'Cancel',
  copied: 'Copied',

  // Welcome page (M-48)
  welcomeNotebooks:
    'Every save goes to the active notebook. Each notebook is copied into its own Google Doc.',
  pinHint: 'Pin eazy-notes to the toolbar: the quick switcher opens under its icon.',

  // Sync alerts (M-53, §14)
  driveFullAlert: 'Google Drive is full. Notes are waiting to sync.',
} as const;

/** Connect errors (§8.1). */
export const connectError = {
  noChromeAccount: 'Sign in to Chrome first',
  signInDisabled: 'Chrome sign-in is turned off on this device',
  notGranted: "Google access wasn't granted. Try again and allow access.",
} as const;

/** Error text for every code except `clipboard-stale`, which needs the copy key. */
const errorText: Readonly<Record<Exclude<ErrorCode, 'clipboard-stale'>, string>> = {
  'nothing-selected': text.nothingSelected,
  'restricted-page': `${APP_NAME} can't run on this page`,
  'capture-failed': "Couldn't read the selection. Try again.",
  'capture-rate-limited': text.tooFast,
  'clipboard-denied': text.cantReadSelection,
  'setup-needed': text.setupNeeded,
  'name-empty': 'Enter a notebook name',
  'name-too-long': `Use ${NOTEBOOK_NAME_MAX} characters or fewer`,
  'name-spaces': 'Remove spaces at the start or end',
  'name-taken': 'A notebook with this name already exists',
  'inbox-protected': "Inbox can't be renamed or deleted",
  'same-notebook': 'The note is already in this notebook',
  'note-not-found': 'This note no longer exists',
  'notebook-not-found': 'This notebook no longer exists',
  'undo-expired': 'Too late to undo',
  'google-not-connected': 'Connect Google first',
  'google-no-chrome-account': connectError.noChromeAccount,
  'google-sign-in-disabled': connectError.signInDisabled,
  'google-not-granted': connectError.notGranted,
  'google-reconnect': text.reconnectGoogle,
  'google-wrong-account': 'Chrome is signed into a different Google account. Reconnect to use it.',
  'google-drive-full': text.driveFull,
  // The four SyncReason texts fit "Sync failed: <reason>. Retry", so they have no final period.
  'google-doc-too-big': 'The Doc is too big',
  'google-bad-image': "Google Docs couldn't use this image",
  'google-sharing-blocked': 'Your organisation blocks link sharing',
  'google-retry-limit': "Couldn't sync after several tries",
  offline: 'No internet connection',
  'export-failed': "Export didn't finish. Try again.",
  internal: 'Something went wrong. Try again.',
};

/** User-facing text for an error code (the `message` in a Reply error). */
export function errorMessage(code: ErrorCode, platform: Platform): string {
  return code === 'clipboard-stale' ? pressCopyFirst(platform) : errorText[code];
}

/** "Press Ctrl+C first, or right-click → Save to eazy-notes" (M-09). */
export function pressCopyFirst(platform: Platform): string {
  return `Press ${copyKey(platform)} first, or ${RIGHT_CLICK_SAVE}`;
}

/** "Added to React notes" (M-22). */
export function addedTo(notebookName: string): string {
  return `Added to ${notebookNotes(notebookName)}`;
}

/** "Added to queue, waiting for internet connection for saving to React notes" (M-22, offline). */
export function addedOffline(notebookName: string): string {
  return `Added to queue, waiting for internet connection for saving to ${notebookNotes(notebookName)}`;
}

/** "Added to queue, Please connect with google drive for saving to React notes" (M-22, not connected). */
export function addedNotConnected(notebookName: string): string {
  return `Added to queue, Please connect with google drive for saving to ${notebookNotes(notebookName)}`;
}

/** The not-connected text plus the saved-text preview for copy-fallback saves (M-22). */
export function addedNotConnectedWithPreview(notebookName: string, saved: string): string {
  return `${addedNotConnected(notebookName)}: "${preview(saved)}"`;
}

/** 'Added to React notes: "useEffect runs after…"' for copy-fallback saves (M-22). */
export function addedToWithPreview(notebookName: string, saved: string): string {
  return `${addedTo(notebookName)}: "${preview(saved)}"`;
}

/** The offline text plus the saved-text preview for copy-fallback saves (M-22). */
export function addedOfflineWithPreview(notebookName: string, saved: string): string {
  return `${addedOffline(notebookName)}: "${preview(saved)}"`;
}

/** "Moved to React notes" (journey 5). */
export function movedTo(notebookName: string): string {
  return `Moved to ${notebookNotes(notebookName)}`;
}

/** Confirm text for deleting a notebook (M-21). */
export function deleteNotebookConfirm(name: string): string {
  return `Delete "${name}"? Its notes move to Inbox. Its Google Doc stays in Drive.`;
}

/** Tab title of the image viewer. */
export const viewerTitle = `${text.screenshot} – ${APP_NAME}`;

/** "Now saving to React" (M-18). */
export function nowSavingTo(notebookName: string): string {
  return `Now saving to ${notebookName}`;
}

/** Empty note list with the user's actual save shortcut (M-31). */
export function noNotesYet(saveShortcut: string, platform: Platform): string {
  return saveShortcut === ''
    ? `No notes yet. Select text and ${RIGHT_CLICK_SAVE}.`
    : `No notes yet. Select text and press ${shortcutText(saveShortcut, platform)}.`;
}

/** Row label for a ⚠ note (M-24). */
export function syncFailed(reason: SyncReason): string {
  return `Sync failed: ${errorText[reason]}. ${text.retry}`;
}

/** Filter label for the active notebook (M-28). */
export function showing(notebookName: string): string {
  return `Showing: ${notebookName} ▾`;
}

/** "Create "React"" in the notebook picker (M-18). */
export function createNotebookNamed(typed: string): string {
  return `Create "${typed}"`;
}

/** Header segments (M-29); join them with `headerLine`. */
export function notConnected(waiting: number): string {
  return waiting === 0 ? 'Not connected' : `Not connected · ${waiting} will sync when you connect`;
}

/** Banner while Google isn't connected and notes are waiting (M-29); `waiting` is at least 1. */
export function connectBanner(waiting: number): string {
  const verb = waiting === 1 ? 'is' : 'are';
  return `Please connect your Google account. ${count(waiting, 'note')} ${verb} waiting to be saved to Google Docs.`;
}

export function syncing(waiting: number): string {
  return `Syncing ${waiting}…`;
}

export function offline(waiting: number): string {
  return `Offline · ${waiting} waiting`;
}

export function waiting(waiting: number): string {
  return `${waiting} waiting`;
}

export function didntSync(failed: number): string {
  return `${failed} didn't sync`;
}

/** Joins header segments: "Offline · 3 waiting · 1 didn't sync". */
export function headerLine(segments: readonly string[]): string {
  return segments.join(' · ');
}

/** "Open React in Google Docs" (M-30). */
export function openInDocs(notebookName: string): string {
  return `Open ${notebookName} in Google Docs`;
}

/** "Chrome is signed into a different Google account (x@…). Reconnect to use it." (§8.2). */
export function wrongAccount(email: string): string {
  return `Chrome is signed into a different Google account (${email}). Reconnect to use it.`;
}

/** Banners (M-46, M-47, organisation blocks sharing). */
export function docRecreated(notebookName: string): string {
  return `${notebookName} Doc was deleted in Drive, so a new one was created`;
}

export function docAlmostFull(notebookName: string): string {
  return `${notebookName} Doc is almost full. Create a new notebook (e.g. ${notebookName} 2) soon.`;
}

export function sharingBlocked(notebookName: string): string {
  return `Your organisation blocks link sharing, so screenshots can't be added to the ${notebookName} Doc`;
}

/** "Last backup: 3 days ago" (M-35). */
export function lastBackup(days: number): string {
  return days === 0 ? 'Last backup: today' : `Last backup: ${count(days, 'day')} ago`;
}

/** "3 notes didn't sync. Open eazy-notes to retry." (M-53). */
export function syncFailedAlert(failed: number): string {
  return `${count(failed, 'note')} didn't sync. Open ${APP_NAME} to retry.`;
}

/** "eazy-notes v0.1.0" in the popup footer. */
export function versionLabel(version: string): string {
  return `${APP_NAME} v${version}`;
}

/** "5 min ago" for the note list (M-24). */
export function relativeTime(then: number, now: number): string {
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)} h ago`;
  return `${count(Math.floor(elapsed / DAY_MS), 'day')} ago`;
}
