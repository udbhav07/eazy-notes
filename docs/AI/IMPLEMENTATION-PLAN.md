# Implementation Plan — eazy-notes

## How to use this plan
Work top to bottom. A task can start as soon as everything in its **Depends on** list is done; tasks listed as **Parallel-safe** can run at the same time because they own different files. Status lives in [PROGRESS.md](PROGRESS.md), not here. Product behaviour is in [PRD.md](PRD.md) (M-IDs); design is in [ARCHITECTURE.md](ARCHITECTURE.md) (§ numbers). Every task follows [CLAUDE.md](../../CLAUDE.md) and the rules in `docs/internal/` that apply to this project. Rules written for other kinds of project (AWS/CDK infrastructure, servers, metrics, feature flags) don't apply: this is a serverless browser extension with no telemetry (PRD Privacy, Architecture §2).

**Ownership rule.** A file belongs to one task at a time. If a task edits a file that an earlier task created, it depends on that task. Several tasks create **stubs**: exported functions that throw `AppError('internal')` or do nothing, with the right signatures. Stubs let shared files (router, listeners, views, settings sections) be written once, so later tasks can fill them in without touching the shared file.

**Human steps.** Tasks marked **(human-in-the-loop)** need the user. The lead stops, pings the user with the exact instructions in the task, and waits. Agents never write to `.env*` files. The user types those values.

## Milestones
1. **Runnable skeleton**: the extension loads, the popup gets a reply from the service worker, and check/test/e2e/build/CI pass.
2. **Setup and prototype spikes**: Google Cloud and the extension ID are set up. R-1…R-10, R-18 and R-20…R-25 (Architecture §18) are answered and recorded in PROGRESS.md.
3. **Contracts and local text save**: select text, press Ctrl+Shift+X, and a toast appears with the note in IndexedDB. Right-click save also works.
4. **Popup and notebooks (local)**: note list with search and filters, quick switcher, notebook create/rename/delete, move, delete with undo, settings.
5. **Screenshots**: Ctrl+Shift+S, drag, an exact crop is saved, plus a thumbnail and a full-size viewer.
6. **Copy fallback**: one key in Google Docs and Ctrl+C (⌘C on Mac) plus the key in a PDF, after one permission prompt.
7. **Google Docs sync**: connect, notes and images reach their Docs in order, offline catch-up, move/rename sync, ⚠/Retry, pause/reconnect, alerts.
8. **Export and first run**: zip export with a backup reminder, and the welcome page on install.
9. **Hardening and release**: speed and accessibility targets measured, upgrade and privacy guards, privacy policy live, store package and listing ready.

---

## Milestone 1 — Runnable skeleton
Goal: `npm run dev` builds an unpacked extension that loads. The popup sends one typed message to the service worker and shows the reply. Every required command and CI pass. Nothing else.

### T-1.1 — Toolchain, build script and CI
- PRD: none (enabling)
- Architecture refs: §3, §4.1, §4.3, §12.1, §15.5
- Role: build/tooling
- Depends on: none
- Parallel-safe with: none
- Files owned: `package.json`, `package-lock.json`, `.nvmrc`, `tsconfig.json`, `eslint.config.js`, `.prettierrc`, `vitest.config.ts`, `scripts/build.ts`, `.github/workflows/ci.yml`, `.gitignore`, `test/unit/scripts/build.test.ts`
- Steps:
  1. Pin Node Active LTS in `.nvmrc`. Add dev dependencies at exact versions (TypeScript, `@types/chrome`, esbuild, ESLint + typescript-eslint, Prettier, Vitest, fake-indexeddb) and the scripts `dev`, `check`, `test`, `e2e`, `build`.
  2. `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`. ESLint: `recommended-type-checked`, `no-floating-promises`, `no-misused-promises`, a ban on `innerHTML`/`outerHTML`/`insertAdjacentHTML`, and the §4.3 import rules as `no-restricted-imports` per folder.
  3. `scripts/build.ts`: bundle every entry point in the §4.1 tree (SW, page scripts, offscreen, popup, welcome, viewer). Skip an entry whose source file doesn't exist yet, so later tasks never edit this list. Merge `manifest.base.json` with the dev or store overlay. Inject `OAUTH_CLIENT_ID`, `EXTENSION_PUBLIC_KEY`, `PRIVACY_POLICY_URL` and `SUPPORT_URL` from the environment or `.env.local`, and expose the build defines listed in Architecture §12.1. When a value is missing: the dev build warns and continues, the store build fails and names the missing variable. Enforce the §3 bundle budgets.
  4. `.gitignore`: add `node_modules/`, `dist/`, `.env*`, `test-results/`, `playwright-report/`.
  5. CI runs `npm ci` → `check` → `test` → `build` on push and PR.
  6. Unit-test the budget check and the manifest merge.
- Done when: `npm run check`, `npm run test` and `npm run build` pass on a clean clone. The build fails when a fake oversized bundle exceeds its budget, and a test proves it. CI is green. Applicable `docs/internal/` rules are met (pinned versions, no secrets).
- Commit point: one commit.

### T-1.2 — Hello extension and e2e harness
- PRD: none (enabling); first slice of M-52 (`getDebugInfo`)
- Architecture refs: §4.1, §7.1, §7.2, §15.3
- Role: frontend + tests
- Depends on: T-1.1
- Parallel-safe with: none
- Files owned: `src/manifest.base.json`, `src/manifest.dev.json`, `src/manifest.store.json`, `src/sw/index.ts`, `src/shared/messages.ts`, `src/popup/popup.html`, `src/popup/main.ts`, `playwright.config.ts`, `test/e2e/fixtures.ts`, `test/e2e/skeleton.spec.ts`, `.github/workflows/ci.yml` (adds the e2e step), `package.json` (adds Playwright)
- Steps:
  1. Minimal MV3 manifest: name, version, `minimum_chrome_version`, background SW, action popup. No permissions yet.
  2. `shared/messages.ts` with only `getDebugInfo` and the `Reply<T>` shape. The SW answers with the extension version.
  3. The popup sends `getDebugInfo` and shows "eazy-notes v<version>" using `textContent`.
  4. Playwright fixture: launch Chromium with the unpacked `dist/dev/` in a persistent context and get the extension ID. Spec: open the popup URL and assert the version text.
  5. Add `e2e` to CI.
- Done when: all four required commands pass locally and in CI, the skeleton spec passes, and the extension loads by hand from `dist/dev/` with no errors.
- Commit point: one commit.

---

## Milestone 2 — Setup and prototype spikes
Goal: Google Cloud and the extension ID are ready, and every prototype risk in Architecture §18 (R-1…R-10, R-18 and R-20…R-25) has a recorded answer. R-19 is not a spike; it is checked in T-9.4. Spike code is throwaway: it lives on `spike/*` branches and is never merged. The lead writes each result (works / fallback chosen) into `PROGRESS.md` under "Spike results". M2 runs alongside M3–M6. M7 must not start until T-2.3 is recorded.

