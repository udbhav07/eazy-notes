import type { Note, QueueOpKind } from './types.ts';

/** The History filter: the active notebook, every notebook, notes not yet in Docs, or one notebook. */
export type ListFilter = 'active' | 'all' | 'unsynced' | `nb:${string}`;

export type GoogleState = {
  status: 'disconnected' | 'connecting' | 'connected' | 'reconnect';
  email?: string;
  permissionId?: string;
  folderId?: string;
  screenshotsFolderId?: string;
  pausedReason?: 'driveFull';
  /** Chrome's current account when it differs from the connected one (§8.2). */
  wrongAccountEmail?: string;
};

export type DocCacheEntry = {
  docId: string;
  revisionId: string;
  endIndex: number;
  endsEmpty: boolean;
};

export type PendingAlerts = { syncFailed?: number; driveFull?: true };

export type Notice = {
  id: string;
  kind: 'docRecreated' | 'docAlmostFull' | 'sharingBlocked';
  notebookId?: string;
  at: number;
};

/** One sync error for "Copy debug info". Never content, titles, URLs or tokens (§14). */
export type ErrorLogEntry = { at: number; opKind: QueueOpKind; errorClass: string; code: string };

/** `uninstall`: remove the extension once this download completes (Settings → Remove). */
export type PendingExport = { url: string; all: boolean; uninstall?: true };
export type PopupIntent = { view: 'switcher' | 'grant'; at: number };
export type PendingSave = { tabId: number; frameId: number; mode: 'A' | 'B'; at: number };

/** The fields a list row renders (§5.4). */
export type SnapshotNote = Pick<
  Note,
  'id' | 'notebookId' | 'type' | 'plain' | 'title' | 'url' | 'createdAt' | 'sync' | 'syncReason'
>;

/** The popup's first paint: the newest rows of its two default views (§5.4). */
export type ListSnapshot = {
  at: number;
  notebookId: string;
  notebookName: string;
  /** Newest live notes in every notebook. */
  all: SnapshotNote[];
  /** Newest live notes in `notebookId`. */
  notebook: SnapshotNote[];
};

/** `chrome.storage.local` keys (Architecture §5.3). */
type LocalSchema = {
  settingsVersion: number;
  activeNotebookId: string;
  listFilter: ListFilter;
  google: GoogleState;
  docCache: Record<string, DocCacheEntry>;
  pendingAlerts: PendingAlerts;
  notices: Notice[];
  errorLog: ErrorLogEntry[];
  fallbackEnabled: boolean;
  /** False while the user has paused Google Drive sync; unset means on. */
  driveSync: boolean;
};

/** `chrome.storage.session` keys (Architecture §5.4). */
type SessionSchema = {
  popupIntent: PopupIntent;
  pendingSave: PendingSave;
  lastFallbackHash: string;
  /** Export downloads in progress by download ID, so a restarted service worker can still finish them (§6.3). */
  pendingExports: Record<string, PendingExport>;
  /** Set while the not-connected "!" on the toolbar icon was put there by `refreshNotConnectedBadge`. */
  notConnectedBadge: true;
  /** Written only by the service worker; the popup reads it (§5.4). */
  listSnapshot: ListSnapshot;
};

export type StorageKey<T> = {
  /** Resolves to `undefined` when the key was never set. */
  get(): Promise<T | undefined>;
  set(value: T): Promise<void>;
  remove(): Promise<void>;
};

function storageKey<T>(area: () => chrome.storage.StorageArea, key: string): StorageKey<T> {
  return {
    get: async () => (await area().get(key))[key] as T | undefined,
    set: (value) => area().set({ [key]: value }),
    remove: () => area().remove(key),
  };
}

type Accessors<Schema> = { readonly [K in keyof Schema]: StorageKey<Schema[K]> };

/** `keys` lists every key of `Schema`, so the type checker catches a missing accessor. */
function accessors<Schema>(
  area: () => chrome.storage.StorageArea,
  keys: { readonly [K in keyof Schema]: true },
): Accessors<Schema> {
  return Object.fromEntries(
    Object.keys(keys).map((key) => [key, storageKey(area, key)]),
  ) as Accessors<Schema>;
}

// The area is looked up on each call, so importing this module needs no `chrome` global.
export const local = accessors<LocalSchema>(() => chrome.storage.local, {
  settingsVersion: true,
  activeNotebookId: true,
  listFilter: true,
  google: true,
  docCache: true,
  pendingAlerts: true,
  notices: true,
  errorLog: true,
  fallbackEnabled: true,
  driveSync: true,
});

export const session = accessors<SessionSchema>(() => chrome.storage.session, {
  popupIntent: true,
  pendingSave: true,
  lastFallbackHash: true,
  pendingExports: true,
  notConnectedBadge: true,
  listSnapshot: true,
});
