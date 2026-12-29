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
  nothingSelected: 'Nothing selected. Highlight some text first, then press the shortcut.',
  setupNeeded: `One-time setup: allow ${APP_NAME} to read what you copy, so it can save from this page`,
  clickIconToFinishSetup: `Click the ${APP_NAME} icon to finish setup`,
  clickIconToSwitch: `Click the ${APP_NAME} icon to switch notebooks`,
  cantReadSelection: `Can't read the selection here. Use ${RIGHT_CLICK_SAVE}`,
  tooFast: 'Chrome allows about 2 screenshots a second. Wait a moment and try again.',

  // Popup – note list
  noMatches: 'No notes match',
  allNotebooks: 'All notebooks',
  synced: 'Synced',
  waitingToSync: 'Waiting to sync',
  screenshot: 'Screenshot',
  openScreenshot: 'Open screenshot full size',
  searchNotes: 'Search notes',
  filterNotes: 'Filter notes',
  retry: 'Retry',
  moveTo: 'Move to…',
  copyMarkdown: 'Copy',
  copyMarkdownLabel: 'Copy this note as Markdown',
  copyShownMarkdown: 'Copy shown notes as Markdown',
  nothingToCopy: 'No notes to copy. Change the search or filter first.',
  delete: 'Delete',
  deleted: 'Deleted.',
  deletedStillInDocs: 'Deleted here. Still in Google Docs.',
  undo: 'Undo',
  settings: 'Settings',
  back: 'Back',
  dismiss: 'Dismiss',

  // Header (M-29)
  currentNotebook: 'Current notebook',
  newNotebookButton: 'New notebook',
  newNotebookName: 'New notebook name',
  create: 'Create',
  driveSync: 'Google Drive sync',
  drivePaused: 'Paused · notes are saved on this computer only',
  connectedAllSynced: 'Connected · all notes synced',
  notConnectedLine: 'Not connected',
  syncHeld: 'Paused · Google Drive is full',
  queuedOffline: 'Saving to Google Docs is queued up. Please connect to the Internet.',
  queuedNotConnected: 'Saving to Google Docs is queued up. Please connect your Google account.',
  history: 'History',
  notSynced: 'Not synced',
  notebooksGroup: 'Notebooks',
  credit: 'Eazy Notes developed by',
  creditName: 'Udbhav Sai K',

  // Downloads
  downloadAll: 'Download all notebooks',
  download: 'Download',
  chooseFormat: 'Choose a format',
  localCopy: 'Local copy (.md + images)',
  docsCopy: 'Google Docs copy (.docx)',
  docsCopyHint: 'From your Google Doc, including edits you made in Docs.',
  docsNeedsGoogle: 'Needs Google connected and Drive sync on.',
  docsNoDoc: 'Not available: this notebook has no Google Doc yet.',
  downloadStarted: 'Download started. It goes to Downloads/eazy-notes.',

  // Remove extension
  sectionRemove: 'Remove extension',
  removeHint: 'Removing deletes the notes saved on this computer. You can download them first.',
  removeButton: 'Remove…',
  removeTitle: 'Remove eazy-notes?',
  removeDownloadFirst: 'Download all notes, then remove',
  removeNow: 'Remove without downloading',
  removeAfterDownload:
    'Your notes are downloading. When the download finishes, Chrome asks you to confirm the removal.',
  close: 'Close',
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
  sectionCopyFallback: 'PDFs & Google Docs',
  sectionExport: 'Downloads',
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
  fallbackWhy:
    "Google Docs, Sheets, Slides and Chrome's PDF viewer hide selected text from extensions, so the shortcut can't read it there.",
  fallbackDocs:
    'Google Docs, Sheets and Slides: the shortcut copies your selection for you, reads it, then puts back what was on your clipboard before.',
  fallbackClipboard:
    'The clipboard is read only at that moment, never in the background. Chrome asks once for permission to read it.',
  fallbackPdf:
    'PDFs and some embedded frames: press Ctrl+C (⌘C on a Mac) first, then the save shortcut.',
  fallbackOff: `Off: on those pages, use ${RIGHT_CLICK_SAVE} instead.`,
  oneWaySync: "Changes you make in Google Docs stay in Docs; deleting here doesn't delete there",
  uninstallWarning:
    'Uninstalling deletes local notes. Your Google Docs and exports are the backups.',
  support: 'Support',
  privacyPolicy: 'Privacy policy',
  copyDebugInfo: 'Copy debug info',
  debugInfoHint: 'For bug reports: paste it into a message to Support.',
  exportAll: 'All notebooks',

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
  pinHint: `Pin ${APP_NAME} to the toolbar: click the puzzle piece in Chrome's toolbar, then the pin next to ${APP_NAME}. The quick switcher opens under its icon.`,
  welcomeTitle: `Welcome to ${APP_NAME}`,
  welcomeTagline: 'Save what you read on any page into Google Docs, with one shortcut.',
  welcomeReady: 'Installed and ready',
  stepPin: 'Pin it to your toolbar',
  pinDone: `Done: ${APP_NAME} is already on your toolbar.`,
  stepSave: 'Save your first note',
  saveHow: 'Select text on any web page, then press',
  saveMore: `Or right-click the selection → Save to ${APP_NAME}. Screenshots and notebooks have shortcuts too.`,
  stepGoogle: 'Connect Google',
  optional: 'Optional',
  googleHow: 'Each notebook becomes its own Google Doc in your Drive, updated as you save.',
  googleSkip:
    'Skip for now: your notes are kept on this computer, and you can connect any time from Settings.',
  sectionBackup: 'Keep a backup',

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
  'restricted-page': `${APP_NAME} can't save on this page. Chrome blocks extensions on its own pages, the Chrome Web Store and extension pages. Open a website and try again.`,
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
  'google-reconnect': 'Your Google sign-in expired. Reconnect to keep saving to Google Docs.',
  'google-wrong-account': 'Chrome is signed into a different Google account. Reconnect to use it.',
  'google-drive-full': text.driveFull,
  // The four SyncReason texts fit "Sync failed: <reason>. Retry", so they have no final period.
  'google-doc-too-big': "The Doc reached Google's size limit. Move this note to a new notebook",
  'google-bad-image': "Google Docs couldn't use this image",
  'google-sharing-blocked': 'Your organisation blocks link sharing',
  'google-retry-limit': "Couldn't sync after several tries. Check your internet connection",
  offline: 'No internet connection',
  'export-failed': "Export didn't finish. Try again.",
  'docs-unavailable':
    'The Google Docs copy needs Google connected, Drive sync on and a Doc for this notebook. Download the local copy instead.',
  'docs-too-big':
    "Google can't convert a Doc this big (over 10 MB). Download the local copy instead.",
  internal:
    'Something went wrong. Try again. If it keeps happening, use Copy debug info in Settings and contact Support.',
};

