import type { QueueOpKind } from './types.ts';

export type ListFilter = 'active' | 'all' | 'failed';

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

export type PendingExport = { url: string; all: boolean };
export type PopupIntent = { view: 'switcher' | 'grant'; at: number };
export type PendingSave = { tabId: number; frameId: number; mode: 'A' | 'B'; at: number };

/** `chrome.storage.local` keys (Architecture §5.3). */
type LocalSchema = {
  settingsVersion: number;
  activeNotebookId: string;
  listFilter: ListFilter;
  google: GoogleState;
  docCache: Record<string, DocCacheEntry>;
  lastExportAt: number;
  pendingAlerts: PendingAlerts;
  notices: Notice[];
  errorLog: ErrorLogEntry[];
  fallbackEnabled: boolean;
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
  lastExportAt: true,
  pendingAlerts: true,
  notices: true,
  errorLog: true,
  fallbackEnabled: true,
});

export const session = accessors<SessionSchema>(() => chrome.storage.session, {
  popupIntent: true,
  pendingSave: true,
  lastFallbackHash: true,
  pendingExports: true,
  notConnectedBadge: true,
});
