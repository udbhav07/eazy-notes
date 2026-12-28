# Progress — eazy-notes

Live status log. Read this first. Only the lead edits this file; teammates report to the lead and never write here (see `CLAUDE.md` § Team). The lead updates it after every committed task, blocker and decision, and commits it together with the next task commit. Requirements and design stay in [PRD.md](PRD.md) and [ARCHITECTURE.md](ARCHITECTURE.md); refer to them by ID here.

## Current status
- Milestone: 5 — Screenshots (done, waiting for the user's review)
- Last updated: 2026-12-28
- Summary: M5 done. Ctrl/⌘+Shift+S dims and locks the page, the user drags a rectangle, and the exact crop is saved with a ~240 px thumbnail in one transaction; Esc or a tiny drag cancels quietly, "Too fast, try again" on Chrome's rate limit, "!" on restricted pages. Thumbnails open full size in a viewer tab. M4 follow-ups also landed: R-2 in-page switcher keep-alive + 4 min self-close (user's decision, b7bf901) and a deterministic Undo focus fix (ee73239). All decisions carried to the docs.

## Active work
| Task ID | Owner (agent name) | Started | Notes |
|---|---|---|---|
| T-6.2 | bd-6-2 | 2026-12-28 | Started after T-6.1 (35a17f3) |
| T-7.5 | bd-7-1 | 2026-12-28 | Started after T-7.1 |

## Task board

### M1 — Runnable skeleton
- [x] T-1.1 — Toolchain, build script and CI (commit: 8435d46)
- [x] T-1.2 — Hello extension and e2e harness (commit: aacab84)

### M2 — Setup and prototype spikes
- [x] T-2.1 — Google Cloud, OAuth client and extension ID (human-in-the-loop) (no repo changes; dev build ID = store item ID, oauth2.client_id set, 2026-12-06)
- [x] T-2.2 — Spike: page access, clipboard and latency (spike, no commit; results recorded 2026-12-06)
- [x] T-2.3 — Spike: Google APIs from the service worker (spike, no commit; results recorded 2026-12-06)

### M3 — Contracts and local text save
- [x] T-3.1 — Shared contracts and message router (commit: 0088f07)
- [x] T-3.2 — IndexedDB schema and data helpers (commit: 0088f07)
- [x] T-3.3 — Pure helpers: names, sanitize, crop, restricted URLs (commit: 0088f07)
- [x] T-3.4 — Manifest permissions, listeners and install (commit: 825ca81)
- [x] T-3.5 — Page scripts: probe, capture, toast (commit: 825ca81)
- [x] T-3.6 — Save-text slice (commit: f87c403)

### M4 — Popup and notebooks (local)
- [x] T-4.1 — Popup shell and note list (commit: 0b4244b)
- [x] T-4.2 — Notebook and note services (commit: a241c0b)
- [x] T-4.3 — Notebook picker and quick switcher (commit: 6919952)
- [x] T-4.4 — Move and delete in the note list (commit: e50908d)
- [x] T-4.5 — Settings and confirm views (commit: ee8ab00)

### M5 — Screenshots
- [x] T-5.1 — Screenshot capture slice (commit: ee73239)
- [x] T-5.2 — Thumbnails and image viewer (commit: b7bf901)

### M6 — Copy fallback
- [x] T-6.1 — Offscreen document and clipboard (commit: 35a17f3)
- [ ] T-6.2 — Fallback save modes A and B
- [ ] T-6.3 — Clipboard permission hand-off

### M7 — Google Docs sync
- [x] T-7.1 — Google fake and HTTP client (commit: 9d1b87a)
- [x] T-7.2 — Error classifier (commit: see next entry)
- [x] T-7.3 — Doc request builders (commit: 6710a8e)
- [ ] T-7.4 — Google connect, disconnect and account checks
- [ ] T-7.5 — Drive and Docs adapters
- [ ] T-7.6 — Sync runner and text append
- [ ] T-7.7 — Image append and public-link cleanup
- [ ] T-7.8 — Move and rename sync ops
- [ ] T-7.9 — Sync status in the popup
- [ ] T-7.10 — Sync alerts and debug info

### M8 — Export and first run
- [ ] T-8.1 — Export and backup reminder
- [ ] T-8.2 — Welcome page

### M9 — Hardening and release
- [ ] T-9.1 — Speed and accessibility checks
- [ ] T-9.2 — Upgrade and privacy guards
- [ ] T-9.3 — Privacy policy site
- [ ] T-9.4 — Store package and listing (human-in-the-loop)