/** User-facing text for an error code (the `message` in a Reply error). */
export function errorMessage(code: ErrorCode, platform: Platform): string {
  return code === 'clipboard-stale' ? pressCopyFirst(platform) : errorText[code];
}

/** What to do when a page hides the selection and nothing new was copied (M-09). */
export function pressCopyFirst(platform: Platform): string {
  return `This page hides selected text from extensions. To save it, press ${copyKey(platform)} to copy it, then press the save shortcut again. Or ${RIGHT_CLICK_SAVE}.`;
}

/** "Added to React notes" (M-22). */
export function addedTo(notebookName: string): string {
  return `Added to ${notebookNotes(notebookName)}`;
}

const QUEUED_OFFLINE = text.queuedOffline;
const QUEUED_NOT_CONNECTED = text.queuedNotConnected;

/** "Added to React notes. Saving to Google Docs is queued up. Please connect to the Internet." (M-22, offline). */
export function addedOffline(notebookName: string): string {
  return `${addedTo(notebookName)}. ${QUEUED_OFFLINE}`;
}

/** "Added to React notes. Saving to Google Docs is queued up. Please connect your Google account." (M-22, not connected). */
export function addedNotConnected(notebookName: string): string {
  return `${addedTo(notebookName)}. ${QUEUED_NOT_CONNECTED}`;
}