### T-2.1 — Google Cloud, OAuth client and extension ID (human-in-the-loop)
- PRD: M-36 (prerequisite), M-50 (prerequisite)
- Architecture refs: §12.1, §12.2, §12.3 "One-time setup"
- Role: lead
- Depends on: T-1.2
- Parallel-safe with: everything in M3–M6
- Files owned: none. The user creates and edits `.env.local`; agents never write it.
- Steps:
  1. Build the first draft with placeholder values, `BUILD_TARGET=store OAUTH_CLIENT_ID=placeholder PRIVACY_POLICY_URL=https://example.com SUPPORT_URL=https://example.com npm run build`, then zip `dist/store/` by hand. This draft is never published; it only gets the permanent extension ID.
  2. **Ping the user** with this message, word for word:
     > I need a few values before Google sync can be built. Please create `.env.local` at the repo root (it is git-ignored) and type these in as `NAME=value` lines:
     > - **`EXTENSION_PUBLIC_KEY`**: pins the extension ID so the OAuth client matches. Get it by (1) registering at the Chrome Web Store Developer Dashboard (https://chrome.google.com/webstore/devconsole, one-time $5 fee); (2) **Add new item**, uploading the zip I built at `<path>`, and saving as a draft (don't submit); (3) opening the item's **Package** tab → **View public key**, and copying the key body as one line, without the `-----BEGIN/END PUBLIC KEY-----` lines. Also tell me the **item ID** (the 32-letter ID on that page).
     > - **`OAUTH_CLIENT_ID`**: in Google Cloud Console (https://console.cloud.google.com): (1) create a project, e.g. "eazy-notes"; (2) **APIs & Services → Library**: enable **Google Drive API** and **Google Docs API**; (3) **OAuth consent screen**: type External, app name eazy-notes, your support email, add the scope `.../auth/drive.file`, add yourself as a test user, leave it in Testing for now (Testing allows only 100 listed test users and signs them out every 7 days, which is fine for development); (4) **Credentials → Create credentials → OAuth client ID**, type **Chrome Extension**, paste the item ID from above; (5) copy the client ID (it ends in `.apps.googleusercontent.com`).
     > - **`SUPPORT_URL`**: your GitHub issues page, e.g. `https://github.com/<you>/eazy-notes/issues`.
     > - **`PRIVACY_POLICY_URL`**: leave empty for now. It's set in T-9.3 once GitHub Pages is live.
     >
     > Reply "done" when saved. I'll only check that the build picks them up; I won't print them.
  3. After "done": run `npm run build` and check that `dist/dev/manifest.json` contains `key` and `oauth2.client_id`, and that the unpacked extension's ID equals the item ID. Don't echo the values.
- Done when: the dev build has a stable extension ID that matches the store draft, and `oauth2.client_id` is filled in. No secret is printed or committed.
- Commit point: none (no repo changes).

### T-2.2 — Spike: page access, clipboard and latency
- PRD: M-06, M-07, M-08, M-18, M-22 (speed)
- Architecture refs: §18 R-1, R-2, R-3, R-8, R-9, R-10, R-18, R-20, R-21; §6.1; §6.3 "Copy fallback"; §8.3
- Role: platform/frontend
- Depends on: T-1.2
- Parallel-safe with: T-2.1, T-2.3, all of M3–M6
- Files owned: branch `spike/page` only (throwaway)
- Steps:
  1. R-1: in Google Docs/Sheets/Slides and one canvas app, inject `execCommand('copy')` from a hotkey and read the clipboard from an offscreen document.
  2. R-2/R-3: `action.openPopup()` from a command handler, including each failure mode listed in R-2. Request optional `clipboardRead` from a popup click and check whether the popup survives the prompt.
  3. R-8: `allFrames:true` under `activeTab` on Google Docs (the `about:blank` text-event iframe) and on a page with a cross-site iframe.
  4. R-9: time a cold and a warm SW save (hotkey to toast) with a ~150 KB SW bundle, on both the normal path and the fallback path.
  5. R-10: check whether the SW receives `online`.
  6. R-18: inject the toast on a Chrome PDF viewer page.
  7. R-20: `execCommand('paste')` in the offscreen document. R-21: from the offscreen document, write `""` and arbitrary text through a `copy` event handler, and check the sentinel is always removed, including when the clipboard held an image.
  8. Report each result as works or fallback-needed, with evidence, to the lead.
- Done when: the lead has recorded R-1, R-2, R-3, R-8, R-9, R-10, R-18, R-20 and R-21 in `PROGRESS.md`, each with the fallback picked from §18 if one is needed. R-20 and R-21 have no fallback: if either fails, the lead stops and escalates to the user before T-6.1.
- Commit point: none on `main`. The lead's `PROGRESS.md` update goes in their next status commit.

### T-2.3 — Spike: Google APIs from the service worker
- PRD: M-19, M-36, M-38, M-40
- Architecture refs: §18 R-4, R-5, R-6, R-7, R-22, R-23, R-24, R-25; §7.4; §6.4; §8.4
- Role: backend/integration
- Depends on: T-2.1
- Parallel-safe with: T-2.2, all of M3–M6
- Files owned: branch `spike/google` only (throwaway)
- Steps:
  1. R-4: `fetch` Drive and Docs from the SW with a `getAuthToken` token and no host permissions.
  2. R-5: upload a PNG, share it as `anyone/reader`, `insertInlineImage` it, then delete the file. Find the exact URI form that works, and check which source URL the Doc keeps for the image after the delete.
  3. R-6: create a named range around appended text, edit text before, inside and after it in the Doc UI, then read the range back.
  4. R-7: create a folder with `appProperties`, remove and reinstall the extension, and find the folder again with `drive.file`.
  5. R-22: check the `batchUpdate` reply includes the new revision ID. R-23: find the insert size limit for very large text. R-24: check whether a trashed Doc is still writable. R-25: POST the token revoke to `oauth2.googleapis.com` from the SW (CORS).
  6. Report the results to the lead.
- Done when: R-4…R-7 and R-22…R-25 are recorded in `PROGRESS.md`. If R-5 fails, the lead stops and escalates to the user before T-7.7 (Architecture §18 R-5: M-40 has no fallback).
- Commit point: none on `main`.

---

## Milestone 3 — Contracts and local text save
Goal: all shared contracts exist, and a user can save selected text with the hotkey or right-click. The note and its queue op are committed in one transaction, and a toast (or badge) confirms it. Works offline with no Google.

### T-3.1 — Shared contracts and message router
- PRD: M-10, M-23 (error shape), M-31 (shortcut text)
- Architecture refs: §4.1, §4.4, §5.3, §5.4, §7.2, §7.3, §9.3, §10.1
- Role: backend (SW)
- Depends on: T-1.2
- Parallel-safe with: M2 tasks
- Files owned: `src/shared/types.ts`, `errors.ts`, `messages.ts`, `storage.ts`, `constants.ts`, `copy.ts`, `ulid.ts`, `hash.ts`, `time.ts`; `src/sw/messages.ts`; stubs: `src/sw/notebooks.ts`, `src/sw/sync/runner.ts`, `src/sw/google/auth.ts`, `src/sw/offscreenHost.ts`, `src/sw/alerts.ts` (moves `getDebugInfo` here); tests under `test/unit/shared/` and `test/unit/sw/messages.test.ts`
- Steps:
  1. Types for `Notebook`, `Note`, `QueueOp`, `SyncReason`, `ErrorCode` and `AppError` exactly as in §5 and §10.1. In `messages.ts`, `AppErrorShape.code` becomes `ErrorCode` (T-1.2 left it a plain string).
  2. The full `Message` union (§7.2) plus `request()`, and hand-written type guards for every payload.
  3. `storage.ts`: one typed accessor per key in §5.3/§5.4. `constants.ts`: every limit and timeout named in §3, §5 and §10.3.
  4. `copy.ts`: every user-facing string in the PRD and Architecture, plus a function per error code. Pluralisation that never gives "notes notes". Shortcut text from the user's actual keys, with ⌘ on Mac.
  5. `sw/messages.ts`: sender check (§7.2), payload guards, then dispatch to service functions. An unknown or invalid message gets a `Reply` error instead of no answer. Create the service files listed above as stubs with final signatures.
  6. Tests: sender check (rejects page scripts and foreign IDs), each guard, `copy` rules, ULID ordering.
- Done when: required commands pass. Every message type routes to a named stub. Sender-check tests cover accept and reject cases (§15.5).
- Commit point: one commit.

### T-3.2 — IndexedDB schema and data helpers
- PRD: M-10, M-15, M-41 (atomic local write)
- Architecture refs: §5.1, §5.2, §5.5, §5.6, §6.1 step 8, §16 "SW is the only writer"
- Role: data
- Depends on: T-3.1
- Parallel-safe with: T-3.3, M2 tasks
- Files owned: `package.json` (adds `idb`), `eslint.config.js` (blocks `shared/db.write.ts` imports from `src/shared/**`), `src/shared/db.ts`, `src/shared/db.write.ts`, `test/unit/shared/db.test.ts`, `test/integration/db.test.ts`
- Steps:
  1. Schema v1 (all six stores and indexes from §5.2) with an ordered `migrations` list and `onversionchange → close`.
  2. Read helpers: notes by notebook and by created time (non-deleted), notebooks, counts by sync status, a thumbnail, an image, the queue head.
  3. Write helpers for every transaction named in §6 and §8.4. Each helper is one transaction: save note + op (+ image + thumb), notebook create/rename/delete (with notes moved to Inbox), set active, move, soft delete + undo with the original `seq`, sweep, queue op state updates, `pendingDriveFiles` add/remove.
  4. Integration tests with fake-indexeddb: atomicity (a failed op write rolls back the note), the `byNameKey` unique index, two concurrent saves both commit, undo restores `seq`.
- Done when: required commands pass. Every write path in §6 has a helper and a test. The ESLint rule blocks importing `db.write.ts` outside `sw/`.
- Commit point: one commit.

### T-3.3 — Pure helpers: names, sanitize, crop, restricted URLs
- PRD: M-05, M-12, M-39 (sanitising), Key rules (notebook names, pages the add-on can't reach)
- Architecture refs: §4.2 Pure core, §6.1 step 2, §15.1
- Role: backend (pure)
- Depends on: T-3.1
- Parallel-safe with: T-3.2, M2 tasks
- Files owned: `src/shared/names.ts`, `sanitize.ts`, `crop.ts`, `src/sw/restricted.ts`, and their tests under `test/unit/`
- Steps:
  1. `names`: trim rules, 1/60/61 code units, case-insensitive `nameKey`, Unicode.
  2. `sanitize`: strip control characters, keep surrogate pairs, normalise newlines.
  3. `crop`: `scale = bitmap.width / innerWidth`, clamping, and the 5×5 cancel rule.
  4. `restricted`: the URL list from §6.1 step 2.
  5. Table tests covering every boundary.
- Done when: required commands pass, the pure modules import no `chrome`, `fetch`, `indexedDB` or clock, and boundary tables cover §15.1's cases.
- Commit point: one commit.

### T-3.4 — Manifest permissions, listeners and install
- PRD: M-01, M-02, M-11, M-15, M-18 (shortcut registration), M-17
- Architecture refs: §1, §4.2 Entry, §6.3 "Scheduled work", §9.4, §13 "Minimal permissions"
- Role: backend (SW)
- Depends on: T-3.1, T-3.2
- Parallel-safe with: T-3.3, M2 tasks
- Files owned: `src/manifest.base.json`, `src/sw/index.ts`, `src/sw/install.ts`, `src/sw/commands.ts`, `src/shared/copy.ts` (adds `inboxName`), `scripts/build.ts` (drops `oauth2` when `OAUTH_CLIENT_ID` is empty, §12.1); stubs: `src/sw/save.ts`, `src/sw/screenshot.ts`, `src/sw/fallback.ts`; `test/unit/manifest.test.ts` (snapshot), `test/unit/sw/install.test.ts`, `test/unit/sw/commands.test.ts`, `test/unit/scripts/build.test.ts`
- Steps:
  1. Manifest: exactly the §9.4 permissions, optional `clipboardRead`, no host permissions, and the 4 commands: `save-selection` (Ctrl/⌘+Shift+X), `screenshot` (Ctrl/⌘+Shift+S), `switch-notebook` (Ctrl/⌘+Shift+Y), `_execute_action` (no default key; the user can set one).
  2. `sw/index.ts` registers **every** listener the app needs, synchronously at the top level: commands, context menu click, runtime messages, `onConnect` (`grant` port), `permissions.onAdded`, `downloads.onChanged` (export finished), alarms, `onStartup`, `onInstalled`, `identity.onSignInChanged`, notification click. Each one calls a service function (a stub where not built yet); runtime messages go to the `sw/messages.ts` handler, and the inline sender check T-1.2 left here is deleted. No other task edits this file.
  3. `install.ts`: open/migrate the DB, create Inbox and make it active if missing. On every `onInstalled` reason, call `contextMenus.removeAll()` and then create the "Save to eazy-notes" menu (`contexts:['selection']`).
  4. `commands.ts`: route each command and menu click to its service stub.
  5. Manifest snapshot test (§15.5) and install tests (Inbox created once, active notebook set).
- Done when: required commands pass. Loading the dev build shows the menu item only on a selection, reloading the extension raises no duplicate-menu error, and the snapshot test fails if a permission changes.
- Commit point: one commit.

### T-3.5 — Page scripts: probe, capture, toast
- PRD: M-03, M-04, M-05, M-22, Key rules ("Doesn't break pages", accessibility of the toast)
- Architecture refs: §4.2 Page scripts, §6.1 steps 3–5 and 9, §13 Page safety
- Role: frontend (page)
- Depends on: T-3.1
- Parallel-safe with: T-3.2, T-3.3, T-3.4
- Files owned: `package.json` (adds Turndown + GFM plugin), `src/page/probe.ts`, `src/page/capture.ts`, `src/page/ui.ts` (toast only), `test/unit/page/*.test.ts`, `test/e2e/fixtures/pages/*.html` (normal, text box, password, iframe, strict-CSP)
- Steps:
  1. `probe`: facts only per frame (focus, selection length, active tag, password, canvas-like, PDF content type, shadow roots; §6.1 step 3). It never returns text.
  2. `capture`: selection → HTML → Turndown + GFM → `markdown`. `plain` from `toString()` or the input's `value.slice`.
  3. `ui.toast(text, secondLine?)`: closed Shadow DOM, `adoptedStyleSheets`, `role=status`, black, bottom-right. The host is created empty and the text filled on the next frame (so screen readers announce it). Never takes focus. One host per page: a new toast replaces the current text, never stacks. ~2 s, then fades (no animation under `prefers-reduced-motion`), then fully removed with no listeners left behind.
  4. `probe` and `toast` are self-contained, so `executeScript({func})` can inject them. `capture` needs Turndown, so it ships as the file `page/capture.js` and sets `globalThis.eazyNotesCapture` (§6.1 step 5). `probe`'s `isCanvasLike` follows §6.1 step 3.
  5. Unit tests (jsdom) for capture output and probe facts. Add the fixture pages.
- Done when: required commands pass, `page/capture.js` is within its 60 KB budget, and nothing imports `sw/`, `popup/` or `shared/db*`.
- Commit point: one commit.

### T-3.6 — Save-text slice
- PRD: M-01, M-02, M-03, M-04, M-05, M-10, M-22, M-23, M-41 (local half)
- Architecture refs: §6.1, §10.2 (Validation, Capture, Internal), §10.4
- Role: full-stack (SW + page)
- Depends on: T-3.2, T-3.3, T-3.4, T-3.5
- Parallel-safe with: M2 tasks
- Files owned: `src/sw/save.ts`, `src/sw/badge.ts`, `test/unit/sw/save.test.ts`, `test/e2e/save.spec.ts`
- Steps:
  1. Pure `decide()` (§6.1 step 4, rules in that order) with a table test, including Docs (focused child frame despite the top frame's `IFRAME` tag), a cross-site frame and a PDF page. The fallback branches return a `setup-needed`/fallback outcome that T-6.2 handles.
  2. Pipeline: restricted check → probe → decide → capture (inject `page/capture.js` by file, then call `eazyNotesCapture()` by func; §6.1 step 5) → sanitize → resolve the active notebook (missing → Inbox) → one transaction (note `pending` + append op) → toast with any `pendingAlerts` second line, then clear it → broadcast `{changed}` → `kick()` the runner stub without awaiting it.
  3. Right-click uses the same pipeline, falling back to `info.selectionText` when capture can't run.
  4. `badge.ts`: ✓ / ! for 2 s where no toast is possible.
  5. E2E: normal page, text box, whitespace-only shows "Nothing selected", password field ignored, same-origin iframe, strict-CSP toast, `chrome://` gets the badge and leaves the clipboard untouched.
- Done when: required commands pass, including e2e. Success is reported only after commit (§10.4), and the toast says "Added to Inbox notes".
- Commit point: one commit.

---

## Milestone 4 — Popup and notebooks (local)
Goal: the user can manage everything locally: see, search and filter notes, switch notebooks from any page, create/rename/delete notebooks, move and delete notes with undo, and open Settings.

### T-4.1 — Popup shell and note list
- PRD: M-24, M-25, M-27, M-28, M-29 (local counts), M-31, M-32
- Architecture refs: §4.4 view names, §6.3 "Popup open / list", "Live updates", §13 Popup speed, Accessibility
- Role: frontend
- Depends on: T-3.1, T-3.2, T-3.4, T-4.2's `DB_CHANNEL` move (its first edit; T-4.1 may start once `DB_CHANNEL` exists in `shared/constants.ts`)
- Parallel-safe with: T-4.2 (after that move), T-3.6
- Files owned: `src/popup/popup.html` (+ CSS tokens), `src/popup/main.ts`, `src/shared/copy.ts` (adds the version text), `src/popup/views/list.ts`; stubs: `views/settings.ts`, `views/grant.ts`, `views/confirm.ts`; `src/popup/components/header.ts`, `noteRow.ts`, `statusSlot.ts`; `test/unit/popup/list.test.ts`, `test/e2e/popup-list.spec.ts`
- Steps:
  1. `main.ts`: move the "eazy-notes v<version>" text T-1.2 left here into `shared/copy.ts`. Read and clear `popupIntent`, route to list/switcher/settings/grant/confirm (stub views), subscribe to `BroadcastChannel(DB_CHANNEL)` (imported from `shared/constants.ts`, added by T-4.2), send `sweep` and clear the badge on open.
  2. List: read rows straight from IndexedDB, newest first, render 100 at a time with more on scroll. Filters active/all/failed, labelled "Showing: <active notebook> ▾ / All notebooks / Didn't sync" (`listFilter` is the only popup write). In-memory search over text/title/URL, case-insensitive, debounced 100 ms.
  3. `noteRow`: snippet, source title link (only http/https/file), relative time, ⏳/✓/⚠ icon, each icon with a text label ("Synced", "Waiting to sync", "Sync failed: <reason>. Retry"). `header`: active notebook and waiting/failed counts; the failed count is a link that selects the Didn't sync filter. A ⚙ button opens Settings.
  4. Empty states with the user's actual shortcut. Light/dark via `prefers-color-scheme`, `:focus-visible`.
  5. E2E with a seeded DB: ordering, search, filters, empty states, live update after a save.
- Done when: required commands pass, including e2e. The popup does no writes except `listFilter`.
- Commit point: one commit.

### T-4.2 — Notebook and note services
- PRD: M-15, M-16, M-17, M-19 (local), M-20 (local), M-21, M-26; Key rules (names, active notebook, deleting a notebook/note, moving an unsynced note)
- Architecture refs: §6.2, §7.3 Notebooks/Notes, §9.3, §15.2 (Move, Notebook delete)
- Role: backend (SW)
- Depends on: T-3.2, T-3.3, T-3.4, T-3.6
- Parallel-safe with: T-4.1 (once the `DB_CHANNEL` move in step 3 is done), T-3.5
- Files owned: `src/sw/notebooks.ts`, `src/shared/constants.ts` (moves `DB_CHANNEL = 'db'` here from `sw/save.ts`), `src/sw/save.ts` (imports it), `test/integration/notebooks.test.ts`
- Steps:
  1. `setActive` (updates `lastUsedAt`), `createNotebook` (rules + unique index → `name-taken`), `renameNotebook` (Inbox guard, queues a `rename` op), `deleteNotebook` (notes → Inbox, Doc links (`docId`, `rangeName`, `contentHash`) cleared, renames dropped, Inbox made active if needed).
  2. `moveNote` (with `newNotebookName` in one message; unsynced → notebook change only; synced → add a `move` op; `same-notebook` error), `deleteNote`/`undoDelete` (5 s, `deletedOp` restored with its `seq`), `sweep`.
  3. Do this first, before steps 1-2: move `DB_CHANNEL = 'db'` from `sw/save.ts` to `shared/constants.ts` (T-4.1 waits for it). Then broadcast `{changed}` with it after each write and `kick()` the runner where an op was added.
  4. Integration tests for every Key rule listed above.
- Done when: required commands pass, and each Key rule in the PRD list above has a test.
- Commit point: one commit.

### T-4.3 — Notebook picker and quick switcher
- PRD: M-16, M-18
- Architecture refs: §6.3 "Quick switcher", §13 Accessibility (ARIA combobox), §16 "Quick switcher = popup view"
- Role: frontend
- Depends on: T-4.1, T-4.2, T-3.5, T-3.6 (toast and badge), T-2.2 (R-2 result)
- Parallel-safe with: T-4.5 (except `popup.html`: T-4.5's edit first)
- Files owned: `src/popup/components/notebookPicker.ts` (`notebookPicker({current?, mode, onPick, onCreate})`), `src/popup/components/header.ts` (dropdown, takes an `onNotebook` handler), `src/popup/views/list.ts` (passes `onNotebook` to the header), `test/unit/popup/list.test.ts`, `src/popup/popup.html` (a visually hidden `<h1>` so the axe scan passes with no rules disabled; after T-4.5's CSS is committed), `src/popup/main.ts` (switcher view and `{show:'switcher'}`), `src/sw/commands.ts` (switcher handler), `src/sw/messages.ts` (`setActive` handler, and `createNotebook` when `makeActive`, toast via `toastNowSaving`), `test/unit/sw/messages.test.ts`, `src/page/switcher.ts` (in-page R-2 fallback switcher), `test/unit/popup/notebookPicker.test.ts`, `test/unit/sw/commands.test.ts` (adds the `switch-notebook` route case), `test/unit/page/switcher.test.ts`, `test/e2e/switcher.spec.ts`, `package.json` and `package-lock.json` (adds `@axe-core/playwright`, first use of axe; T-9.1 reuses it)
- Steps:
  1. A picker usable in switcher, dropdown and move modes: search box focused on open, typing filters, most recently used first, active notebook highlighted, ↑/↓ move, Enter picks, Esc exits, `Create "<typed text>"` when nothing matches, with inline name errors. After a pick, create or Esc, a hotkey-opened switcher closes the popup; the header dropdown returns to the list. `main.ts` keeps the current view's `ViewHandle` and calls its `dispose()` on every view swap (`renderSettings` returns one, T-4.5).
  2. Switcher hotkey: set `popupIntent {view:'switcher'}` and call `action.openPopup()`, or post `{show:'switcher'}` if the popup is already open. If `openPopup()` rejects, apply the R-2 fallback (Architecture §6.3 "Quick switcher", §18 R-2): the in-page switcher (`src/page/switcher.ts`) drawn top right on scriptable pages; elsewhere the "!" badge and the toast "Click the eazy-notes icon to switch notebooks".
  3. On pick, send `setActive` and toast "Now saving to X" in the tab that had focus. For a pick or create from the popup, the SW toasts it (`toastNowSaving` in `sw/commands.ts`, called from the `setActive` and `createNotebook`-with-`makeActive` handlers in `sw/messages.ts`), or flashes "!" where no toast is possible.
  4. E2E: journey 1 (Ctrl+Shift+Y → type "rea" → Enter), create-from-switcher, keyboard only, page selection kept, plus an axe scan of the picker (installs `@axe-core/playwright`).
- Done when: required commands pass, including e2e, and the axe scan of the picker has no violations.
- Commit point: one commit.
- Follow-up (R-2 keep-alive, Architecture §6.3 "Quick switcher", §18 R-2): while `sw/commands.ts` waits on the in-page switcher it calls `chrome.runtime.getPlatformInfo` every ~20 s, and the in-page switcher closes itself silently after ~4 min with no pick (both as named constants). Files owned for this fix: `src/sw/commands.ts`, `src/page/switcher.ts`, `src/shared/constants.ts`, `test/unit/sw/commands.test.ts`, `test/unit/page/switcher.test.ts`, `test/e2e/switcher.spec.ts` (the case where the SW is stopped while the switcher waits covers the keep-alive; the forced-stop case stays `test.fail()` and documents the known limit). Done when: required commands pass, including e2e.

### T-4.4 — Move and delete in the note list
- PRD: M-19 (local), M-26
- Architecture refs: §6.2, §7.3 Notes
- Role: frontend
- Depends on: T-4.3
- Parallel-safe with: T-4.5
- Files owned: `src/popup/components/noteRow.ts`, `src/popup/components/statusSlot.ts`, `src/popup/views/list.ts` (passes Move/Delete handlers to `noteRow`, opens the picker in move mode, mounts the status slot), `src/popup/main.ts` (status-slot mount removed; `renderList` mounts it), `test/e2e/skeleton.spec.ts` (finds the version by `#version`), `test/unit/popup/list.test.ts`, `src/shared/copy.ts` and `src/popup/popup.html` (drops `role="status"` from the version footer; other additions only, if a string or style is missing), `test/e2e/note-actions.spec.ts`
- Steps:
  1. "Move to…" on a row opens the picker in move mode (same keys as the switcher; Esc cancels) with the current notebook shown `aria-disabled` and labelled "current". Show "Moved to X notes".
  2. Delete with a 5 s Undo in the status slot (`role=status`, the popup's only live region since the version footer drops that role; Undo reachable by Tab). Unsynced notes show "Deleted."; synced notes show "Deleted here. Still in Google Docs." If the note's op was running, the text switches to the synced one once the note turns synced.
  3. Disable controls while waiting for a reply and show reply errors inline.
  4. E2E: journey 5 (local part), delete + undo, undo after 5 s rejected.
- Done when: required commands pass, including e2e.
- Commit point: one commit.

### T-4.5 — Settings and confirm views
- PRD: M-20, M-21, M-33 (notebooks, shortcuts, About), M-51 (Settings link)
- Architecture refs: §4.4, §9.3 UI checks, §14 Debug info
- Role: frontend
- Depends on: T-4.1, T-4.2
- Parallel-safe with: T-4.3 (except `popup.html`: T-4.5's edit first), T-4.4
- Files owned: `src/popup/views/settings.ts`, `src/popup/views/confirm.ts`, `src/shared/copy.ts` (adds the delete-notebook confirm text from PRD M-21 and a "Copied" status for Copy debug info), `src/popup/popup.html` (CSS for the settings and confirm classes); stubs: `src/popup/components/googleSection.ts`, `fallbackSwitch.ts`, `exportSection.ts` (reused by Welcome, §4.1); `test/unit/popup/settings.test.ts`, `test/e2e/settings.spec.ts`
- Steps:
  1. Settings layout, opened from the ⚙ button in the list header with Back to return, with sections Google / Notebooks / Shortcuts / Copy fallback / Export / About. Google, fallback and export render from the three component stubs so later tasks fill them without touching `settings.ts`. `renderSettings` returns a `ViewHandle` with `dispose()`, which `main.ts` (T-4.3) calls on a view swap.
  2. Notebooks: rename inline (inline name errors), delete through the confirm view (Delete / Cancel buttons). Inbox has no rename/delete.
  3. Shortcuts: all 4 from `commands.getAll()`, re-read every time the popup opens, each with **Change** → `chrome://extensions/shortcuts`, and "not set" text when one is taken by another add-on.
  4. About: one-way sync line, uninstall warning, support link and privacy link (from the `__SUPPORT_URL__` / `__PRIVACY_POLICY_URL__` build defines, §12.1), version, **Copy debug info** (calls `getDebugInfo` and copies the `DebugInfo` object as pretty-printed JSON, §7.3).
  5. Unit test (`settings.test.ts`): shortcut row text, notebook order, confirm view. E2E: rename, rename duplicate error, delete via confirm, shortcuts listed.
- Done when: required commands pass, including e2e.
- Commit point: one commit.

---

## Milestone 5 — Screenshots
Goal: Ctrl+Shift+S → drag → an exact crop is saved as an image note with a thumbnail, and clicking it opens it full size.

### T-5.1 — Screenshot capture slice
- PRD: M-11, M-12, M-13
- Architecture refs: §6.3 "Screenshot", §13 Screenshot accuracy, §5.2 `images`/`thumbs`
- Role: full-stack (SW + page)
- Depends on: T-3.6
- Parallel-safe with: T-5.2, M4 tasks, M6 tasks
- Files owned: `src/page/ui.ts` (adds `overlay`), `src/sw/screenshot.ts`, `src/sw/save.ts` (exports `activeNotebook`, `announceSaved` and `reportFailure`, no logic change; `showToast` stays private, so `screenshot.ts` reuses them), `test/unit/sw/screenshot.test.ts`, `test/e2e/screenshot.spec.ts`
- Steps:
  1. Overlay: first remove any eazy-notes toast (so it isn't captured), then a full-viewport fixed layer that dims the page with a crosshair cursor, blocks wheel, keys (except Esc) and pointer events, and lets the user drag a rectangle. Esc and < 5×5 cancel silently (no toast). Return `{rect, innerWidth}`, remove itself and wait 2 animation frames.
  2. SW: `captureVisibleTab` → crop with `OffscreenCanvas` using `crop.ts` → PNG plus a ~240 px thumbnail → one transaction (note + image + thumb + op) → toast.
  3. Chrome capture-rate error → "Too fast, try again". Restricted page → badge.
  4. E2E: pixel-exact crop at 100% and 150% zoom, no dimming in the image, Esc and tiny drag cancel, page unchanged afterwards.
- Done when: required commands pass, including e2e.
- Commit point: one commit.

### T-5.2 — Thumbnails and image viewer
- PRD: M-14
- Architecture refs: §5.2 `thumbs`/`images`, §6.3 list thumbnails, §4.1 `viewer/`
- Role: frontend
- Depends on: T-4.4
- Parallel-safe with: T-5.1, M6 tasks
- Files owned: `src/popup/components/noteRow.ts` (thumbnail), `src/viewer/viewer.html`, `src/viewer/viewer.ts`, `src/shared/copy.ts` (viewer strings, additions only), `src/popup/popup.html` (one CSS rule, `.thumb-link`), `test/unit/viewer/viewer.test.ts`, `test/unit/popup/noteRow.test.ts`, `test/e2e/viewer.spec.ts`
- Steps:
  1. Load the row thumbnail lazily from `thumbs` via object URL, and revoke it on unmount.
  2. Clicking a thumbnail opens `viewer.html?note=<id>` in a new tab. The viewer reads the image Blob itself.
  3. E2E with a seeded image note.
- Done when: required commands pass, including e2e. The list never reads the `images` store.
- Commit point: one commit.

---

## Milestone 6 — Copy fallback
Goal: one-key saves in Google Docs and canvas apps, Ctrl+C (⌘C on Mac) plus the key in PDFs and cross-site frames, a single clipboard permission prompt, and repeat saves refused.

### T-6.1 — Offscreen document and clipboard
- PRD: M-06 (clipboard I/O), clipboard restore Key rule
- Architecture refs: §4.2 Offscreen, §7.3 SW → offscreen, §16 "Offscreen document"
- Role: platform
- Depends on: T-3.4, T-2.2 (R-20, R-21 results)
- Parallel-safe with: M4, M5 tasks
- Files owned: `src/offscreen/offscreen.html`, `src/offscreen/main.ts`, `src/offscreen/clipboard.ts`, `src/sw/offscreenHost.ts`, `src/shared/messages.ts` (type-only: `OffscreenRequest`/`OffscreenReply`), `test/unit/offscreen/*.test.ts`
- Steps:
  1. `ensureOffscreen() (single document, created with reasons `[CLIPBOARD, BLOBS]`, guarded by a module-level promise plus `runtime.getContexts`). Request/response over runtime messages with `target:'offscreen'`. The offscreen side accepts messages only from the SW.
  2. `clipboardRead` via a hidden textarea; `clipboardWrite` via a `copy` event handler fired by `execCommand('copy')`, so any string, including `""`, can be written (Architecture §6.3 "Copy fallback"; R-20, R-21 results). Previous text is held for one request only.
  3. Close after 60 s idle.
  4. Unit tests for the router, sender check and idle close.
- Done when: required commands pass, and the clipboard is touched only on a SW request.
- Commit point: one commit.

### T-6.2 — Fallback save modes A and B
- PRD: M-02 (frames/PDF via right-click), M-06, M-07, M-09, M-22 (first words in toast)
- Architecture refs: §6.1 step 4, §6.3 "Copy fallback", §5.4 `lastFallbackHash`, §10.2 Capture
- Role: backend (SW)
- Depends on: T-6.1, T-3.6, T-5.1 (`sw/save.ts`), T-2.2 (R-1, R-8, R-21 results)
- Parallel-safe with: M4 tasks, M5 tasks except T-5.1
- Files owned: `src/sw/fallback.ts`, `src/sw/save.ts` (calls fallback), `src/page/capture.ts` (adds `copy()`), `test/unit/sw/fallback.test.ts`, `test/unit/sw/save.test.ts` (drops the obsolete M3 fallback test), `test/unit/page/capture.test.ts` (`copy()`), `test/integration/fallback.test.ts`
- Steps:
  1. Mode A (Architecture §6.3 "Copy fallback"): save the clipboard (`""` if it held an image or nothing) → write a random sentinel → `capture.copy()` in the page (reached like `capture`, §6.1 step 5) → read → always restore the previous text, also when the read gave the sentinel. Sentinel still there → the page didn't copy → "Press <copy key> first, or right-click → Save to eazy-notes".
  2. Mode B: read what the user copied with <copy key>. Empty → the same "Press <copy key> first…" toast.
  3. Mode B only: refuse a repeat using a SHA-256 match on `lastFallbackHash` → "Press <copy key> first, or right-click → Save to eazy-notes". <copy key> is the platform key (Ctrl+C, or ⌘C on Mac). In both modes, trimmed text that is empty → "Nothing selected".
  4. If `clipboardRead` isn't granted → store `pendingSave` + `popupIntent {view:'grant'}`, toast "One-time setup needed", `openPopup()` (finished by T-6.3). If `openPopup()` rejects → toast "Click the eazy-notes icon to finish setup" (the grant intent stays valid 60 s).
  5. Start the offscreen document in parallel with the probe when a fallback is likely. Toast shows the first words. Apply the per-site fallback from R-1 if needed.
- Done when: required commands pass. Clipboard-handling tests (§15.5) cover restore (including `""` after an image), the sentinel (page didn't copy, sentinel never left on the clipboard), repeat refusal, the platform copy key in the toast, and no read without a hotkey.
- Commit point: one commit.

### T-6.3 — Clipboard permission hand-off
- PRD: M-08, M-33 (copy-fallback switch)
- Architecture refs: §8.3, §15.2 "Grant flow"
- Role: full-stack
- Depends on: T-6.2, T-4.5, T-2.2 (R-3 result)
- Parallel-safe with: M5 tasks
- Files owned: `src/popup/views/grant.ts`, `src/popup/components/fallbackSwitch.ts`, `src/sw/fallback.ts` (port + `onAdded`), `src/sw/save.ts` (exports `storeAndAnnounce` and `failSave`, which `fallback.ts` calls to finish a pending save), `src/sw/index.ts` (`permissions.onRemoved` listener), `src/popup/main.ts` (`renderGrant(root)`), `test/unit/sw/fallback.test.ts` (storage stub), `test/unit/popup/grant.test.ts`, `test/integration/grant.test.ts`, `test/e2e/grant.spec.ts`
- Steps:
  1. Grant view: short explanation, **Allow** (posts `requesting` on the `grant` port, then `permissions.request` in the same click), **Not now**. Allow or Not now closes the popup; the Not now and expiry toasts go to `pendingSave.tabId`.
  2. SW: on `onAdded`, if `pendingSave` is < 60 s old and its tab is still active, finish the save. Handle port closed before/after `requesting` and expiry as in §8.3.
  3. Settings switch requests/removes the permission; the SW mirrors `fallbackEnabled` from `onAdded`/`onRemoved` (§8.3). With the switch off, a fallback hotkey shows the "Can't read the selection here" toast, no prompt.
  4. Tests for each §8.3 branch, plus e2e of the switch.
- Done when: required commands pass, including e2e. The prompt appears only on first need or from the switch.
- Commit point: one commit.

---

## Milestone 7 — Google Docs sync
Goal: everything in PRD "Done means" about Docs works against the Google fake: connect, ordered appends of text and images, offline catch-up, move/rename, ⚠ + Retry, pause/reconnect, Drive full, alerts, debug info. Don't start until T-2.3 results are recorded.

### T-7.1 — Google fake and HTTP client
- PRD: M-41, M-44 (error parsing), NFR rate limits (Key rules: Speed is separate)
- Architecture refs: §7.4, §10.1 typed errors, §13 Sync throughput, §15.2 Google fake, §16 "Google fake"
- Role: backend + tests
- Depends on: T-3.1, T-2.3
- Parallel-safe with: T-7.2, T-7.3
- Files owned: `test/fakes/googleFake.ts`, `src/sw/google/client.ts`, `src/sw/google/rateLimit.ts`, `test/unit/sw/google/client.test.ts`, `test/unit/sw/google/rateLimit.test.ts`
- Steps:
  1. Fake: in-memory files (with `appProperties`, trashed, parents), permissions, Docs bodies as paragraphs, named ranges, revision IDs. Fault injection for lost replies, revision conflicts, 429 with `Retry-After`, quota exceeded, trashed and unauthorized files, offline, timeouts.
  2. Client: `getAuthToken({interactive:false})` per call, 25 s `AbortSignal.timeout`, 401 → remove the cached token and retry once, parse errors into `GoogleError`/`NetworkError`.
  3. Token buckets of ~1 write/s and ~5 reads/s, with `Retry-After` honoured.
  4. Tests for each behaviour.
- Done when: required commands pass, and the fake can serve every endpoint in §7.4.
- Commit point: two commits: (1) Google fake, (2) client + rate limit.

### T-7.2 — Error classifier
- PRD: M-41, M-43, M-44, M-46; Key rules (Giving up on a note, Drive full)
- Architecture refs: §10.2, §10.3, §15.1 `classify`
- Role: backend (pure)
- Depends on: T-3.1
- Parallel-safe with: T-7.1, T-7.3
- Files owned: `src/sw/sync/classify.ts`, `test/unit/sw/sync/classify.test.ts`
- Steps:
  1. Pure function, called only on errors: error + op counters + now + `step` (`docInsert` | `imageShare` | `other`) + `rebuilds` → transient / per-note permanent / global pause / recreate / revision conflict (no success case; §10.3).
  2. Attempt (8), 24 h and kill (5) limits. Offline doesn't count, timeouts do.
  3. Backoff schedule and 429 handling.
  4. Docs `batchUpdate` replies per §10.2, keyed on `apiStatus` (Docs errors have no `reason`): `FAILED_PRECONDITION` on an insert → per-note permanent "request too large" (`google-doc-too-big`); "does not match the latest revision" → revision conflict.
  5. Table test with one row per line of §10.2/§10.3.
- Done when: required commands pass, and every row of §10.2/§10.3 has a test row.
- Commit point: one commit.

### T-7.3 — Doc request builders
- PRD: M-19 (remove), M-39, M-40 (image request shape), M-47
- Architecture refs: §6.4 append detail, §15.1 `buildAppend`/`buildRemove`
- Role: backend (pure)
- Depends on: T-3.3
- Parallel-safe with: T-7.1, T-7.2
- Files owned: `src/sw/google/buildAppend.ts`, `src/sw/google/buildRemove.ts`, `test/unit/sw/google/docModel.ts` (a small fake Doc that applies the built requests), and their tests
- Steps:
  1. `buildAppend(state, content, rangeName)`: insert text or inline image as its own paragraph with a blank line after it, reset styles so the user's last paragraph style is untouched, and add a named range covering exactly the note. Return the 80% size flag.
  2. `buildRemove(range, body)`: delete the note and its separator, keeping the final newline, with `deleteNamedRange` in the same batch.
  3. Table tests from §15.1 (three appends from each start state, emoji, control characters), run against `docModel.ts`. `DocEndState.contentWidthPt` is required.
- Done when: required commands pass, and the §15.1 cases all pass.
- Commit point: one commit.

### T-7.4 — Google connect, disconnect and account checks
- PRD: M-33 (Google section), M-36, M-43, M-45
- Architecture refs: §8.1, §8.2, §8.4, §9.2
- Role: full-stack
- Depends on: T-7.1, T-7.5, T-4.5, T-2.1, T-2.3 (R-25 result)
- Parallel-safe with: T-7.6
- Files owned: `src/sw/google/auth.ts`, `src/popup/components/googleSection.ts`, `src/shared/constants.ts` (scope, revoke URL, Drive folder URL), `src/shared/errors.ts` and `src/shared/copy.ts` (new connect `ErrorCode`s and strings, additions only), `src/shared/storage.ts` (`wrongAccountEmail`), `test/unit/popup/settings.test.ts`, `test/integration/auth.test.ts`, `test/e2e/google-connect.spec.ts`
- Steps:
  1. Connect: interactive token, `drive.file` scope check, `about.get`; a different `permissionId` clears notebook `docId`s, `folderId`/`screenshotsFolderId` and `docCache` (§8.1). Find or create the eazy-notes folder (`ensureFolder()`) right away, so "Open Drive folder" works straight after connecting, then kick sync. Set `google` state and broadcast. Errors from §8.1, each with its own `ErrorCode`; a cancelled connect is not an error.
  2. Account check on startup, sign-in change and once per run. A mismatch pauses with the "different Google account" message.
  3. Disconnect: set `disconnected` first, wait for the running op (`whenIdle()` from T-7.6's runner) → clean `pendingDriveFiles` → revoke (plain fetch with timeout, failure ignored; §8.4) → clear cached tokens → disconnected. Local data untouched.
  4. Google section: Connect / Disconnect / Reconnect, email, states, and an "Open Drive folder" link.
  5. Tests with the fake. E2E connect/disconnect with the fake via request interception, stubbing `chrome.identity` (e2e loads the extension without `oauth2`, Architecture §15.3).
- Done when: required commands pass, including e2e. Tokens are never stored or logged.
- Commit point: one commit.

### T-7.5 — Drive and Docs adapters
- PRD: M-20 (Doc rename), M-37, M-38, M-46 (trashed detection)
- Architecture refs: §7.4, §6.4 `ensureFolder`/`ensureDoc`, §4.2 Adapters
- Role: backend
- Depends on: T-7.1, T-2.3
- Parallel-safe with: T-7.2, T-7.3
- Files owned: `src/sw/google/drive.ts`, `src/sw/google/docs.ts`, `src/shared/constants.ts` (Drive folder names, the `eazyNotes` appProperties key, MIME types, default content width), `test/fakes/googleFake.ts` (extensions only), `test/unit/sw/google/drive.test.ts`, `docs.test.ts`
- Steps:
  1. Drive: find/create the folder via `appProperties` and the screenshots subfolder, find/create a Doc by name in the folder, trashed check, rename, `generateIds`, multipart upload, share, delete. Escape names safely in queries.
  2. Docs: get `revisionId`, end-state paragraphs, named ranges, and `batchUpdate` with `requiredRevisionId`.
  3. Adapters only report outcomes; they make no product decisions. A missing or trashed file throws a typed 404 `GoogleError` (the classifier maps it to recreate); `deleteFile` returns `false` on a 404.
  4. Tests against the fake, including query escaping.
- Done when: required commands pass, and each function is one endpoint with typed errors.
- Commit point: one commit.

### T-7.6 — Sync runner and text append
- PRD: M-37, M-38, M-39, M-41, M-43 (pause), M-44, M-46; Key rules (Order, A save is never lost, Giving up on a note, Drive full)
- Architecture refs: §6.4, §10.3, §11, §15.2 Runner ordering
- Role: backend
- Depends on: T-7.2, T-7.3, T-7.5, T-4.2
- Parallel-safe with: T-7.4
- Files owned: `src/sw/sync/runner.ts`, `src/sw/sync/ops.ts` (text append), `test/integration/runner.test.ts`, `test/integration/appendText.test.ts`
- Steps:
  1. Single-flight `kick()` with a rerun flag. At the start of each run: clean up `pendingDriveFiles`, then account check.
  2. Head = lowest `seq` in ready/waiting/running. Missing note → drop, deleted note → park. Persist `running` before any network call; `attempts++` and `firstTriedAt` are set only when a counted failure is recorded (§10.3). Count kills on restart. Check `google.status` before each op and export `whenIdle()` (used by disconnect, §8.4). Schedule `chrome.alarms` at `nextAt`. Drive-full recheck every 30 min.
  3. Text append (§6.4): ensure folder/Doc, cached end state with revision check, lost-reply check through the named range (when `attempts>0`, `kills>0` or a `lastReason` is set), set `ctx.step` (`docInsert`/`imageShare`/`other`) for the classifier, build + `batchUpdate`, up to 3 rebuilds on a revision conflict (§10.2), update note + op + `docCache` in one transaction, 80% notice (once, when an append crosses it), notebook changed mid-write → add a move op. Recreate a trashed Doc/folder (at most once per op) and add a notice. Waits under 30 s use `setTimeout`; `sync` stays the only alarm.
  4. Write `errorLog` entries and call the `alerts.ts` stubs on transitions to ⚠/driveFull. Broadcast changes.
  5. Integration tests from §15.2: ordering, transient holds the head, permanent moves on, limits, killed op, park/drop, global pause, Drive full, lost reply without a duplicate, conflict ×3, offline journey 4 (5 notes reach the Doc in order). Also run `buildAppend`/`buildRemove` end to end against `googleFake`, passing the Doc's content width as `contentWidthPt`.
- Done when: required commands pass, and every §15.2 runner case passes.
- Commit point: two commits: (1) runner core and scheduling, (2) text append op.

### T-7.7 — Image append and public-link cleanup
- PRD: M-40; Key rules (Privacy: a screenshot is always deleted)
- Architecture refs: §6.4 image append, §5.2 `pendingDriveFiles`, §18 R-5, R-16
- Role: backend
- Depends on: T-7.6
- Parallel-safe with: T-7.9, T-7.10
- Files owned: `src/sw/sync/ops.ts` (image append), `src/sw/sync/classify.ts` (maps `AppError('google-bad-image')`, Architecture §10.3), `test/unit/sw/sync/classify.test.ts`, `test/integration/appendImage.test.ts`, `test/integration/appendText.test.ts`
- Steps:
  1. `generateIds` → add to `pendingDriveFiles` → upload a scaled copy (≤ `IMAGE_UPLOAD_MAX_WIDTH_PX`, 1250 px = 2× Doc width, ≤ 25 MP, size read from the PNG header; original untouched) → share (set `ctx.step='imageShare'` around this call) → `insertInlineImage` + named range sized from `imageWidthCss` → delete the file → remove the record.
  2. Use the image URI in §6.4 (R-5 result), never the `?alt=media` URL.
  3. Tests: normal flow, crash after upload → cleanup on the next run, org blocks sharing → per-note ⚠.
- Done when: required commands pass. No test leaves a shared file in the fake after the next run.
- Commit point: one commit.

### T-7.8 — Move and rename sync ops
- PRD: M-19, M-20; Key rules (Moving a note the user edited, Deleting a notebook)
- Architecture refs: §6.2, §6.4, §15.2 Move
- Role: backend
- Depends on: T-7.7
- Parallel-safe with: T-7.9, T-7.10
- Files owned: `src/sw/sync/ops.ts` (move, rename), `test/integration/moveRename.test.ts`, `test/integration/appendText.test.ts`
- Steps:
  1. Move: find the named range in the old Doc. Remove it with `buildRemove` only if `contentHash` still matches (image notes: no hash) and the range still ends at its paragraph's end, then drop the old Doc's `docCache` entry (§6.4), then append to the new Doc.
  2. Rename: rename the notebook's Doc if it has one, otherwise no-op.
  3. Tests: synced / unsynced / in-flight append / source edited / source deleted / rename with and without a Doc.
- Done when: required commands pass, and every §15.2 Move case passes.
- Commit point: one commit.

### T-7.9 — Sync status in the popup
- PRD: M-29, M-30, M-42, M-44, M-46 (banner), M-47 (banner)
- Architecture refs: §10.2 "User sees", §11 "What the user sees", §5.3 `notices`
- Role: frontend + SW
- Depends on: T-7.6, T-7.4 (Connect), T-4.4, T-5.2 (both edit `noteRow.ts`)
- Parallel-safe with: T-7.7, T-7.8, T-7.10
- Files owned: `src/popup/components/header.ts` (sync states), `src/popup/components/noteRow.ts` (⚠ + Retry), `src/popup/views/list.ts` (notices banners), `src/sw/sync/runner.ts` (`retryNote`, `retryNow`), `src/sw/messages.ts` (`dismissNotice`), `src/shared/messages.ts` (`dismissNotice`), `src/shared/constants.ts` (`DOC_URL`), `src/shared/copy.ts` (header and notice texts), `src/sw/sync/ops.ts` (`dismissNotice`, exports `addNotice`), `src/popup/popup.html` (styles), `test/unit/popup/list.test.ts`, `test/e2e/popup-list.spec.ts`, `test/e2e/sync-status.spec.ts`
- Steps:
  1. Header: state and counts shown together (e.g. "Offline · 3 waiting · 1 didn't sync"): Not connected · N will sync when you connect + **Connect** / Connecting to Google… / Syncing N… / Offline · N waiting + **Retry now** / Reconnect Google + the reason when known (wrong-account email only) + **Reconnect** / Drive full + **Retry now**; "· N didn't sync" appended when failed > 0, and clicking it selects the Didn't sync filter. "Open X in Google Docs" (hidden until the notebook has a `docId`) and "Open Drive folder" links.
  2. Row ⚠ with the reason text and **Retry**, which re-adds the op with a new `seq`.
  3. One-time, dismissible banners for Doc recreated, Doc almost full, and org blocks sharing (the runner adds `sharingBlocked` once per notebook on `google-sharing-blocked`); **Dismiss** sends `dismissNotice {noticeId}` (Architecture §5.3, §7.3).
  4. E2E with the fake: journey 4 shows ⏳ → ✓, ⚠ → Retry → ✓.
- Done when: required commands pass, including e2e.
- Commit point: one commit.

### T-7.10 — Sync alerts and debug info
- PRD: M-52, M-53; Key rules (Sync alerts)
- Architecture refs: §5.3 `pendingAlerts`, `errorLog`, §10.4, §14
- Role: backend
- Depends on: T-7.6
- Parallel-safe with: T-7.7, T-7.8, T-7.9
- Files owned: `src/sw/alerts.ts`, `src/shared/messages.ts` (extends the `DebugInfo` type only), `src/icons/icon-{16,32,48,128}.png` (placeholders), `scripts/build.ts` (icon copy), `src/manifest.base.json` (`icons`, `action.default_icon`), `test/integration/alerts.test.ts`
- Steps:
  1. On a transition to ⚠ or into driveFull: `chrome.notifications` (title "eazy-notes", message from `copy.ts` with no "eazy-notes:" prefix, ids `sync-failed`/`drive-full`), a "!" badge, and set `pendingAlerts`. Never for transient errors. One notification per kind: the same id replaces the previous one, and `drive-full` is cleared when the pause ends (Architecture §14). Clicking the notification opens the popup or, if `openPopup()` is refused, the list in a tab. `iconUrl` is `icons/icon-128.png` (Architecture §9.4).
  2. `getDebugInfo`: extend `DebugInfo` (`{version}` until now) with Chrome version, OS, Google status, queue counts, pause reason, `errorLog`, schema version (Architecture §7.3, §14). Never content, titles, URLs or tokens.
  3. Tests from §15.2 "Sync alerts", plus a debug-info test asserting no content leaks.
- Done when: required commands pass, and the PRD Done-means alert line is covered by a test.
- Commit point: one commit.

### T-7.11 — Offline and not-connected save toast
- PRD: M-22
- Architecture refs: §6.1 step 9, §6.3 "Copy fallback"
- Role: backend
- Depends on: T-6.3
- Parallel-safe with: T-7.7, T-7.8, T-7.9, T-7.10
- Files owned: `src/shared/copy.ts`, `src/sw/save.ts`, `test/unit/sw/save.test.ts`, `test/integration/fallback.test.ts`, `test/integration/grant.test.ts`, `test/unit/sw/screenshot.test.ts`, `test/e2e/save.spec.ts`
- Steps:
  1. `copy.ts`: add the offline save text, "Added to queue, waiting for internet connection for saving to <notebook> notes", with the same no-"notes notes" rule as the online text.
  2. `save.ts`: when `navigator.onLine` is false in the SW at toast time, use the offline text, with the preview added for copy-fallback saves; the pending-alert second line still applies. The write and queue are unchanged.
  3. `copy.ts`: add the not-connected save text, "Added to queue, Please connect with google drive for saving to <notebook> notes", with the same no-"notes notes" rule. `save.ts`: when `google.status` is `disconnected` or `reconnect` at toast time, use it (with the preview for copy-fallback saves); it wins over the offline text when both apply.
  4. Unit tests for the offline and not-connected wording with and without the preview (including a notebook name ending in "notes"), and for not connected + offline giving the not-connected text.
- Done when: required commands pass, and the unit tests cover the offline and not-connected wording with and without the preview, and the precedence.
- Commit point: one commit.

### T-7.12 — Not-connected badge and banner
- PRD: M-29, M-53
- Architecture refs: §11 "Not connected: banner and badge", §6.3 "Popup open / list", §7.3, §14
- Role: full-stack
- Depends on: T-7.9, T-7.10, T-7.11 (shares `copy.ts`)
- Parallel-safe with: T-7.7, T-7.8
- Files owned: `src/sw/alerts.ts` (adds `watchNotConnectedBadge()`), `src/sw/index.ts` (calls it at top level), `src/shared/storage.ts` (session key), `test/unit/shared/storage.test.ts`, `src/sw/messages.ts` and `src/shared/messages.ts` (`refreshBadge`), `src/popup/main.ts` (badge clear, then `refreshBadge`), `src/popup/views/list.ts` (banner), `src/shared/copy.ts` (banner text), `test/unit/popup/list.test.ts`, `test/integration/alerts.test.ts`, `test/e2e/sync-status.spec.ts`
- Steps:
  1. `watchNotConnectedBadge()` in `alerts.ts`, called at top level in `src/sw/index.ts`: when `google.status` is `disconnected` or `reconnect` and a non-failed `append` op is in the queue, set the global badge "!" and record it in `chrome.storage.session` (`notConnectedBadge`); otherwise clear the badge only if it set it. Run it on `db` BroadcastChannel messages, on `chrome.storage.onChanged` for `google`, at SW start and on the `refreshBadge` message; alert and not-connected badge writes share one serial queue (Architecture §11).
  2. `popup/main.ts`: after clearing the alert badge on open, send `refreshBadge`; the popup never decides the badge itself.
  3. `list.ts` and `copy.ts`: non-dismissible warning banner "Please connect your Google account. N notes are waiting to be saved to Google Docs." with **Connect**, shown in the same condition and removed when it no longer holds.
  4. Tests: badge set/kept/cleared on queue and status changes, an alert "!" not cleared by it, kept after the popup opens; banner shown and hidden; e2e with the fake: Disconnect, save, "!" and banner, Connect, both gone.
- Done when: required commands pass, including e2e.
- Commit point: one commit.

---

## Milestone 8 — Export and first run
Goal: a one-zip export with the backup reminder, and a welcome page that teaches the shortcuts and connects Google.

### T-8.1 — Export and backup reminder
- PRD: M-34, M-35
- Architecture refs: §6.3 "Export", §5.3 `lastExportAt`, §15.2 backup reminder
- Role: full-stack
- Depends on: T-6.1, T-7.9, T-7.12, T-4.5
- Parallel-safe with: T-8.2
- Files owned: `package.json` (adds fflate), `src/offscreen/export.ts`, `src/offscreen/main.ts` (route `buildExport`/`revoke`), `src/sw/offscreenHost.ts` (export + download), `src/popup/components/exportSection.ts`, `test/unit/offscreen/export.test.ts`, `test/e2e/export.spec.ts`, `src/shared/messages.ts`, `src/shared/storage.ts` (`pendingExports`), `src/popup/popup.html`, `src/popup/views/list.ts`, `test/unit/offscreen/exportLifecycle.test.ts`, `test/unit/sw/exportHost.test.ts`, `test/unit/popup/exportSection.test.ts`, `test/unit/popup/list.test.ts`, `test/unit/shared/storage.test.ts`, `test/e2e/sync-status.spec.ts`
- Steps:
  1. Markdown builder: grouped by notebook, then source page, in time order, with title, address and date per page. A note's stored `markdown` is used as-is when present; otherwise its plain text is Markdown-escaped. Only http/https links are kept. Images go in `images/<note-id>.png`, linked from `notes.md` by relative path.
  2. Store-only zip with fflate, blob URL, `downloads.download` to `eazy-notes/eazy-notes-<name>-YYYY-MM-DD.zip` (`<name>` made safe per Architecture §6.3 "Export"). The offscreen document stays open until the SW reports the download finished; revoke on `downloads.onChanged` complete or interrupted. Set `lastExportAt` only for all-notebooks exports.
  3. Export section: one/all notebooks, plus "Last backup: N days ago / Never" with **Export now**, always shown in Settings. `list.ts` shows the same reminder as a banner while Google isn't connected, highlighted after 7 days or when Never (M-35). Keep each pending download in the session key `pendingExports` (§5.4) so `downloads.onChanged` still finishes it after an SW restart; build the zip with fflate's streaming `Zip` (§6.3).
  4. E2E: unzip and check `notes.md` and every image.
- Done when: required commands pass, including e2e. The `fflate` code is not in `sw.js` (budget holds). The blob URL is revoked on both complete and interrupted downloads, and the offscreen document is not idle-closed mid-export.
- Commit point: one commit.

### T-8.2 — Welcome page
- PRD: M-48
- Architecture refs: §4.1 `welcome/`, §5.3, §9.2
- Role: frontend
- Depends on: T-7.4, T-6.3
- Parallel-safe with: T-8.1
- Files owned: `src/welcome/welcome.html`, `src/welcome/welcome.ts`, `src/sw/install.ts` (open on install), `test/e2e/welcome.spec.ts`
- Steps:
  1. The 3 shortcuts with actual keys and an always-present "Change shortcuts" link to `chrome://extensions/shortcuts`; a shortcut that couldn't be set is highlighted with a warning. How notebooks work, a pin-to-toolbar hint shown only while `action.getUserSettings().isOnToolbar` is false, the uninstall warning.
  2. Reuse `googleSection` and `fallbackSwitch`. Any build value the page reads comes from the §12.1 build defines.
  3. Open the tab only on `reason === 'install'`.
  4. E2E: page opens on install and all elements are present. Axe scan.
- Done when: required commands pass, including e2e.
- Commit point: one commit.

---

## Milestone 9 — Hardening and release
Goal: the speed, accessibility, durability and privacy targets are proven by tests, the privacy policy is live, and a store package and listing are ready for the user to submit.

### T-9.1 — Speed and accessibility checks
- PRD: Key rules (Speed, Accessibility, Doesn't break pages); Done means (speed)
- Architecture refs: §13, §15.3, §18 R-9
- Role: tests
- Depends on: M8 complete, T-4.3 (`@axe-core/playwright` already installed)
- Parallel-safe with: T-9.2, T-9.3
- Files owned: `test/e2e/perf.spec.ts`, `test/e2e/a11y.spec.ts`, `test/fixtures/seed.ts`, `test/e2e/fixtures.ts` (adds the opt-in `grantClipboardRead` option, perf only, so the fallback save can be timed), `playwright.config.ts` (a separate `perf` project that runs after the other specs, one worker; §15.3)
- Steps:
  1. Save latency, cold and warm: < 200 ms normal, < 300 ms fallback; the note shows in an open popup within 200 ms (PRD Key rules: Speed).
  2. Popup opens < 300 ms with 5,000 text notes and 500 images seeded.
  3. Axe scan (reusing the `@axe-core/playwright` that T-4.3 installed) of list, picker, settings, grant, confirm and welcome, in light and dark.
  4. If a target fails, report the number and the likely cause to the lead. Fixing it is a new task.
- Done when: required commands pass, including e2e, with every target met, or the misses reported with measurements.
- Commit point: one commit.

### T-9.2 — Upgrade and privacy guards
- PRD: Key rules (Notes survive updates, Privacy)
- Architecture refs: §5.6, §13 Privacy/Upgrade safety, §15.5
- Role: data + tests
- Depends on: M8 complete
- Parallel-safe with: T-9.1, T-9.3
- Files owned: `test/fixtures/db-v1.json`, `test/integration/migrations.test.ts`, `test/unit/bundle-hosts.test.ts`, `src/sw/install.ts` (`settingsVersion` migration), `test/unit/sw/install.test.ts`
- Steps:
  1. Migration harness that loads a previous-version fixture and migrates it. The v1 fixture is the baseline for the next release.
  2. `settingsVersion` handling on every `onInstalled` reason, before the other install jobs (§5.6).
  3. Bundle scan test: scan scheme URLs and bare domains against the allowlist in Architecture §13 Privacy.
- Done when: required commands pass, and the tests fail if an unknown hostname is added to a bundle.
- Commit point: one commit.

### T-9.3 — Privacy policy site
- PRD: M-49, M-51
- Architecture refs: §3 Hosting, §12.3 step 4, §13 Privacy
- Role: docs/release
- Depends on: none in code (content uses the final behaviour from M7–M8)
- Parallel-safe with: T-9.1, T-9.2
- Files owned: `site/index.md`, `site/privacy.md`, `.github/workflows/pages.yml`
- Steps:
  1. Policy: what's stored locally, what goes to Google and when, nothing else anywhere, temporary screenshot links (the Doc keeps the dead temporary image URL), a restored clipboard comes back as plain text, incognito, how to delete data (uninstall, then delete the Docs and folder in Drive), the Google API "Limited Use" statement (data from Google APIs is used only to provide the feature, never sold or used for ads), support link.
  2. GitHub Pages deploy from `site/` on push to `main`.
  3. **Ping the user**: "Enable GitHub Pages for this repo (Settings → Pages → Source: GitHub Actions). When the page is live, add `PRIVACY_POLICY_URL=<the page URL>` to `.env.local`. Then verify the domain in Google Search Console (https://search.google.com/search-console) so it can be used on the OAuth consent screen. If Google won't accept the github.io domain, buy a cheap custom domain (~$10/yr) and point the page at it."
- Done when: the workflow runs green, the page is reachable, and a store build includes the URL.
- Commit point: one commit.

### T-9.5 — Fast popup open with many notes
- PRD: Key rules (Speed); NFR-6
- Architecture refs: §5.4 (`listSnapshot`), §13 Popup speed, §15.3
- Role: full-stack
- Depends on: T-9.1
- Parallel-safe with: T-9.2, T-9.3
- Files owned: `src/popup/views/list.ts`, `src/popup/main.ts` (DB warm-up), `src/popup/components/noteRow.ts` (shared preview constant, reserved thumbnail box), `src/popup/popup.html` (reserved thumbnail box), `src/shared/constants.ts` (shared preview-length constant), `src/shared/db.ts` (a first-page read helper), `src/shared/storage.ts` (`listSnapshot` key), `src/sw/listSnapshot.ts` (new), `src/sw/index.ts` (one-line hookup), `test/unit/popup/list.test.ts`, `test/unit/shared/db.test.ts`, `test/unit/shared/storage.test.ts`, `test/unit/sw/listSnapshot.test.ts` (new), `test/e2e/perf.spec.ts` (removes the `test.fail()` marker on the popup-open test)
- Steps:
  1. Add a `db.ts` helper that reads the first `PAGE_SIZE` notes from a reverse `byCreated` / `byNotebookCreated` cursor.
  2. Add the `listSnapshot` session key to `storage.ts` and `src/sw/listSnapshot.ts`: the SW writes `{at, notebookId, notebookName, all, notebook}` (newest `PAGE_SIZE` live rows overall and in the active notebook; row fields only, text cut to the shared preview constant, no thumbnails) at SW start and, debounced (300 ms, 2 s max-wait, serialised), after `db` broadcasts or `activeNotebookId` changes (§5.4). Call it at top level in `src/sw/index.ts`.
  3. In `main.ts`, start opening the database at once (warm-up).
  4. In `list.ts`, render the snapshot first when it matches the current view (§13 rules), then the IndexedDB first page (reconciled through the existing row reuse), then load the remaining notes in the background for search, filters and counts. Thumbnails, counts, the connect banner, the Doc link and notebook notices wait for IndexedDB; reserve the thumbnail box size so rows don't jump.
  5. Remove the `test.fail()` marker from the popup-open perf test.
- Done when: required commands pass, including e2e; the popup-open perf test meets 300 ms with its `test.fail()` marker removed; search, filters and counts still cover all notes; the popup never writes `listSnapshot`; and with no matching snapshot the popup still renders from IndexedDB.
- Commit point: one commit.

### T-9.4 — Store package and listing (human-in-the-loop)
- PRD: M-50, M-51; Done means (live on the Web Store after brand verification)
- Architecture refs: §9.4, §12.3, §18 R-14, R-19
- Role: lead
- Depends on: T-9.1, T-9.2, T-9.3, T-9.5, T-7.10 (placeholder icons)
- Parallel-safe with: none
- Files owned: `scripts/zip.ts`, `package.json` (`release` script), `src/icons/icon-{16,32,48,128}.png` (final artwork)
- Steps:
  1. `npm run release` → check + test + store build → `dist/store.zip`.
  2. Write the listing text in the hand-off message: name, short and long descriptions, the reason for each §9.4 permission, data-use answers matching `site/privacy.md`, support URL. Produce at least 1 screenshot at 1280x800 from a Playwright run, and the 128 px listing icon. Replace the placeholder PNGs in `src/icons/` with the final artwork.
  3. **Ping the user** with the manual steps: (a) OAuth consent screen → add the privacy URL → **Publish app** (In production) → submit **brand verification** (app name, logo, home and privacy URLs; this can take days). Plan for a longer review in case `drive.file` is not accepted without a security audit (R-19); (b) in the Web Store dashboard, upload `dist/store.zip` to the draft item, paste the listing text, permission reasons and data-use form, add screenshots, and submit after brand verification passes; (c) run the §15.4 manual checklist on `dist/store/` with a real Google account.
- Done when: `npm run release` produces the zip, the listing text is delivered, and the user confirms submission.
- Commit point: one commit (release script). Listing text lives in the hand-off, not the repo.

---

## Coverage

| PRD ID | Tasks |
|---|---|
| M-01 | T-3.4, T-3.6 |
| M-02 | T-3.4, T-3.6, T-6.2 |
| M-03 | T-3.5, T-3.6 |
| M-04 | T-3.5, T-3.6 |
| M-05 | T-3.3, T-3.6 |
| M-06 | T-2.2, T-6.1, T-6.2 |
| M-07 | T-6.2 |
| M-08 | T-2.2, T-6.2, T-6.3 |
| M-09 | T-6.2 |
| M-10 | T-3.1, T-3.2, T-3.6 |
| M-11 | T-3.4, T-5.1 |
| M-12 | T-3.3, T-5.1 |
| M-13 | T-3.3, T-5.1 |
| M-14 | T-5.2 |
| M-15 | T-3.4, T-4.2 |
| M-16 | T-4.2, T-4.3, T-4.4 |
| M-17 | T-3.4, T-4.2 |
| M-18 | T-2.2, T-4.3 |
| M-19 | T-4.2, T-4.4, T-7.3, T-7.8 |
| M-20 | T-4.2, T-4.5, T-7.5, T-7.8 |
| M-21 | T-4.2, T-4.5 |
| M-22 | T-3.5, T-3.6, T-6.2, T-7.11 |
| M-23 | T-3.6 |
| M-24 | T-4.1 |
| M-25 | T-4.1 |
| M-26 | T-4.2, T-4.4 |
| M-27 | T-4.1 |
| M-28 | T-4.1 |
| M-29 | T-4.1, T-7.9, T-7.12 |
| M-30 | T-7.9 |
| M-31 | T-3.1, T-4.1 |
| M-32 | T-4.1 |
| M-33 | T-4.5, T-6.3, T-7.4, T-8.1 |
| M-34 | T-8.1 |
| M-35 | T-8.1 |
| M-36 | T-2.1, T-7.4 |
| M-37 | T-7.5, T-7.6 |
| M-38 | T-2.3, T-7.5, T-7.6 |
| M-39 | T-3.3, T-7.3, T-7.6 |
| M-40 | T-2.3, T-7.3, T-7.7 |
| M-41 | T-3.2, T-3.6, T-7.6 |
| M-42 | T-7.9 |
| M-43 | T-7.2, T-7.4, T-7.6 |
| M-44 | T-7.1, T-7.2, T-7.9 |
| M-45 | T-7.4 |
| M-46 | T-7.2, T-7.5, T-7.6, T-7.9 |
| M-47 | T-7.3, T-7.9 |
| M-48 | T-8.2 |
| M-49 | T-9.3 |
| M-50 | T-2.1, T-9.4 |
| M-51 | T-4.5, T-9.3, T-9.4 |
| M-52 | T-1.2, T-7.10 |
| M-53 | T-3.6 (toast line), T-7.10, T-7.12 |

**Gaps:** none in code. These depend on the user, not on an agent:
- M-50 and the final "Done means" line (live on the Web Store after brand verification) need the user's accounts and Google's review time (T-2.1, T-9.4).
- M-40 depended on spike R-5, which has no fallback; R-5 passed in T-2.3.

## Risks

| Task(s) | Risk | De-risking |
|---|---|---|
| T-7.7 (M-40) | Docs may not accept a briefly shared Drive URL for `insertInlineImage` (R-5). There is no fallback without a server. | Settled by spike T-2.3: R-5 works with the URI form in §6.4. |
| T-6.1, T-6.2, T-6.3 (M-06–M-08) | `execCommand('copy')` in Docs/canvas apps, `openPopup` from a hotkey, the `clipboardRead` prompt, and offscreen paste and sentinel writes may not behave as designed (R-1–R-3, R-8, R-20, R-21). | Spike T-2.2 first, and build only the fallback paths it picks. |
| T-4.3 (M-18) | `action.openPopup()` may be unreliable from a command (R-2). | Build behind the R-2 result. The fallback is the in-page switcher drawn top right on scriptable pages; elsewhere the "!" badge and the toast "Click the eazy-notes icon to switch notebooks". |
| T-7.6 | The runner is the most complex code: ordering, limits, kills, lost replies, conflicts. | Pure classifier (T-7.2) and builders (T-7.3) first, a full Google fake (T-7.1) before the runner, split into two commits, and §15.2 tests written first. |
| T-7.8 | Named ranges may not survive edits (R-6). | Spike result decides. The fallback is that moves only append. |
| T-3.6, T-9.1 | A cold SW start may break the 200 ms budget (R-9). | Measure in T-2.2. Keep Turndown/fflate out of `sw.js` (budgets enforced from T-1.1). Re-measure in T-9.1. |
| T-4.1, T-9.1, T-9.5 | Popup < 300 ms with 5,000 notes + 500 images. | Separate image stores (T-3.2), 100-row paging and lazy thumbnails (T-4.1, T-5.2). Measure with a seeded fixture. |
| T-7.1 | The fake may drift from real Google behaviour (R-15). | Base the fake on spike observations (T-2.3). Run the §15.4 real-account checklist in T-9.4. |
| T-2.1, T-9.3, T-9.4 | Human setup and Google brand verification can stall the release (R-14). | Ping early (T-2.1 runs alongside M3). Start brand verification as soon as the privacy page is live. |
| Shared files | Parallel agents may collide on routers, listeners, views and settings. | T-3.1, T-3.4, T-4.1 and T-4.5 create every shared entry point and stub up front. Later tasks only fill in their own files. |
