// Limits, timeouts and budgets named in Architecture §3, §5, §6, §10.3 and §14.

export const SECOND_MS = 1000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

// Database (§5.2)
export const DB_CHANNEL = 'db';
export const DB_NAME = 'eazy-notes';
export const DB_VERSION = 1;
export const INBOX_ID = 'inbox';

// Notebooks and notes (§5.2, PRD Key rules)
export const NOTEBOOK_NAME_MAX = 60;
export const UNDO_DELETE_MS = 5 * SECOND_MS;
export const THUMB_MAX_SIDE_PX = 240;

// chrome.storage (§5.3, §5.4)
export const NOTICES_MAX = 20;
export const ERROR_LOG_MAX = 20;
export const POPUP_INTENT_SWITCHER_MS = 2 * SECOND_MS;
export const POPUP_INTENT_GRANT_MS = 60 * SECOND_MS;
export const PENDING_SAVE_MS = 60 * SECOND_MS;

// Save, toast and badge (§6.1, PRD M-13, M-22, M-23)
export const SAVE_TOAST_MS = 4 * SECOND_MS;
// Errors explain what to do next, so they stay up longer.
export const ERROR_TOAST_MS = 5 * SECOND_MS;
export const BADGE_MS = 2 * SECOND_MS;
export const TOAST_PREVIEW_WORDS = 3;
export const TOAST_PREVIEW_MAX_CHARS = 40;
export const SCREENSHOT_MIN_SIDE_PX = 5;

// In-page quick switcher fallback (§6.3, R-2): pings keep the service worker alive while it waits;
// the page closes the switcher on its own well before a user would still expect it to be there.
export const SWITCHER_KEEPALIVE_MS = 20 * SECOND_MS;
export const SWITCHER_SELF_CLOSE_MS = 4 * MINUTE_MS;

// Offscreen document (§6.3)
export const OFFSCREEN_IDLE_MS = 60 * SECOND_MS;
// Popup (§6.3)
// Popup (§6.3, PRD M-35)
export const LIST_BATCH_SIZE = 100;
export const SEARCH_DEBOUNCE_MS = 100;
// Longest note text a list row shows; the service worker's snapshot cuts to the same length (§5.4).
export const ROW_PREVIEW_CHARS = 300;

// Google requests (§6.4, §7.4)
export const GOOGLE_REQUEST_TIMEOUT_MS = 25 * SECOND_MS;
export const GOOGLE_WRITES_PER_SECOND = 1;
export const GOOGLE_READS_PER_SECOND = 5;
export const DOC_SIZE_LIMIT = 1_020_000;
export const DOC_ALMOST_FULL_RATIO = 0.8;
export const IMAGE_UPLOAD_MAX_PIXELS = 25_000_000;
export const IMAGE_UPLOAD_MAX_WIDTH_PX = 1250;
export const CSS_PX_TO_PT = 0.75;

// Sync retry rules (§10.3)
export const SYNC_BACKOFF_MS: readonly number[] = [
  30 * SECOND_MS,
  2 * MINUTE_MS,
  10 * MINUTE_MS,
  30 * MINUTE_MS,
];
export const RETRY_AFTER_DEFAULT_MS = 5 * SECOND_MS;
export const RETRY_AFTER_MAX_MS = 60 * SECOND_MS;
export const SYNC_MAX_ATTEMPTS = 8;
export const SYNC_MAX_AGE_MS = 24 * HOUR_MS;
export const SYNC_MAX_KILLS = 5;
export const REVISION_CONFLICT_MAX_REBUILDS = 3;
export const ALARM_MIN_DELAY_MS = 30 * SECOND_MS;
export const DRIVE_FULL_RECHECK_MS = 30 * MINUTE_MS;

// Google Drive / Docs (§6.4 Discovery)
export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const DRIVE_DOC_MIME = 'application/vnd.google-apps.document';
export const DRIVE_ROOT_FOLDER_NAME = 'eazy-notes';
export const DRIVE_SCREENSHOTS_FOLDER_NAME = 'screenshots';
export const DRIVE_APP_PROPERTY_KEY = 'eazyNotes';
/** Docs' default US Letter page (612 pt) with 72 pt side margins, used when `documentStyle` omits them. */
export const DOC_DEFAULT_MARGIN_PT = 72;
export const DOC_DEFAULT_CONTENT_WIDTH_PT = 468;

// Google auth (§8)
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const DRIVE_FOLDER_URL = 'https://drive.google.com/drive/folders/';
export const DOC_URL = 'https://docs.google.com/document/d/';
/** The popup footer's credit link. */
export const DEVELOPER_URL = 'https://udbhavsai.com';