const LOCAL_ONLY = "Google Drive sync is off, so it's saved on this computer.";

/** "Added to React notes. Google Drive sync is off, so it's saved on this computer." */
export function addedLocalOnly(notebookName: string): string {
  return `${addedTo(notebookName)}. ${LOCAL_ONLY}`;
}

/** The Drive-sync-off text with the saved-text preview for copy-fallback saves. */
export function addedLocalOnlyWithPreview(notebookName: string, saved: string): string {
  return `${addedToWithPreview(notebookName, saved)}. ${LOCAL_ONLY}`;
}

/** The not-connected text with the saved-text preview for copy-fallback saves (M-22). */
export function addedNotConnectedWithPreview(notebookName: string, saved: string): string {
  return `${addedToWithPreview(notebookName, saved)}. ${QUEUED_NOT_CONNECTED}`;
}

/** 'Added to React notes: "useEffect runs after…"' for copy-fallback saves (M-22). */
export function addedToWithPreview(notebookName: string, saved: string): string {
  return `${addedTo(notebookName)}: "${preview(saved)}"`;
}

/** The offline text plus the saved-text preview for copy-fallback saves (M-22). */
export function addedOfflineWithPreview(notebookName: string, saved: string): string {
  return `${addedToWithPreview(notebookName, saved)}. ${QUEUED_OFFLINE}`;
}

/** A "Save to ▸" menu item: "Inbox (current)" for the active notebook (M-02). */
export function menuNotebook(name: string, isCurrent: boolean): string {
  return isCurrent ? `${name} (${text.current})` : name;
}

/** "Open Inbox notebook in Google Docs". */
export function openNotebookInDocs(notebookName: string): string {
  return `Open ${notebookName} notebook in Google Docs`;
}

/** "Download Inbox notebook". */
export function downloadNotebook(notebookName: string): string {
  return `Download ${notebookName} notebook`;
}

/** What the local copy zip holds, for the download dialog. */
export function localCopyHint(notebookName?: string): string {
  return notebookName === undefined
    ? 'From this computer. One zip with a .md file per notebook and an images folder. Works offline.'
    : `From this computer. A zip with ${notebookName}.md and an images folder. Works offline.`;
}

/** "12 notes" next to the History heading. */
export function notesCount(n: number): string {
  return count(n, 'note');
}

/** "Not connected · 3 notes waiting" in the Drive card. */
export function notConnectedWaiting(waiting: number): string {
  return `Not connected · ${count(waiting, 'note')} waiting`;
}

/** "Offline · 2 notes waiting" in the Drive card. */
export function offlineWaiting(waiting: number): string {
  return `Offline · ${count(waiting, 'note')} waiting`;
}

/** The Remove dialog's warning: how many local notes removing deletes. */
export function removeWarning(notes: number): string {
  return `Removing the extension deletes the ${count(notes, 'note')} saved on this computer. Your Google Docs are not touched.`;
}

/** "Version 0.1.0" in Settings → About. */
export function versionText(version: string): string {
  return `Version ${version}`;
}

/** "Copied 12 notes as Markdown" after "Copy shown notes as Markdown". */
export function copiedNotes(n: number): string {
  return `Copied ${count(n, 'note')} as Markdown`;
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
  // Retrying can't shrink a full Doc, so that one doesn't suggest it.
  const next = reason === 'google-doc-too-big' ? '' : ` ${text.retry}`;
  return `Sync failed: ${errorText[reason]}.${next}`;
}

/** "Create "React"" in the notebook picker (M-18). */
export function createNotebookNamed(typed: string): string {
  return `Create "${typed}"`;
}

export function syncing(waiting: number): string {
  return `Saving ${count(waiting, 'note')} to Google Docs…`;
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

/** "3 notes didn't sync. Open eazy-notes to retry." (M-53). */
export function syncFailedAlert(failed: number): string {
  return `${count(failed, 'note')} didn't sync. Open ${APP_NAME} to retry.`;
}

/** "5 min ago" for the note list (M-24). */
export function relativeTime(then: number, now: number): string {
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)} h ago`;
  return `${count(Math.floor(elapsed / DAY_MS), 'day')} ago`;
}
