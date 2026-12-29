import { text } from '../shared/copy.ts';
import { INBOX_ID } from '../shared/constants.ts';
import { getNotebook, openDb } from '../shared/db.ts';
import { createNotebook } from '../shared/db.write.ts';
import { nameKey } from '../shared/names.ts';
import { local } from '../shared/storage.ts';
import { checkAccount } from './google/auth.ts';
import { sweep } from './notebooks.ts';
import { kick } from './sync/runner.ts';

export const SAVE_MENU_ID = 'save-selection';

function createSaveMenu(): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create(
      { id: SAVE_MENU_ID, title: text.menuSave, contexts: ['selection'] },
      () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(`contextMenus.create failed: ${error.message}`));
        else resolve();
      },
    );
  });
}

/** Opens (and migrates) the DB, then creates Inbox and makes it active if either is missing. */
export async function ensureInbox(now: number): Promise<void> {
  if (!(await getNotebook(INBOX_ID))) {
    await createNotebook({
      id: INBOX_ID,
      name: text.inboxName,
      nameKey: nameKey(text.inboxName),
      createdAt: now,
      lastUsedAt: now,
    });
  }
  if ((await local.activeNotebookId.get()) === undefined) {
    await local.activeNotebookId.set(INBOX_ID);
  }
}

type SettingsMigration = () => Promise<void>;

/**
 * `settingsMigrations[v]` upgrades `chrome.storage.local` from settingsVersion v to v + 1 (§5.6).
 * Steps are idempotent and never delete user data. Append only. Step 0 only stamps the version:
 * releases before it stored no marker and need no change.
 */
export const settingsMigrations: readonly SettingsMigration[] = [() => Promise.resolve()];

export const SETTINGS_VERSION = settingsMigrations.length;

/** Runs the pending `chrome.storage.local` migrations in order, saving progress after each. */
export async function migrateSettings(): Promise<void> {
  const stored = (await local.settingsVersion.get()) ?? 0;
  for (let version = stored; version < SETTINGS_VERSION; version++) {
    await settingsMigrations[version]?.();
    await local.settingsVersion.set(version + 1);
  }
}

async function openWelcome(): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
}

async function recreateSaveMenu(): Promise<void> {
  await chrome.contextMenus.removeAll();
  await createSaveMenu();
}

/**
 * `runtime.onInstalled`, every reason (§6.3). Settings migrate on every reason: a fresh install just gets stamped. Removing all menus first means a reload or an
 * update never hits a duplicate-id error. The welcome tab opens only on install (M-48). Inbox and the menu are set up independently, so a
 * menu failure never leaves the user without Inbox (M-15); the first failure is rethrown.
 */
export async function onInstalled(details: chrome.runtime.InstalledDetails): Promise<void> {
  // Settings migrate first and alone, so no step can race the setup below (e.g. activeNotebookId).
  const migration = await Promise.allSettled([migrateSettings()]);
  const results = [
    ...migration,
    ...(await Promise.allSettled([
      ensureInbox(Date.now()),
      recreateSaveMenu(),
      details.reason === 'install' ? openWelcome() : Promise.resolve(),
    ])),
  ];
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

/** `runtime.onStartup`: warm the DB (R-9), tidy deleted notes, check the account, kick sync. */
export async function onStartup(): Promise<void> {
  await openDb();
  await sweep();
  await checkAccount();
  kick();
}