Legend: `[ ]` to do · `[~]` in progress (see Active work) · `[!]` blocked, see Blockers · `[x]` reviewed and committed to `main` by the lead, with every required command passing (commit: <short hash>)

## Spike results
Required by IMPLEMENTATION-PLAN M2 (Architecture §18). A fallback listed in §18 is pre-approved; a failure of R-5, R-20 or R-21 (no fallback) or any other fallback goes under Blockers.

| Risk | Result (works / fallback chosen) | Task | Date |
|---|---|---|---|
| R-1 | works: canvas apps (excalidraw, Docs-like about:blank fixture; 109 ms) and, by the user's manual check in Chrome 154, Google Docs, Sheets and Slides ("saved" toast in all three) | T-2.2 | 2026-12-06 |
| R-2 | works (command handler and no-gesture both open it on Chromium 159). Rejects when the popup is already open or the window is unfocused/minimized, so the getContexts check (§6.3) and the §18 fallback are needed on rejection | T-2.2 | 2026-12-06 |
| R-3 | works via §8.3: the prompt closes the popup (it does not survive); Allow fires `permissions.onAdded`, Deny fires nothing (expiry timeout is the only signal). No fallback | T-2.2 | 2026-12-06 |
| R-4 | works: Drive about/create/upload and Docs batchUpdate all 200 from the SW with no host permissions | T-2.3 | 2026-12-06 |
| R-5 | works: upload → anyone/reader → insertInlineImage → delete; all 6 images still render in the Doc after the delete (user's screenshot). Working URI forms: `uc?export=download&id=`, `uc?export=view`, `uc?id`, `lh3.googleusercontent.com/d/`, `thumbnail?id`, webContentLink; the `?alt=media` API URL is refused. The Doc keeps the dead Drive URL as sourceUri | T-2.3 | 2026-12-06 |
| R-6 | works: after hand edits in the Doc UI the range still covered exactly the note text plus the word typed inside; text typed exactly at the range start or end stays outside (same via the API) | T-2.3 | 2026-12-06 |
| R-7 | works: after remove + reinstall (no consent prompt) and after revoke + reconnect, the folder was found by `appProperties` and by name with `drive.file` | T-2.3 | 2026-12-06 |
| R-8 | works: same-origin about:blank frame reached with hasFocus; cross-site frames skipped with no error. decide() ordering needs a change (see Decisions) | T-2.2 | 2026-12-06 |
| R-9 | works on dev machine (normal cold 36 / warm 22 ms; fallback cold 109 / warm 46 ms). Over budget on a simulated 1-core contended setup (normal cold 202, fallback cold 342), so take the §18 measure: pre-warm on `onStartup` and trim the SW bundle | T-2.2 | 2026-12-06 |
| R-10 | fallback chosen (§18): SW gets no `online`/`offline` events, though `navigator.onLine` updates. Rely on alarms plus popup-open kicks | T-2.2 | 2026-12-06 |
| R-18 | works: toast shows on the PDF viewer, so no badge fallback. Injection doesn't fail on PDFs, so §6.1 needs PDF detection (see Decisions) | T-2.2 | 2026-12-06 |
| R-20 | works (ok:true with clipboardRead granted; ok:false and "" without, so callers must check `ok`) | T-2.2 | 2026-12-06 |
| R-21 | works: "", Unicode and 1 MB text round-trip; the sentinel is always removed, including with an image on the clipboard (the image is lost, as PRD already says). CRLF reads back as LF | T-2.2 | 2026-12-06 |
| R-22 | works: the batchUpdate reply's `writeControl.requiredRevisionId` equals the next `get` revision. A stale revision gets HTTP 400 "…does not match the latest revision" | T-2.3 | 2026-12-06 |
| R-23 | works with a different limit: one insertText into an empty Doc succeeded up to 1,535,937 chars; 1,550,000 and 2,000,000 fail with 400 FAILED_PRECONDITION "Precondition check failed." (see Decisions) | T-2.3 | 2026-12-06 |
| R-24 | confirmed: a trashed Doc is still readable and writable and stays trashed, so the trashed check (§18) is required | T-2.3 | 2026-12-06 |
| R-25 | works: revoke POST from the SW returns 200 with a readable body (CORS ok); the old token then gets 401; reconnect shows consent again | T-2.3 | 2026-12-06 |

## Blockers
| Task ID | What's blocked and why | What's needed |
|---|---|---|
| T-4.3 follow-up (R-2) | The new e2e (`switcher.spec.ts`, marked `test.fail()`) shows a pick in the in-page switcher is lost if the SW stops while it waits: the SW awaits `executeScript`, and a stopped SW drops it. Having the page message the SW would break §7.3/§13 "no page can drive the extension"; §18 has no fallback for this. | Resolved 2026-12-28: user chose keep-alive + timeout (see Decisions). |

## Decisions made during build
"Carried to docs" (in this table and Deviations) says where the docs-keeper put each row (doc and section, with date) or "no change needed". "pending" means not yet carried. In Deviations, "waiting for approval" means the user hasn't approved it yet, so it is not carried.

| Date | Decision | Reason | Doc that needs updating (if any) | Carried to docs |
|---|---|---|---|---|
| 2026-12-05 | `scripts/build.ts` exposes `__BUILD_TARGET__`, `__PRIVACY_POLICY_URL__`, `__SUPPORT_URL__` as esbuild defines (empty strings when unset in dev). The first task to use one adds a `declare const` and, if tests import that code, a matching `define` in `vitest.config.ts` (affects T-4.5, T-8.2). | §12.1's table says the URLs are links in Settings/Welcome and BUILD_TARGET toggles dev logging; no manifest field can carry them. | ARCHITECTURE §12.1 says "injected into the manifests"; could add "and as build-time defines". | ARCHITECTURE §12.1; IMPLEMENTATION-PLAN T-1.1, T-4.5, T-8.2 (2026-12-06) |
| 2026-12-05 | T-2.1 step 1: build the first Web Store draft with placeholder values: `BUILD_TARGET=store OAUTH_CLIENT_ID=placeholder PRIVACY_POLICY_URL=https://example.com SUPPORT_URL=https://example.com npm run build`, then zip `dist/store/`. The draft is never published; it only gets the permanent extension ID. | `npm run build` makes only `dist/dev/`, and the store build fails by design while those values are unset; the OAuth client can't exist before the ID. Decided by the user. | IMPLEMENTATION-PLAN T-2.1 step 1 (says `npm run build`). | IMPLEMENTATION-PLAN T-2.1 step 1 (2026-12-06) |
| 2026-12-06 | §6.1 step 4 `decide()`: check "a reached child frame has focus" (Docs' about:blank text-event frame → use that frame) before the rule "top frame activeTag IFRAME → fallback B", because Docs' top frame also reports IFRAME. Affects T-3.5, T-3.6. | Spike T-2.2 R-8: under a focused cross-site frame no reached frame has focus; under Docs one does. | ARCHITECTURE §6.1 step 4; IMPLEMENTATION-PLAN T-3.6 | ARCHITECTURE §6.1 step 4, §18 R-8; IMPLEMENTATION-PLAN T-3.6 (2026-12-06) |
| 2026-12-06 | §6.1: the probe reports `document.contentType === 'application/pdf'`, and `decide()` sends PDF pages to fallback B. Injection on Chrome's PDF viewer succeeds but sees no selection, so "injection fails on PDF → B" never triggers. Affects T-3.5, T-3.6. | Spike T-2.2 R-18: probe sees activeTag BODY, selLen 0 with text selected; Mode B (Ctrl+C then key) read the PDF text. | ARCHITECTURE §6.1 steps 2–4, §18 R-18; IMPLEMENTATION-PLAN T-3.5, T-3.6 | ARCHITECTURE §6.1 steps 3, 4, 9, §18 R-18; PRD M-07 (reason only); IMPLEMENTATION-PLAN T-3.5, T-3.6 (2026-12-06) |
| 2026-12-06 | §10.2 classifier: a Docs batchUpdate 400 with status FAILED_PRECONDITION "Precondition check failed." on an insert is per-note permanent "request too large" (not HTTP 413). A 400 whose message contains "does not match the latest revision" is the revision conflict (refetch + rebuild), not 409/412. Keep the M-47 warning at 0.8 × 1,020,000 (conservative; the spike only tested empty Docs). Affects T-7.2, T-7.6. | Spike T-2.3 R-22, R-23. | ARCHITECTURE §6.4, §10.2, §18 R-22/R-23; IMPLEMENTATION-PLAN T-7.2 | ARCHITECTURE §6.4, §10.2, §18 R-22/R-23; IMPLEMENTATION-PLAN T-7.2, T-7.6 (2026-12-06) |
| 2026-12-06 | §6.4 image append: pass `https://drive.google.com/uc?export=download&id=<fileId>` to `insertInlineImage` (backup form `https://lh3.googleusercontent.com/d/<fileId>`); never the `drive/v3/files/<id>?alt=media` URL. Affects T-7.7. | Spike T-2.3 R-5: that form worked first try; alt=media is refused. | ARCHITECTURE §6.4; IMPLEMENTATION-PLAN T-7.7 | ARCHITECTURE §6.4, §18 R-5, §19; IMPLEMENTATION-PLAN T-7.7, Risks (2026-12-06) |
| 2026-12-06 | The SW never receives `online`/`offline` (R-10), so offline catch-up relies only on alarms at backoff times plus popup-open kicks; drop "retry on the `online` event" wherever a doc still says it. | Spike T-2.2 R-10 (§18 fallback). | ARCHITECTURE §10.3 Offline row | ARCHITECTURE §6.4, §10.3, §11, §18 R-10 (2026-12-06) |
| 2026-12-06 | Default key for `switch-notebook` (quick switcher, M-18) is Ctrl/⌘+Shift+Y instead of Ctrl/⌘+Shift+E. Affects T-3.4 (manifest), T-4.3 (e2e). | Ctrl+Shift+E is Google Docs' centre-align shortcut and the extension command would take it there. Ctrl+Shift+Y fired reliably over Docs/Sheets/Slides in spike T-2.2. Decided by the user. | PRD M-18, journeys; ARCHITECTURE §9.4; IMPLEMENTATION-PLAN T-3.4, T-4.3 | PRD M-18, Key rules (shortcut override), journey 1, acceptance; ARCHITECTURE §9.4; IMPLEMENTATION-PLAN T-3.4, T-4.3 (2026-12-06) |
| 2026-12-06 | Swap the two capture keys: `save-selection` (save text, incl. the PDF "Ctrl+C then key" fallback) defaults to Ctrl/⌘+Shift+X, and `screenshot` defaults to Ctrl/⌘+Shift+S. Ctrl+Shift+C was considered for text and rejected (Chrome DevTools Inspect, Docs word count). Affects T-3.4, T-3.6, T-5.1, T-6.x and any copy/e2e text naming the keys. | Decided by the user. | PRD (M-01/M-02, M-06…M-08, journeys, acceptance), ARCHITECTURE §9.4 and any key mentions, IMPLEMENTATION-PLAN milestone goals and task steps; README | PRD M-01, M-11, journeys 2–3; ARCHITECTURE §6.1 diagram, §9.4; IMPLEMENTATION-PLAN milestones 3 and 5, T-3.4, M5 goal; README (2026-12-06) |
| 2026-12-05 | T-1.2 left three deliberate stopgaps because their proper files belong to later tasks. T-3.1 adds ErrorCode, replacing the plain-string `AppErrorShape.code` in `shared/messages.ts`, and returns a Reply error instead of silence for unknown or invalid messages. T-3.4 makes `sw/index.ts` call the `sw/messages.ts` handler and deletes the inline sender check. T-4.1 moves "eazy-notes v<version>" from `popup/main.ts` into `shared/copy.ts`. | Files are owned by those later tasks; reviewer flagged them so they aren't lost. | IMPLEMENTATION-PLAN T-3.1, T-3.4, T-4.1 steps | ARCHITECTURE §7.2; IMPLEMENTATION-PLAN T-3.1, T-3.4, T-4.1 (2026-12-06) |
| 2026-12-07 | `getDebugInfo` reply shape: §7.3 says it "returns text", T-7.10 step 2 lists structured fields, and `popup/main.ts` reads `.data.version`. T-3.1 kept `DebugInfo = {version}` in `shared/messages.ts`. T-7.10 owns only `sw/alerts.ts`, so the docs must say whether T-7.10 may extend `DebugInfo` in `shared/messages.ts` (e.g. `{version, text}`). Affects T-4.1, T-7.10. | Reviewer of T-3.1 found the conflict; it doesn't block M3. | ARCHITECTURE §7.3; IMPLEMENTATION-PLAN T-7.10 Files owned | ARCHITECTURE §7.3; IMPLEMENTATION-PLAN T-7.10 Files owned and step 2, T-4.5 step 4 (2026-12-07) |
| 2026-12-07 | E2E loads a temp copy of `dist/dev` with `oauth2` removed from the manifest (`key` kept, so the ID is unchanged); fix in `test/e2e/fixtures.ts` (commit 0088f07). | Since T-2.1 the dev build carries the real OAuth client ID from `.env.local`, and Playwright's Chrome for Testing 159 then refuses to load the unpacked extension at all, so every local e2e run timed out. CI (no `.env.local`) was unaffected. E2E uses the Google fake (T-7.1), so it doesn't need `oauth2`; `chrome.identity.getAuthToken` therefore can't work in e2e, so T-7.4's `google-connect.spec.ts` must stub identity. `test/e2e/fixtures.ts` is outside every M3 task's Files owned (T-1.2's file); the lead assigned the fix separately. | ARCHITECTURE §15.3 (e2e loads a copy without `oauth2`); IMPLEMENTATION-PLAN T-7.4 (stub identity in e2e) | ARCHITECTURE §15.3; IMPLEMENTATION-PLAN T-7.4 step 5 (2026-12-07) |
| 2026-12-07 | §6.1 step 2 restricted list also includes the `chrome-untrusted:`, `devtools:` and `chrome-search:` schemes (in `sw/restricted.ts`). | Extensions can never script these pages. Without them, the rule "injection fails on a known non-restricted page → fallback B" would ask for clipboard access instead of showing "!". Raised by the T-3.3 reviewer. | ARCHITECTURE §6.1 step 2 (code in 0088f07) | ARCHITECTURE §6.1 step 2 (2026-12-07) |
| 2026-12-07 | T-3.2 also edits `eslint.config.js` (T-1.1's file) to block importing `db.write.ts` from `src/shared/**`, so its "ESLint blocks db.write.ts outside sw/" criterion holds for shared modules too. | The §4.3 rules only covered popup/welcome/viewer/offscreen/page, so a shared module could carry db.write into the popup. No running task owns the file. | IMPLEMENTATION-PLAN T-3.2 Files owned | ARCHITECTURE §4.3; IMPLEMENTATION-PLAN T-3.2 Files owned (2026-12-07) |
| 2026-12-07 | Probe `isCanvasLike` = the focused element is a `CANVAS`, OR (the frame URL is `about:blank`/`about:srcdoc` AND the focused element is editable (contenteditable/textarea) AND the selection is empty). Accepted edge: old iframe editors (TinyMCE/CKEditor 4 in an about:blank frame) with an empty selection get fallback A instead of "Nothing selected". Also, `capture` needs Turndown, so it ships as the `page/capture.js` file: the SW injects it with `executeScript({files})`, then calls `globalThis.eazyNotesCapture()` with `{func}` in the chosen frame. `probe` and `toast` stay self-contained funcs. Affects T-3.5, T-3.6, T-6.2. | §6.1 step 4 sends Docs' focused about:blank frame to fallback A, but Docs' focused element there is a contenteditable text sink with an empty selection, not a CANVAS, and the doc also says "an empty selection in a contenteditable is not canvas-like". Raised by fe-3-5 on T-3.5. | ARCHITECTURE §6.1 steps 3–5; IMPLEMENTATION-PLAN T-3.5 step 4 | ARCHITECTURE §4.2, §6.1 diagram and steps 3–5, §7.1; IMPLEMENTATION-PLAN T-3.5 step 4, T-3.6 step 2, T-6.2 step 1; edge accepted by the user, PRD unchanged (2026-12-07) |
| 2026-12-07 | Sweep runs on `onStartup` and on popup open (`sweep` message) only, not on every SW wake, and there is no `sweep` alarm (the dead branch in `sw/commands.ts` was removed). | R-9: sweep scans every note row, which would add DB work to every cold save; deleted notes are already hidden by `deletedAt`. Raised in the T-3.4 review. | ARCHITECTURE §6.3 "Scheduled work" ("also run on SW start", sweep alarm) | ARCHITECTURE §6.3 Scheduled work and Install / startup rows (2026-12-07) |
| 2026-12-07 | T-3.4 also edits `src/shared/copy.ts` (adds `inboxName`), `test/unit/sw/commands.test.ts` (new) and `scripts/build.ts` + `test/unit/scripts/build.test.ts` (drop `oauth2` from the built manifest when `OAUTH_CLIENT_ID` is empty). | CLAUDE.md: user-facing strings go in copy.ts; coding-guidelines T0: commands.ts needs a unit test; the manifest now always has `oauth2.scopes`, and Chrome rejects `oauth2` without a client_id, so a fresh-clone dev build would fail to load. No running task owns these files. | IMPLEMENTATION-PLAN T-3.4 Files owned; ARCHITECTURE §12.1 (oauth2 omitted when no client ID) | IMPLEMENTATION-PLAN T-3.4 Files owned; ARCHITECTURE §12.1 (2026-12-07) |
| 2026-12-07 | Until T-6.2 (M6) exists, a fallback A/B outcome from `decide()` saves nothing and shows the toast `errorMessage('clipboard-denied')` ("Can't read the selection here. Use right-click → Save to eazy-notes"), or "!" when no toast is possible. T-6.2 replaces this. | The docs don't say what M3 shows for a fallback outcome; right-click works on those pages in M3 (`info.selectionText`), so the message is true. Raised by fs-3-6 on T-3.6. | none (interim; T-6.2 already defines the final behaviour) | no change needed |
| 2026-12-28 | `DB_CHANNEL = 'db'` moves from `sw/save.ts` into `shared/constants.ts`; T-4.2 makes the move (adds `src/shared/constants.ts` and `src/sw/save.ts` to its Files owned) and broadcasts with it; T-4.1 imports it from `shared/constants.ts` instead of owning that move. | T-4.1 (popup listens) and T-4.2 (SW broadcasts) both need the name and run in parallel; one owner avoids a shared-file clash. Replaces the T-3.6 review nit that gave the move to T-4.1. | IMPLEMENTATION-PLAN T-4.1, T-4.2 Files owned | IMPLEMENTATION-PLAN T-4.1 (Depends on, Parallel-safe, step 1), T-4.2 (Files owned, Depends on, Parallel-safe, step 3); ARCHITECTURE §6.3 Broadcast (2026-12-28) |
| 2026-12-28 | T-4.3 adds the `@axe-core/playwright` devDependency (`package.json`, `package-lock.json` added to its Files owned) for its picker axe scan; T-9.1 reuses it instead of adding it. | T-4.3's done-when requires an axe scan, but only T-9.1 (M9) installs axe. | IMPLEMENTATION-PLAN T-4.3 Files owned, T-9.1 Files owned | IMPLEMENTATION-PLAN T-4.3 (Files owned, step 4), T-9.1 (Files owned, Depends on, step 3) (2026-12-28) |
| 2026-12-28 | T-4.3 also edits `test/unit/sw/commands.test.ts` (T-3.4's file) to add the `switch-notebook` route case. | T-3.4 review nit; T-4.3 changes the switcher handler in `sw/commands.ts`, and coding-guidelines T0 needs its test. No running task owns the file. | IMPLEMENTATION-PLAN T-4.3 Files owned | IMPLEMENTATION-PLAN T-4.3 Files owned (2026-12-28) |
| 2026-12-28 | T-4.3 also edits `src/sw/messages.ts` (the setActive handler, and createNotebook when `makeActive`) and `test/unit/sw/messages.test.ts`, so that after a pick or create from the popup the SW toasts "Now saving to X" via `toastNowSaving` in `sw/commands.ts` (or flashes "!"). | §6.3 says the SW toasts after `setActive`; the only hook is the message handler, which no running task owns. Raised by fe-4-1 on T-4.3. | IMPLEMENTATION-PLAN T-4.3 Files owned | IMPLEMENTATION-PLAN T-4.3 Files owned, step 3 (2026-12-28) |
| 2026-12-28 | T-4.5 also edits `src/shared/copy.ts` (a delete-notebook confirm text built from PRD M-21, and a "Copied" status for Copy debug info) and `src/popup/popup.html` (CSS for the settings and confirm classes). | T-4.5 needs user-facing strings (CLAUDE.md: they live in copy.ts) and styles; T-4.1, which owned both, is committed, and T-4.3 doesn't own them. | IMPLEMENTATION-PLAN T-4.5 Files owned | IMPLEMENTATION-PLAN T-4.5 Files owned (2026-12-28) |
| 2026-12-28 | T-4.5 adds `test/unit/popup/settings.test.ts` (shortcut row text, notebook order, confirm view), and `renderSettings` returns a ViewHandle with `dispose()` that `main.ts` (T-4.3) calls on a view swap. | docs/internal coding-guidelines T0 requires unit tests for new behaviour, which the plan's e2e-only step misses; the channel would leak when `{show:'switcher'}` replaces Settings. Raised by the T-4.5 reviewer. | IMPLEMENTATION-PLAN T-4.5 Files owned and steps; T-4.3 step 1 | IMPLEMENTATION-PLAN T-4.5 (Files owned, steps 1 and 5), T-4.3 step 1 (2026-12-28) |
| 2026-12-28 | T-4.3 also edits `src/popup/views/list.ts` and `test/unit/popup/list.test.ts` (passes an `onNotebook` handler to the header for the dropdown) and `src/popup/popup.html` (a visually hidden `<h1>` so the axe scan passes with no rules disabled). | The header dropdown needs a callback from the list view; axe's `page-has-heading-one` failed on the popup. T-4.1, which owned these files, is committed, and no running task owns them. | IMPLEMENTATION-PLAN T-4.3 Files owned and Parallel-safe, T-4.5 Parallel-safe (2026-12-28) |
| 2026-12-28 | T-4.4 also edits `src/popup/views/list.ts` (passes Move/Delete handlers to `noteRow`, opens the picker in move mode, mounts the status slot) and `test/unit/popup/list.test.ts`, plus `src/shared/copy.ts` / `src/popup/popup.html` for additions only if a string or style is missing. | `list.ts` builds rows as `noteRow(note, now)` with no handlers, so Move/Delete can't be wired from `noteRow.ts` alone. T-4.1 and T-4.3, which edited these files, are committed. | IMPLEMENTATION-PLAN T-4.4 Files owned | IMPLEMENTATION-PLAN T-4.4 Files owned (2026-12-28) |
| 2026-12-28 | T-4.4 also edits `src/popup/main.ts` (the status slot is mounted by `renderList`, not `main.ts`) and `test/e2e/skeleton.spec.ts` (finds the version by `#version`); the version footer drops `role="status"`, so the status slot is the popup's only `role=status` live region. | The slot needs `role=status` (plan T-4.4, §13), and the footer's role made screen readers read the version on every open (T-4.1 review nit). No running task owns these files. | IMPLEMENTATION-PLAN T-4.4 Files owned; T-1.2 note if it names the footer role | IMPLEMENTATION-PLAN T-4.4 Files owned and step 2; T-1.2 and ARCHITECTURE §13 no change needed (2026-12-28) |
| 2026-12-28 | A test-writer adds an e2e case to `test/e2e/switcher.spec.ts` (T-4.3's file): the R-2 in-page switcher stays open, the SW is stopped (CDP `ServiceWorker.stopWorker` or equivalent), then a pick is made and must still apply. If it fails, the fix goes to `src/sw/commands.ts` / `src/page/switcher.ts` before M5 closes. | User asked for it at the M4 review; hand-testing can't reliably make the SW stop while the switcher waits (T-4.3 review nit 7). No running task owns the file. | none expected (test only; a code fix would need a §6.3 note) | no change needed |
| 2026-12-28 | T-5.2 may add viewer strings to `src/shared/copy.ts` (additions only). | CLAUDE.md puts user-facing strings in copy.ts; T-5.2's Files owned don't list it, and no other running task edits it. | IMPLEMENTATION-PLAN T-5.2 Files owned | IMPLEMENTATION-PLAN T-5.2 Files owned (2026-12-28) |
| 2026-12-28 | T-5.2 adds `test/unit/viewer/viewer.test.ts` and `test/unit/popup/noteRow.test.ts`, and one CSS rule (`.thumb-link`) in `src/popup/popup.html` so the thumbnail's focus ring is visible. | docs/internal coding-guidelines T0 needs unit tests for new behaviour; the plan's Files owned list only the e2e. | IMPLEMENTATION-PLAN T-5.2 Files owned | IMPLEMENTATION-PLAN T-5.2 Files owned (2026-12-28) |
| 2026-12-28 | T-5.1 also edits `src/sw/save.ts`: exports `activeNotebook`, `announceSaved` and `reportFailure` (no logic change; `showToast` stays private, unused outside save.ts) so `sw/screenshot.ts` reuses them. | Avoids copying ~40 lines of the save-text slice (coding-guidelines G5); no running task owns save.ts. Raised by fs-5-1. | IMPLEMENTATION-PLAN T-5.1 Files owned; T-6.2 Depends on and Parallel-safe (2026-12-28) |
| 2026-12-28 | R-2 in-page switcher: while `sw/commands.ts` waits on the in-page switcher, it calls a cheap extension API (e.g. `chrome.runtime.getPlatformInfo`) every ~20 s to reset Chrome's idle timer, and the in-page switcher closes itself silently after ~4 min with no pick (constants in `shared/constants.ts`). Pages still never message the SW. Known limit: a forced SW stop (crash, update) while it's open loses the pick; the forced-stop e2e stays `test.fail()` and documents this. | The e2e showed the pick is lost when the SW stops while waiting; letting the page message the SW would break §7.3/§13. Decided by the user. | ARCHITECTURE §6.3 Quick switcher, §18 R-2; IMPLEMENTATION-PLAN T-4.3 (or a follow-up note) | ARCHITECTURE §6.3 Quick switcher, §18 R-2; IMPLEMENTATION-PLAN T-4.3 follow-up bullet (2026-12-28) |
| 2026-12-28 | T-6.1 also edits `src/shared/messages.ts` (type-only): `OffscreenRequest`/`OffscreenReply` live there so `sw/offscreenHost.ts` and `offscreen/main.ts` share one definition. | ESLint layer rules forbid sw↔offscreen imports; duplicated types would drift (coding-guidelines G5). Raised by rv-6-1. | IMPLEMENTATION-PLAN T-6.1 Files owned | pending |
| 2026-12-28 | `classify()` (T-7.2) is called only on errors, so its result has no `success` variant. It returns `transient` / `permanent` / `pause` / `recreate` / `revisionConflict`, and takes a `step` (`docInsert` \| `imageShare` \| `other`) plus a `rebuilds` count. A too-large insert maps to `google-doc-too-big`. | §10.2 needs the step to tell apart an insert's FAILED_PRECONDITION from a 403 on image sharing, and to cap revision rebuilds at 3. Raised by bd-7-2; rv-7-2 found no doc contradiction. | IMPLEMENTATION-PLAN T-7.2 step 1; ARCHITECTURE §5 sequence and §15.1 `classify` | pending |
| 2026-12-28 | T-7.3 also owns `test/unit/sw/google/docModel.ts`, a small fake Doc that applies the built requests, used by the buildAppend/buildRemove table tests. T-7.6's integration tests must also run buildAppend/buildRemove end to end against `googleFake` to catch any gap between the two models. `DocEndState.contentWidthPt` is required, so callers (T-7.5/T-7.6) must pass the Doc's content width. | §15.1 wants pure table tests; googleFake's request applier is reachable only through fetch. Raised by rv-7-3. | IMPLEMENTATION-PLAN T-7.3 Files owned, T-7.6 steps | pending |
| 2026-12-28 | Google errors carry two fields: `reason` (Drive's `errors[0].reason`) and `apiStatus` (top-level `error.status`). Docs API errors have no `errors[]`, so the classifier keys Docs replies on `apiStatus`: 400 FAILED_PRECONDITION on an insert → too large, and 403 PERMISSION_DENIED with no reason → recreate. The exception is a message about insufficient authentication scopes, which → global pause, reconnect. `classify.ts` keeps structural copies of `GoogleError`/`NetworkError`, because the pure-module lint rule bans importing `sw/google/client.ts`; its tests use the real classes. | §7.4/§10.2 assume `errors[0].reason`, but Docs replies carry only `error.status` (R-22/R-23). Raised by rv-7-1/rv-7-2 reviews. | ARCHITECTURE §7.4, §10.1, §10.2 | pending |

## Deviations from docs
Anything built differently from PRD.md or ARCHITECTURE.md, and why. Each one needs the user's approval. Pre-approved §18 fallbacks go under Spike results, not here; a fallback that changes what a doc says also gets a Decisions row.

| Date | Deviation | Doc and section | Why | Approved? | Carried to docs |
|---|---|---|---|---|---|
| — | — | — | — | — | — |

## Next up
1. User reviews M5, then M6: T-6.1 — Offscreen document and clipboard.
2. Manual check for the M5 review: screenshot crop at 125/150/200% display scaling (§13, §15.4); e2e covers page zoom only.
3. Known small gaps, not blocking: on a Chrome network-error page under an http URL the switcher hotkey does nothing (no "!"); if the last visible row leaves the list while focused, focus drops to <body>; in-page switcher name errors show as a toast, not inline; screenshot's silent cancel on navigation relies on Chrome's error wording (a change shows "!" instead; safe direction); a forced SW stop while the in-page switcher is open loses the pick (accepted).
4. E2E is load-sensitive when several agents run full suites at once: teammates run only their own specs, and the lead runs the full suite.
