# Architecture — eazy-notes

How eazy-notes is built and why. Product behaviour lives in [PRD.md](PRD.md) and is referenced by ID (M-nn). Source IDs in brackets (FR-n, NFR-n, P-n, D-n) are labels from the original requirements, kept for traceability; everything they stood for is in PRD.md and this document.

---

## 1. Overview

eazy-notes is a single Chrome extension (Manifest V3) with **no server**. Everything runs inside the user's browser: a background service worker owns all data and all logic, small scripts are injected into a page only when the user presses a shortcut or uses right-click, and extension pages (popup, welcome, image viewer, offscreen document) provide the UI and the few browser features a service worker can't use (clipboard, blob URLs). Notes are written to IndexedDB first; a durable, ordered sync queue then copies them one way into the user's own Google Docs through the Drive v3 and Docs v1 REST APIs, authenticated with Chrome's built-in Google sign-in. The only things ever deployed are the extension zip (to the Chrome Web Store) and a static privacy-policy page (GitHub Pages).

```mermaid
flowchart TB
    user([User: hotkey / right-click / toolbar icon])

    subgraph ext[Chrome extension — one package]
        SW["Service worker (SW)<br/>commands · save pipeline · notebooks<br/>sync engine · Google client · badge · alerts<br/><b>the only writer of data</b>"]
        PAGE["Page scripts (injected on demand)<br/>probe · capture (Turndown) · ui (toast, screenshot layer)"]
        OFF["Offscreen document<br/>clipboard read/write · export zip · blob URLs"]
        POP["Popup<br/>note list · notebook picker · settings<br/>permission request · confirm"]
        WEL["Welcome page"]
        VIEW["Image viewer"]
        IDB[("IndexedDB 'eazy-notes'<br/>notebooks · notes · thumbs · images<br/>queue · pendingDriveFiles")]
        CS[("chrome.storage<br/>local: settings, Google state, caches<br/>session: short-lived intents")]
    end

    subgraph google[Google — the user's own account]
        ID["Chrome identity<br/>(getAuthToken, drive.file)"]
        DRIVE["Drive API v3"]
        DOCS["Docs API v1"]
    end

    user --> SW
    user --> POP
    SW -- "scripting.executeScript (activeTab)" --> PAGE
    SW -- "runtime messages" --> OFF
    POP & WEL & VIEW -- "typed runtime messages" --> SW
    SW -- "BroadcastChannel 'db'" --> POP & WEL
    SW -- read/write --> IDB
    SW -- read/write --> CS
    POP & WEL & VIEW & OFF -. read only .-> IDB
    SW --> ID
    SW -- "fetch (25 s timeout, rate-limited)" --> DRIVE & DOCS
    SW -- "chrome.notifications" --> user
```

---

## 2. Architecture drivers

The PRD requirements and constraints that shape the design. Everything in later sections traces back to one of these.

| PRD ID / rule | What it implies technically |
|---|---|
| "No eazy-notes servers or accounts", "Note content leaves the browser only to the user's own Google Drive/Docs" (NFR-4) | No backend at all. All logic is client-side. Google APIs are called directly from the extension with the user's token. No analytics SDK, no error-reporting service. |
| Product is a Chrome add-on; Chrome current + previous stable only (NFR-9) | Manifest V3. Background code is a service worker that Chrome kills after ~30 s idle, so **no in-memory state may be relied on between events** (P-11). We may use any API available in Chrome ≥ previous stable. |
| "No access to any website until the user presses a shortcut or uses right-click" (NFR-3) | No content scripts, no host permissions. Page code is injected per gesture via `activeTab` + `scripting`. The SW can never show a page toast on its own, which forces system notifications for sync alerts (M-53). |
| M-41, "A save is never lost … two tabs … crash or restart" (NFR-5) | Local-first write in a single IndexedDB transaction (note + queue op). One writer (the SW) so concurrent saves serialise. Queue persisted, not in memory. Every sync step idempotent or checked. |
| "Order: notes reach each Doc in the order they were saved" (FR-32) | One global FIFO queue keyed by an auto-increment `seq`; only the head runs. |
| "Giving up on a note" (8 tries / 24 h, offline doesn't count) (D-22) | Per-op `attempts`, `kills`, `firstTriedAt`; an error classifier that distinguishes offline from other failures. Retries scheduled with `chrome.alarms` so they survive SW death and browser restarts. |
| M-19 move, M-41 retry without duplicates (P-13, P-14) | The note's text in the Doc must be findable later even after the user edits the Doc: **named ranges** (`en_<noteId>_<seq>`) written in the same `batchUpdate` as the text. |
| M-39, M-40 (content only, plain text, images in order) | A pure function computes the exact `batchUpdate` requests from the Doc's current end state. Images need a temporarily public Drive URL, because Docs can only fetch an image it can open without signing in (P-9). |
| "A screenshot … is always deleted afterwards, including after a crash" (NFR-12) | Pre-generated Drive file IDs recorded in `pendingDriveFiles` *before* upload; cleanup runs at the start of every sync run and before disconnect. |
| M-36 (only files the add-on creates) | OAuth scope `drive.file` only. Consequence: the add-on can't see Docs the user creates by hand (P-16), so a hand-made Doc with a notebook's name is ignored and a second Doc with that name can appear; discovery uses `appProperties` and names. |
| M-43, "Different Google account in Chrome" (P-17) | Store the connected account's `permissionId`; compare on startup, on sign-in change and once per sync run; mismatch = global pause. |
| Speed: toast < 0.2 s (< 0.3 s fallback); popup < 0.3 s with 5,000 text notes + 500 images (NFR-1, NFR-6, D-28) | SW bundle kept small (≤ 150 KB, no Turndown, no zip code) to keep cold-start fast. Image bytes stored apart from note rows; the popup reads rows + thumbnails only and renders 100 rows at a time. |
| M-06 / M-07 / M-08 copy fallback, "clipboard read only when the user presses the shortcut" | An offscreen document does all clipboard I/O (a SW has no DOM). `clipboardRead` is an *optional* permission requested from a click in the popup. |
| M-12 exact crop at any scaling/zoom | `captureVisibleTab` + crop computed from `bitmap.width / innerWidth`, done in the SW with `OffscreenCanvas`. |
| M-18 quick switcher works on every page, including `chrome://` and PDFs (D-21) | The switcher is the extension popup in a compact view, opened with `chrome.action.openPopup()`, not UI drawn inside the page (an in-page switcher only as the R-2 fallback on scriptable pages, `page/switcher.ts`). |
| M-34 export as one zip | Zip built in the offscreen document (needs `URL.createObjectURL`), downloaded with `chrome.downloads`. |
| M-53 sync alerts | `chrome.notifications` + action badge + `pendingAlerts` read by the next save toast. |
| "Uninstalling deletes local notes", "Updates convert old data" (NFR-13) | Versioned IndexedDB schema with forward migrations, and a `settingsVersion` for `chrome.storage.local`, tested against fixtures from the previous version. |
| "Doesn't break pages" (NFR-8), strict-CSP and Trusted-Types pages | Toast and screenshot layer in a closed Shadow DOM, built with `createElement`/`textContent`, styles via `adoptedStyleSheets`, removed completely on close. |
| "No remote code" (NFR-10, Web Store policy) | Every dependency bundled at build time. No CDN, no `eval`, no remote config. |
| Accessibility (NFR-7) | Plain semantic HTML in the popup, ARIA combobox pattern for the notebook picker, `role=status` toast. |
| An AI coding agent builds it | Popular, well-documented tools; strict TypeScript; pure functions for every tricky rule so they can be table-tested; a Google fake so sync is testable offline. |
| Later items: FR-38 AI cleanup, FR-40 local edit, FR-41 filter by site/tag, FR-42 auto rules, FR-43 real formatting | Don't block: `markdown` is already stored per note (FR-43 can build Docs styling from it); the note row is extensible via schema migration; the message protocol is a typed union that grows by adding members. Nothing is built for them now. |

---

## 3. Tech stack

Pin every package to an exact version in `package.json` (no `^`/`~`); commit `package-lock.json`. Versions are the latest stable at scaffold time unless a minimum is stated.

| Layer | Choice | Version | Why |
|---|---|---|---|
| Platform | Chrome extension, Manifest V3 | `minimum_chrome_version` = previous stable at release (≥ 127, for `action.openPopup`, `runtime.getContexts`, offscreen) | The only platform in scope; MV3 is the only format the Web Store accepts. |
| Language | TypeScript, `strict: true`, `noUncheckedIndexedAccess: true` | 5.x | Seven execution contexts exchange messages; types catch protocol mismatches at compile time. |
| Chrome typings | `@types/chrome` | latest | Typed Chrome APIs. |
| UI | Plain DOM + small view functions, no framework | — | A handful of small views; a framework adds bundle weight and conventions an extension popup doesn't need, and plain DOM keeps the popup under 300 ms (NFR-6). |
| Bundler | esbuild (one script, `scripts/build.ts`) | 0.x latest | Fast, zero-config, multiple entry points, handles TS. |
| Type check | `tsc --noEmit` | — | esbuild strips types without checking them. |
| Lint | ESLint + typescript-eslint (`recommended-type-checked`, plus `no-floating-promises`, `no-misused-promises`) | latest | An un-awaited promise in the SW can be cut off when Chrome kills the worker, which is exactly how saves get lost. |
| Format | Prettier | latest | Consistent diffs for an agent-written codebase. |
| Local database | IndexedDB via **`idb`** (promise wrapper) | 8.x | Unlimited size, Blobs, multi-store atomic transactions (note + queue op in one), indexes. `idb` is ~1 KB and removes callback/transaction-lifetime bugs. |
| Small key-value state | `chrome.storage.local` / `chrome.storage.session` | — | Settings and Google state readable from any context; `session` is cleared on browser restart, right for short-lived intents. |
| HTML → Markdown | **Turndown** + **turndown-plugin-gfm** | latest | Keeps code, lists, headings, links, bold/italic (M-03). ~30 KB; bundled into the page script only. |
| Zip | **fflate** (`zipSync`, level 0 = store only) | latest | Small, widely used, correct CRC32/headers; bundled into the offscreen script only (M-34). |
| IDs | ULID, in-house `shared/ulid.ts` (~20 lines, `crypto.getRandomValues`) | — | Time-sortable, unique across tabs; not worth a dependency. |
| Hashing | Web Crypto `crypto.subtle.digest('SHA-256')` | — | `contentHash` and `lastFallbackHash`; built in. |
| Auth | `chrome.identity.getAuthToken` + manifest `oauth2` (`drive.file`) | — | Chrome holds and refreshes the token; we never store it (D-3). |
| Google APIs | Drive v3 + Docs v1 over `fetch` (no Google client library) | — | `gapi`/`googleapis` are remote-loaded or Node-only; plain REST is a few typed functions. |
| Notifications | `chrome.notifications` (type `basic`) | — | Sync alerts without page access (M-53, D-24). |
| Scheduling | `chrome.alarms` | — | Survives SW death and browser restart (P-11). |
| Unit / integration tests | **Vitest** + **fake-indexeddb** + in-house Google fake | latest | Fast, TS-native; the Google fake makes the sync engine fully testable offline. |
| Accessibility checks | **@axe-core/playwright** | latest | Automated WCAG AA scan of popup views in e2e (NFR-7). |
| End-to-end tests | **Playwright** (Chromium, unpacked extension, persistent context) | latest | The only mainstream tool that loads an unpacked MV3 extension. |
| Node | Current Active LTS, pinned in `.nvmrc` | — | Build/test toolchain only; nothing runs on Node in production. |
| CI | GitHub Actions: `npm ci` → `check` → `test` → `e2e` → `build` | — | The repo and support channel (M-51) are on GitHub already. |
| Hosting (extension) | Chrome Web Store, manual upload of `dist/store.zip` | — | The only distribution channel in scope (M-50). |
| Hosting (privacy policy) | Cloudflare Workers static assets from `site/` (plain HTML, `wrangler.jsonc` at the root), built by Cloudflare on push to `main` | — | Free, on the developer's own domain: `https://eazy-notes.udbhavsai.com/` and `/privacy`; `udbhavsai.com` verified in Search Console as a Domain property (M-49). |
| File storage | Local: IndexedDB Blobs. Remote: the user's Drive (temporary screenshot copies only) | — | No storage service of our own (NFR-4). |
| Email | None | — | No accounts and no server; GitHub issues is the support channel (D-29): public, exposes no personal inbox, and pasted debug info (M-52) goes straight in. |

**Bundle budgets** (checked by `scripts/build.ts`, build fails if exceeded): `sw.js` ≤ 150 KB, `popup.js` ≤ 100 KB, `page/capture.js` ≤ 60 KB. Rationale: SW cold start is inside the 200 ms save budget.

---

## 4. Folder and layer structure

### 4.1 Project tree

```
eazy-notes/
├── CLAUDE.md                    agent house rules (auto-loaded from the root)
├── docs/
│   └── AI/                      build docs: PRD.md (product source of truth), Architecture, implementation plan, progress; CLAUDE.md here points to the root one
├── src/
│   ├── manifest.base.json       everything shared by both manifests
│   ├── manifest.dev.json        overlay: adds "key" (pins the extension ID for the OAuth client)
│   ├── manifest.store.json      overlay: no "key" (the Web Store rejects it)
│   ├── icons/                   icon-16/32/48/128.png (placeholders until T-9.4); the build copies them to icons/ in the output
│   ├── sw/                      service worker: the only writer
│   │   ├── index.ts             top-level listener registration ONLY (synchronous)
│   │   ├── install.ts           onInstalled: menu, DB open/migrate, Inbox, welcome tab
│   │   ├── menu.ts              right-click menu: "Save to eazy-notes" with a per-notebook submenu (M-02)
│   │   ├── commands.ts          routes hotkeys + context menu to the right pipeline
│   │   ├── messages.ts          handles typed messages from extension pages (sender check)
│   │   ├── save.ts              save pipeline (probe → decide → capture → write → toast)
│   │   ├── fallback.ts          copy fallback modes A/B + permission hand-off
│   │   ├── screenshot.ts        overlay → captureVisibleTab → crop → write
│   │   ├── notebooks.ts         create/rename/delete/setActive/move/delete note/undo
│   │   ├── listSnapshot.ts      keeps the `listSnapshot` session key fresh (§5.4)
│   │   ├── restricted.ts        which URLs can't be scripted
│   │   ├── badge.ts             action badge ✓ / ! with timers
│   │   ├── alerts.ts            chrome.notifications + pendingAlerts
│   │   ├── offscreenHost.ts     ensureOffscreen() + request/response to offscreen
│   │   ├── sync/
│   │   │   ├── runner.ts        queue loop (single-flight), scheduling, limits
│   │   │   ├── classify.ts      PURE: Google/network error → error class
│   │   │   └── ops.ts           append / move / rename op implementations
│   │   └── google/
│   │       ├── client.ts        fetch wrapper: token, timeout, rate limit, error parsing
│   │       ├── auth.ts          connect / disconnect / account check / revoke
│   │       ├── drive.ts         folder + Doc discovery, upload, share, delete, rename
│   │       ├── docs.ts          get state, batchUpdate, named ranges
│   │       ├── buildAppend.ts   PURE: Doc end state + content → batchUpdate requests
│   │       ├── buildRemove.ts   PURE: named range + Doc body → delete requests
│   │       └── rateLimit.ts     token buckets (writes, reads)
│   ├── page/                    injected into web pages; must be tiny and self-contained
│   │   ├── probe.ts             selection/focus/password facts for one frame
│   │   ├── capture.ts           selection → {plain, markdown} (Turndown); copy() for fallback A
│   │   ├── ui.ts                toast + screenshot layer (Shadow DOM)
│   │   └── switcher.ts          in-page quick switcher, R-2 fallback only (Shadow DOM)
│   ├── offscreen/
│   │   ├── offscreen.html
│   │   ├── main.ts              message router + 60 s idle self-close
│   │   ├── clipboard.ts         read/write via execCommand on a hidden textarea
│   │   └── export.ts            fflate zip (one .md per notebook + images, or the .docx files) + blob URL lifecycle
│   ├── popup/
│   │   ├── popup.html
│   │   ├── main.ts              reads popupIntent, picks the view, wires BroadcastChannel
│   │   ├── views/               list.ts settings.ts grant.ts confirm.ts
│   │   └── components/          notebookPicker.ts ({current?, mode, onPick, onCreate}) header.ts noteRow.ts statusSlot.ts choiceDialog.ts downloadDialog.ts icons.ts exportSection.ts googleSection.ts fallbackSwitch.ts
│   ├── welcome/                 welcome.html welcome.ts (reuses popup/components)
│   ├── viewer/                  viewer.html?note=<id>, viewer.ts (reads the image Blob itself)
│   └── shared/                  code usable by any context
│       ├── db.ts                schema, migrations, typed read helpers (any context)
│       ├── db.write.ts          write helpers (imported by sw/ only; lint-enforced)
│       ├── storage.ts           typed chrome.storage keys and accessors
│       ├── messages.ts          the message union + request() helper + OffscreenRequest/OffscreenReply (shared by sw/offscreenHost.ts and offscreen/main.ts, since the layers can't import each other)
│       ├── types.ts             Notebook, Note, QueueOp, AppError …
│       ├── errors.ts            error codes + AppError
│       ├── copy.ts              PURE: every user-facing string
│       ├── names.ts             PURE: notebook name rules, safe and unique file names
│       ├── markdown.ts          PURE: note → Markdown (export files, Copy as Markdown)
│       ├── sanitize.ts          PURE: text sanitiser for Docs
│       ├── crop.ts              PURE: crop rectangle math
│       ├── ulid.ts  hash.ts  time.ts
│       └── constants.ts         limits, timeouts, budgets (named, no magic numbers)
├── test/
│   ├── unit/                    mirrors src/ (e.g. test/unit/sw/sync/classify.test.ts)
│   ├── integration/             runner + ops against fake-indexeddb + googleFake
│   ├── e2e/                     Playwright specs + local fixture pages
│   ├── fakes/googleFake.ts      in-memory Drive + Docs
│   └── fixtures/                previous-version DB snapshots, HTML selections, images
├── site/                        home page + privacy policy (plain HTML, served by Cloudflare)
├── scripts/                     build.ts (bundles, manifests, icon copy, budgets), zip.ts (store package)
├── .github/workflows/ci.yml
├── .nvmrc  package.json  package-lock.json  tsconfig.json  eslint.config.js  .prettierrc
└── dist/                        build output (git-ignored): dev/, store/, store.zip
```

### 4.2 Layers

There are two stacks: the **service worker stack** (all behaviour) and the **page stack** (UI). They meet only through typed messages and the read-only database.

```mermaid
flowchart TB
    subgraph SWstack[Service worker]
        E["1 · Entry<br/>sw/index.ts, commands.ts, messages.ts"]
        S["2 · Services<br/>save, fallback, screenshot, notebooks, sync/runner, sync/ops, alerts"]
        A["3 · Adapters<br/>shared/db.ts writes, shared/storage.ts, google/*, offscreenHost, badge, scripting"]
        P1["Pure core<br/>classify, buildAppend, buildRemove, names, sanitize, crop, copy"]
    end
    subgraph UIstack[Extension pages]
        V["Views + components<br/>popup/views, popup/components, welcome, viewer"]
        R["Read model<br/>shared/db.ts read helpers, shared/storage.ts"]
        M["Messaging<br/>shared/messages.ts request()"]
    end
    subgraph Injected[Page scripts]
        PG["probe / capture / ui<br/>(no imports from sw/ or popup/)"]
    end
    E --> S --> A
    S --> P1
    A --> P1
    V --> R
    V --> M
    M -- runtime message --> E
    A -- executeScript --> PG
```

| Layer | Belongs here | Must NOT go here |
|---|---|---|
| **Entry** (`sw/index.ts`, `commands.ts`, `messages.ts`) | Registering listeners synchronously at top level; validating message shape and sender; calling one service function; turning thrown `AppError`s into the reply shape. | Business rules, DB access, Google calls, `await` before listener registration. |
| **Services** (`sw/*.ts`, `sw/sync/runner.ts`, `ops.ts`) | The rules of the product: what a save does, how a move works, queue ordering and limits, when to alert. | Raw `fetch`, raw IndexedDB requests, DOM access, user-facing string literals (use `shared/copy.ts`). |
| **Adapters** (`shared/db.ts` writes, `google/*`, `offscreenHost.ts`, `badge.ts`) | One thin, typed function per external operation (one IDB transaction, one Google endpoint, one Chrome API call). Timeouts, rate limit, error parsing into typed errors. | Product decisions (e.g. "if Doc missing, recreate" is a service decision; the adapter just reports `notFound`). |
| **Pure core** | Deterministic functions with no `chrome.*`, no I/O, no `Date.now()` (time is a parameter). | Anything with side effects. |
| **Views / components** (popup, welcome, viewer) | Rendering from the read model, handling input, sending messages, showing reply errors. | **Any write** to IndexedDB or `chrome.storage.local` (exceptions: `listFilter` UI preference), any Google call, any business rule duplicated from services. |
| **Read model** (`shared/db.ts` read helpers) | Typed queries: notes by notebook, counts, thumbnails, image Blob. | Write helpers are exported from a separate entry (`shared/db.write.ts`) that only `sw/` may import. |
| **Page scripts** (`page/*`) | Reading selection/focus, building Markdown, toast, screenshot layer and the fallback quick switcher. Self-contained functions passed to `executeScript`, except `capture`, which is injected as the file `page/capture.js` and then called through its global (§6.1 step 5). | Imports from `sw/`, `popup/`, or `shared/db*`; `innerHTML`; storing anything; touching the clipboard except `capture.copy()` in fallback A; any listener left behind after the job. |
| **Offscreen** | Clipboard I/O, zip building, blob URL lifecycle. | Writes to IndexedDB (it reads notes/images for export only), Google calls, retaining clipboard contents beyond one request. |

### 4.3 Dependency rules (enforced by ESLint `no-restricted-imports`)

- `sw/**` may import `shared/**`. Nothing outside `sw/` imports `sw/**`.
- `popup/**`, `welcome/**`, `viewer/**` may import `shared/**` (except `shared/db.write.ts`) and `popup/components/**`.
- `page/**` may import only npm packages (Turndown) and `page/**`. It is bundled separately per script.
- `offscreen/**` may import `shared/**` (except `shared/db.write.ts`) and fflate.
- Other `shared/**` modules may not import `shared/db.write.ts`, so no shared module can carry write helpers into a page bundle.
- Pure modules (`classify`, `buildAppend`, `buildRemove`, `names`, `sanitize`, `crop`, `copy`) import nothing that touches `chrome`, `fetch`, `indexedDB` or the clock.
- Services receive their adapters as parameters where tests need fakes (`runner({db, google, now, sleep})`), otherwise import them directly. No DI framework.

### 4.4 Naming conventions

- Folders: lowercase, one word where possible (`sw`, `sync`, `google`).
- Files: `camelCase.ts`; one main export per file named like the file (`buildAppend.ts` exports `buildAppend`).
- Tests: same path under `test/unit/` with `.test.ts`; e2e specs `test/e2e/<flow>.spec.ts`.
- Types: `PascalCase` (`Note`, `QueueOp`); string unions for enums (`'pending' | 'synced' | 'failed'`), no TS `enum`.
- Message types: `camelCase` verbs (`moveNote`, `retryNote`).
- Storage keys: `camelCase` constants defined once in `shared/storage.ts`.
- Constants: `UPPER_SNAKE_CASE` in `shared/constants.ts` (`SAVE_TOAST_MS`, `SYNC_MAX_ATTEMPTS`).
- Entity and screen names match PRD.md exactly: notebook, note, Inbox, active notebook, quick switcher; code view names map as Popup – note list = `list`, Popup – notebook picker = `notebookPicker`, Popup – settings = `settings`, Popup – permission request = `grant`, Popup – confirm = `confirm`, Image viewer = `viewer`, Screenshot layer = `overlay` in `page/ui.ts`.

---

## 5. Data models

### 5.1 Where data lives

| Store | Lifetime | Who writes | Purpose |
|---|---|---|---|
| IndexedDB `eazy-notes` | Until uninstall | SW only | Notebooks, notes, images, sync queue, cleanup list |
| `chrome.storage.local` | Until uninstall | SW (popup: `listFilter` only) | Settings, Google state, Doc cache, alerts, notices, error log |
| `chrome.storage.session` | Until browser restart | SW, popup (`popupIntent` clear only; it reads `listSnapshot` but never writes it) | Short-lived hand-offs between hotkey and popup; the popup's first-page snapshot |
| Service worker local variable | One fallback-A save | SW | Previous clipboard text during fallback A only; never stored or logged |

### 5.2 IndexedDB `eazy-notes` (schema version 1)

#### `notebooks` — key `id`

| Field | Type | Req. | Default | Constraint / rule |
|---|---|---|---|---|
| `id` | string | yes | ULID; Inbox = `'inbox'` | Fixed Inbox ID makes "can't rename or delete Inbox" (M-15) a one-line check in the SW. |
| `name` | string | yes | — | 1–60 UTF-16 code units after trim, no leading/trailing whitespace (Key rules: notebook names). Validated by `shared/names.ts`. |
| `nameKey` | string | yes | `name.normalize('NFC').toLocaleLowerCase('und')` | **Unique index `byNameKey`**: enforces case-insensitive uniqueness (Key rules) at the DB level, so two concurrent creates can't both succeed. |
| `docId` | string | no | — | The notebook's Google Doc. Absent until its first synced note (M-37). Cleared if the Doc is found trashed (M-46). |
| `createdAt` | number (epoch ms) | yes | now | |
| `lastUsedAt` | number (epoch ms) | yes | now | Updated on setActive and on save. Sorts the quick switcher most-recent first (M-18). |

Indexes: `byNameKey` (unique). The notebook list is small; it's loaded whole.

#### `notes` — key `id`

| Field | Type | Req. | Default | Constraint / rule |
|---|---|---|---|---|
| `id` | string (ULID) | yes | — | Generated in the SW. |
| `notebookId` | string | yes | active notebook | FK → `notebooks.id`. Single FK: **every note belongs to exactly one notebook** (Key rules). On notebook delete, rewritten to `'inbox'` (M-21). |
| `type` | `'text' \| 'image'` | yes | — | |
| `plain` | string | yes | — | Text note: the sanitised plain text (what goes to the Doc, M-39). Image note: `''`. Never empty/whitespace for text (M-05). |
| `markdown` | string | no | — | Present only when the selection was read directly (M-03); used by export (M-34) and by FR-43 later. |
| `title` | string | yes | `''` | Page title at save time (M-10). |
| `url` | string | yes | `''` | Page URL at save time (M-10). Opened only if `http:`, `https:`, `file:` (M-25). |
| `createdAt` | number (epoch ms) | yes | now | Sort key for the list (M-24) and export order (M-34). |
| `imageWidthCss` | number | image only | — | Crop width in CSS px; sets the inserted image size in the Doc (M-40). |
| `sync` | `'pending' \| 'synced' \| 'failed'` | yes | `'pending'` | Drives ⏳ / ✓ / ⚠ (M-42) and the "Didn't sync" filter (M-28). |
| `syncReason` | `SyncReason` code | no | — | Set with `'failed'`; mapped to text by `copy.ts` (M-44). |
| `docId` | string | no | — | The Doc the note was **last written to**. Used by a later move to remove it (M-19). Cleared, with `rangeName` and `contentHash`, when its notebook is deleted (Key rules: deleting a notebook), because that Doc is never touched again and a later move only appends. |
| `rangeName` | string | no | — | `en_<noteId>_<seq>` of the successful write (P-13). Used only by a later move to find and remove the note's text. |
| `contentHash` | string (hex SHA-256) | no | — | Hash of exactly what was written; a move removes the old text only if it still matches (Key rules: moving a note the user edited). |
| `deletedAt` | number | no | — | Soft delete for the 5 s undo window (M-26). Rows with `deletedAt` are hidden everywhere. |
| `deletedOp` | `QueueOp` | no | — | The queued op removed at delete time (only if it isn't `running`; a running op may still reach the Doc), restored on undo with its original `seq`. Keeps order, and nothing behind it waits on the undo window. |

Indexes: `byNotebookCreated` `[notebookId, createdAt]` (active-notebook list, export per notebook), `byCreated` (`createdAt`, All notebooks list).

#### `thumbs` — key `noteId`

| Field | Type | Req. | Rule |
|---|---|---|---|
| `noteId` | string | yes | FK → `notes.id`, 1:1 for image notes |
| `blob` | Blob (PNG, longest side ~240 px) | yes | Loaded by the popup list on demand (M-14, NFR-6) |

#### `images` — key `noteId`

| Field | Type | Req. | Rule |
|---|---|---|---|
| `noteId` | string | yes | FK → `notes.id`, 1:1 for image notes |
| `blob` | Blob (PNG, exact crop, unchanged) | yes | Never loaded by the list. Read by the Image viewer, export and image sync only (M-12, M-14). Separate store so 500 images don't slow the popup (P-22). |

#### `queue` — key `seq` (auto-increment)

| Field | Type | Req. | Default | Rule |
|---|---|---|---|---|
| `seq` | number | yes | auto | Global order. **Only the lowest non-failed `seq` runs** → save order per Doc (FR-32). Undo re-inserts with the original `seq` (explicit key). |
| `kind` | `'append' \| 'move' \| 'rename'` | yes | — | The only three changes that reach Docs (Key rules: one-way sync). |
| `noteId` | string | append/move | — | `append` stores no target notebook: it reads `note.notebookId` when it runs, so a move of an unsynced note needs no queue rewrite (Key rules). `move` stores no source: it reads `note.docId`. A `move` is two Doc writes in the same FIFO: remove from `note.docId` (skipped if absent), then append to the current notebook's Doc. |
| `notebookId` | string | rename | — | |
| `status` | `'ready' \| 'running' \| 'waiting' \| 'failed'` | yes | `'ready'` | `running` is persisted **before** any network call, so a SW killed mid-op is detected on restart. |
| `attempts` | number | yes | 0 | Counts only attempts that weren't offline (D-22). Limit 8. |
| `kills` | number | yes | 0 | Times the SW died while this op was `running`. Limit 5. |
| `firstTriedAt` | number | no | — | Set on the first non-offline attempt. 24 h limit measured from here (D-22). |
| `nextAt` | number | yes | 0 | Earliest next attempt (backoff). |
| `lastReason` | string | no | — | Last error code, for debug info. |

#### `pendingDriveFiles` — key `fileId`

| Field | Type | Req. | Rule |
|---|---|---|---|
| `fileId` | string | yes | Added **before** a screenshot upload; removed after the Drive file is deleted. Anything left here is deleted at the next sync run (NFR-12). |
| `createdAt` | number | yes | For debug info only. |

### 5.3 `chrome.storage.local`

| Key | Type | Purpose / rule |
|---|---|---|
| `settingsVersion` | number | Migration marker (NFR-13). |
| `activeNotebookId` | string | Active notebook (M-17). Checked on every save; missing → `'inbox'` (Key rules). |
| `listFilter` | `'active' \| 'all' \| 'unsynced' \| 'nb:<notebookId>'` | Popup list filter (M-28): the active notebook, All notebooks, Not synced (pending or failed), or one named notebook. A stored legacy `'failed'` reads as `'unsynced'`; an `nb:` id that no longer exists reads as `'active'`. The only key the popup writes. |
| `google` | `{status: 'disconnected'\|'connecting'\|'connected'\|'reconnect', email?, permissionId?, folderId?, screenshotsFolderId?, wrongAccountEmail?, pausedReason?: 'driveFull'}` | Connection state (M-29, M-33, M-43). `permissionId` detects a different Chrome account (P-17). |
| `docCache` | `Record<notebookId, {docId, revisionId, endIndex, endsEmpty}>` | Avoids reading the whole Doc on every append. Invalidated by revision mismatch. |
| `driveSync` | boolean | The popup's Google Drive sync switch (M-54); missing means on. `false` pauses the runner (`mayRun()` needs connected and `driveSync !== false`), hides the not-connected "!", greys out the Docs/Drive buttons and the Docs download, and gives save toasts the "saved on this computer" sentence. Written only by the SW, through the `setDriveSync` message; turning it on kicks sync. |
| `pendingAlerts` | `{syncFailed?: number, driveFull?: true}` | Second line on the next save toast; cleared after shown (M-53). |
| `notices` | `{id, kind, notebookId?, at}[]` | One-time banners, dismissible: Doc recreated (M-46), Doc almost full (M-47), organisation blocks sharing. Max 20. The runner adds the `sharingBlocked` notice, once per notebook, when an op ends as `google-sharing-blocked`. The popup may not write this key (it writes only `listFilter`), so it dismisses a banner with the `dismissNotice` message (§7.3). |
| `errorLog` | `{at, opKind, errorClass, code}[]` | Last 20 sync errors for "Copy debug info" (M-52). Never content, titles, URLs or tokens. |
| `fallbackEnabled` | boolean | Mirrors whether the user turned on the copy fallback switch; truth is `permissions.contains`. Only the SW writes it: `true` on `permissions.onAdded`, `false` on `permissions.onRemoved` (the popup can't, because Chrome's prompt closes it). Off means a fallback hotkey shows "Can't read the selection here…" with no prompt and no clipboard read. |

### 5.4 `chrome.storage.session`

| Key | Type | Purpose |
|---|---|---|
| `popupIntent` | `{view: 'switcher' \| 'grant', at}` | Tells the popup which view to open after a hotkey. Valid 2 s (switcher) / 60 s (grant). |
| `pendingSave` | `{tabId, frameId, mode: 'A' \| 'B', at}` | Save to finish after the clipboard permission is granted (M-08). Valid 60 s. |
| `lastFallbackHash` | string | SHA-256 of the last fallback-saved text: refuses a repeat save (M-09). |
| `pendingExports` | `{[downloadId]: {url, all, uninstall?: true}}` | Downloads in progress (local copy or Google Docs copy): the blob URL to revoke, and `uninstall` when Settings → Remove asked to remove the add-on once the download completes (M-55), so a restarted SW can finish them (§6.3). |
| `notConnectedBadge` | `true` | The not-connected refresh set the global "!" (so it clears only its own). |
| `listSnapshot` | `{at, notebookId, notebookName, all: SnapshotNote[], notebook: SnapshotNote[]}` | A small copy of the newest `PAGE_SIZE` (100) live note rows overall (`all`) and in the active notebook (`notebook`), so the popup can paint before IndexedDB opens (§13). `SnapshotNote` has only the fields a row needs, text cut to one shared preview-length constant in `shared/constants.ts` (also used by `noteRow.ts`), no thumbnails. Written only by the SW (`src/sw/listSnapshot.ts`): at SW start and after `db` BroadcastChannel messages or `activeNotebookId` changes. Refreshes are debounced 300 ms with a 2 s max-wait and run one at a time (serialised). The popup only reads it, and uses it only when `notebookId` matches the stored active notebook, only for the `'active'` and `'all'` filters, and never during a search. It is a cache: IndexedDB stays the source of truth, and a missing or non-matching snapshot just means the popup uses the IndexedDB first-page path. |

### 5.5 Relationships

```mermaid
erDiagram
    NOTEBOOK ||--o{ NOTE : "contains (notebookId)"
    NOTE ||--o| IMAGE : "image notes only (noteId)"
    NOTE ||--o| THUMB : "image notes only (noteId)"
    NOTE ||--o{ QUEUE_OP : "append / move (noteId)"
    NOTEBOOK ||--o{ QUEUE_OP : "rename (notebookId)"
    NOTEBOOK ||--o| DOC_CACHE : "docCache[notebookId]"
    NOTEBOOK |o--o| GOOGLE_DOC : "docId (remote)"
    NOTE }o--o| GOOGLE_DOC : "docId + rangeName (remote)"
    PENDING_DRIVE_FILE }o--|| GOOGLE_DRIVE_FILE : "fileId (remote, temporary)"

    NOTEBOOK {
        string id PK
        string name
        string nameKey UK
        string docId
        number createdAt
        number lastUsedAt
    }
    NOTE {
        string id PK
        string notebookId FK
        string type
        string plain
        string markdown
        string title
        string url
        number createdAt
        number imageWidthCss
        string sync
        string syncReason
        string docId
        string rangeName
        string contentHash
        number deletedAt
    }
    IMAGE { string noteId PK
        blob blob }
    THUMB { string noteId PK
        blob blob }
    QUEUE_OP {
        number seq PK
        string kind
        string noteId FK
        string notebookId FK
        string status
        number attempts
        number kills
        number firstTriedAt
        number nextAt
    }
    PENDING_DRIVE_FILE { string fileId PK
        number createdAt }
```

| Cardinality | Rule enforced |
|---|---|
| One user, many notebooks | Single local profile; no user entity needed (PRD: one role). |
| Notebook 1 — 0..1 Doc | `notebooks.docId` single field: one notebook = one Doc (Key rules). |
| Notebook 1 — N notes; note → exactly 1 notebook | `notes.notebookId` required single FK. |
| Note 1 — 0..1 image/thumb | Same key `noteId`; written in the same transaction as the note. |
| Note 1 — 0..N queue ops over its life; at most 1 live append/move at a time | A move of an unsynced note changes `notebookId` only; a move of a synced note adds one `move`; an in-flight append re-checks the notebook after success. |

### 5.6 Migrations (NFR-13)

- IndexedDB version bumps run in `onupgradeneeded` as an ordered list `migrations[fromVersion]`; each step is idempotent and never deletes user data.
- `chrome.storage.local` migrations run in `onInstalled` on every reason, before the other install jobs, by `settingsVersion`. A fresh install only stamps `settingsVersion`, so a later update never runs old steps over current-format data.
- Every page sets `db.onversionchange = () => db.close()` so an open popup never blocks an upgrade.
- Each release adds a fixture snapshot of the previous version's DB to `test/fixtures/` and a test that migrates it.

---

## 6. Data flow: from a key press to the database and back

### 6.1 Representative flow: save selected text (M-01, M-03, M-05, M-10, M-22)

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant C as Chrome
    participant SW as Service worker
    participant PR as probe (every frame)
    participant CA as capture (chosen frame)
    participant DB as IndexedDB
    participant UI as ui (toast)
    participant PO as Popup (if open)
    participant SY as Sync runner

    U->>C: Ctrl+Shift+X
    C->>SW: commands.onCommand('save-selection', tab)  [activeTab granted]
    SW->>SW: restricted(tab.url)? → "!" badge, stop
    SW->>PR: executeScript(allFrames, probe)
    PR-->>SW: [{frameId, hasFocus, selLen, activeTag, isPassword, isCanvasLike, isPdf}]
    SW->>SW: decide(): capture | nothing-selected | fallback A | fallback B
    SW->>CA: executeScript(frameId, files: page/capture.js) then {func} → eazyNotesCapture()
    CA-->>SW: {plain, markdown}
    SW->>SW: validate: trimmed plain empty → "Nothing selected"
    SW->>DB: tx[notes, queue]: put note(sync=pending) + add QueueOp(append)
    DB-->>SW: committed
    SW->>UI: executeScript(ui.toast, "Added to React notes" or, offline, "Added to queue, waiting for internet connection for saving to React notes" [+ pendingAlerts line])
    UI-->>U: black toast, role=status, ~2 s
    SW-)PO: BroadcastChannel('db') {changed:[noteId]}
    PO->>DB: read note → render row with ⏳
    SW-)SY: kick() (not awaited by the save)
```

Step by step, with the layer each step belongs to:

1. **UI event** — Chrome delivers the command to `sw/index.ts` (Entry), which calls `save.saveSelection(tab)` (Service). There is no client-side state on the page; the page holds only the selection.
2. **Restricted check** — `restricted.ts` rejects `chrome:`, `chrome-extension:`, `chrome-untrusted:`, `chrome-search:`, `devtools:`, `edge:`, `about:`, `view-source:`, Web Store URLs and `file:` without access. Result: "!" badge for 2 s (Key rules: pages the add-on can't reach). Extensions can never script these schemes, so listing them keeps step 4's "injection fails on a known non-restricted page → fallback B" rule from asking for clipboard access instead of showing "!". The clipboard is never touched here. If `tab.url` is unknown, the probe runs anyway; if injection then fails, "!" badge and no clipboard read.
3. **Probe** — one tiny function injected into every frame that accepts it. Returns facts only, never text. `selLen` counts trimmed text; for inputs/textareas it comes from `selectionStart`/`selectionEnd` on `value`, and input types that throw there (email, number) report unreadable. `isPassword` (M-04) walks `activeElement` through shadow roots and is true for `type=password` or `autocomplete` `current-password` / `new-password` / `one-time-code`. `isPdf` is `document.contentType === 'application/pdf'`: injection succeeds on Chrome's PDF viewer but sees no selection there (`activeTag` `BODY`, `selLen` 0), so this is the only reliable PDF signal (R-18). `isCanvasLike` is true when the focused element is a `CANVAS`, or when the frame URL is `about:blank`/`about:srcdoc` and the focused element is editable (contenteditable or textarea) with an empty selection: Docs' text-event frame focuses a contenteditable text sink, not a `CANVAS`. Accepted edge: old iframe editors (TinyMCE/CKEditor 4 in an `about:blank` frame) with an empty selection get fallback A instead of "Nothing selected".
4. **Decide** (pure function in `save.ts`), rules in this order: a frame with a selection wins (focused frame first) → capture; focused password field → "Nothing selected"; the top frame reports `isPdf` → fallback B; a reached child frame has focus (Docs' `about:blank` text-event iframe) → decide in that frame: canvas-like → fallback A there, else "Nothing selected"; no selection and the top frame's `activeTag` is `IFRAME`/`EMBED`/`OBJECT` (cross-site frame) → fallback B; focus on a canvas-like surface (`isCanvasLike`, step 3) → fallback A; otherwise "Nothing selected" (M-05). The child-frame rule must come before the `IFRAME` rule because Docs' top frame also reports `IFRAME`; under a focused cross-site frame no reached frame has focus (R-8). Injection fails on a known non-restricted page → fallback B. An empty selection in a contenteditable is not canvas-like unless the frame is `about:blank`/`about:srcdoc` (step 3), so Gmail, Notion and Slack get "Nothing selected", not the permission prompt.
5. **Capture** — `capture` bundles Turndown, so it ships as the file `page/capture.js`: the SW injects it with `executeScript({files})`, then calls `globalThis.eazyNotesCapture()` with `{func}` in the chosen frame. `probe` and `toast` stay self-contained funcs. In the chosen frame: selection → HTML fragment → Turndown → `markdown`; `plain` from `selection.toString()` (or `value.slice` for inputs). Returns data; stores nothing.
6. **Validation** — the SW sanitises `plain` (`shared/sanitize.ts`) and re-checks emptiness. Title and URL come from the `tab` object, not the page.
7. **Business logic** — resolve the active notebook (`activeNotebookId`, falling back to Inbox), build the `Note` row, update `notebook.lastUsedAt`.
8. **DB write** — **one** IndexedDB transaction over `notes`, `notebooks`, `queue`. Either everything commits or nothing does. Because the SW is the only writer and IndexedDB transactions on overlapping stores serialise, two tabs saving at the same moment both commit (NFR-5).
9. **Response** — the toast is injected with fixed text from `copy.ts`. If `navigator.onLine` is false in the SW at this point, the text is the offline variant ("Added to queue, waiting for internet connection for saving to X notes", same no-"notes notes" rule as the online one; with the preview in fallback saves) instead of "Added to X notes". If `google.status` is `disconnected` or `reconnect` (never connected, Disconnect, or access lost) the text is the not-connected variant ("Added to queue, Please connect with google drive for saving to X notes", same rules, with the preview in fallback saves), and it wins over the offline variant when both apply. Choosing the text is only wording, the write and queue are unchanged (M-22); this also works on Chrome's PDF viewer (R-18). If injection fails, a ✓ badge for 2 s instead (M-23). `pendingAlerts` adds a second line, then is cleared (M-53).
10. **UI update** — any open popup/welcome page gets `{changed:[noteId]}` on `BroadcastChannel('db')` and re-reads that row. There are **no optimistic updates**: the popup never shows data that isn't committed, because the only writer is the SW and its writes take a few milliseconds.
11. **Sync** — `kick()` starts the runner if it isn't running. The save never waits for the network.

**Loading and error states.** Saving has no loading state; it either shows the toast within budget or an error toast. Errors are `AppError`s thrown by services and turned into a toast by `save.ts` (see §10).

**Latency budget (normal path ≤ 200 ms):** SW cold wake ~50 ms, probe ~20 ms, capture ~30 ms, IDB ~5 ms, toast ~20 ms, leaving headroom. Fallback path ≤ 300 ms with `ensureOffscreen()` started in parallel with the probe when a fallback is likely.

### 6.2 Popup-initiated action: move a note (M-19)

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant PO as Popup (notebook picker, mode=move)
    participant SW as Service worker
    participant DB as IndexedDB
    participant SY as Sync runner

    U->>PO: Move to… → type "rea" → Enter
    PO->>SW: runtime.sendMessage({type:'moveNote', noteId, notebookId})
    SW->>SW: sender check · validate payload · note exists · target ≠ current
    SW->>DB: tx: note.notebookId = target; if note.sync=synced → add QueueOp(move)
    SW-->>PO: {ok:true}
    PO-->>U: status slot "Moved to React notes"
    SW-)PO: BroadcastChannel {changed:[noteId]}
    SW-)SY: kick()
```

- "Create "<typed text>"" sends `createNotebook` then `moveNote` as **one** message (`moveNote` with `newNotebookName`) so a name error leaves nothing half-done.
- The popup shows a disabled state on the picker while waiting for the reply (typically < 20 ms). On `{ok:false}` it shows the error inline (e.g. "A notebook with this name already exists").
- The active notebook is not changed (Key rules).

### 6.3 How the other flows differ

| Flow | Difference from §6.1 |
|---|---|
| **Install / startup** | `onInstalled` runs on every reason: `refreshSaveMenu()` (`sw/menu.ts`: `contextMenus.removeAll()`, then the "Save to eazy-notes" parent and, with 2+ notebooks, one child per notebook, Inbox first, then by name, the active one labelled "(current)"; also re-run after any notebook change, serialised; avoids a duplicate-id error on update/reload), open/migrate the DB; on `install` also create Inbox, make it active and open the welcome tab. `onStartup`: account check, sweep, kick sync. |
| **Right-click (M-02)** | `contextMenus.onClicked` gives `info.frameId`; a `save-to:<notebookId>` item saves to that notebook without changing the active one (a deleted notebook → `notebook-not-found` and the menu is rebuilt); capture runs in that frame when injection is allowed. Otherwise `info.selectionText` is saved as plain text; it loses line breaks (P-3). |
| **Popup open / list (reads)** | Popup first paints the newest 100 rows from the SW-written `listSnapshot` session key when it matches the current view (§5.4, §13), then reads IndexedDB directly (no SW round trip): all non-deleted note rows via `byCreated`, plus `notebooks` and `chrome.storage.local`. Text fields loaded once; search filters in memory, debounced 100 ms (M-27). Renders the first 100 rows (first page from a reverse index cursor, the rest loaded in the background); more on scroll. Thumbnails are `URL.createObjectURL` from `thumbs`, loaded as rows render, revoked on unmount. Sends `sweep` to the SW (removes notes deleted > 5 s ago with their images and thumbs; also run on SW start) and clears the alert "!" badge, then sends `refreshBadge` so the SW re-applies the persistent not-connected "!" if it still applies (§11, §14). A plain toolbar-icon click (no fresh `popupIntent`) opens the full list. |
| **Live updates** | `BroadcastChannel('db')` messages `{changed: noteIds \| 'all'}` → popup re-reads those rows. Header counts recomputed from the in-memory rows. |
| **Screenshot (M-11–M-13)** | SW injects `ui.overlay` → user drags → overlay returns `{rect, innerWidth}` and removes itself, waits 2 animation frames → SW `captureVisibleTab(windowId, {format:'png'})` → `bitmap = createImageBitmap(await (await fetch(dataUrl)).blob())` → crop with `OffscreenCanvas` (scale = bitmap.width / innerWidth) → one transaction writes note + image + thumb + op. Rate-limit error from Chrome → toast "Too fast, try again". |
| **Copy fallback (M-06–M-09)** | Offscreen document reads/writes the clipboard; see §8.3 for the permission hand-off and §11 isn't involved. Saves plain text only; toast is `Added to X notes: "<first words>…"` (offline: the §6.1 step 9 wording plus the same preview). Detail below. |
| **Quick switcher (M-18)** | SW checks `runtime.getContexts({contextTypes:['POPUP']})`: a popup already open → post `{show:'switcher'}`; else set `popupIntent {view:'switcher'}` and call `action.openPopup()`. If `openPopup()` rejects: clear the intent; on a scriptable page inject the in-page switcher, drawn top right inside the page; where that's impossible, "!" badge + toast "Click the eazy-notes icon to switch notebooks" (R-2). While `sw/commands.ts` waits on the in-page switcher it calls a cheap extension API (`chrome.runtime.getPlatformInfo`) every ~20 s to reset Chrome's idle timer, and the in-page switcher closes itself silently after ~4 min with no pick (both intervals are named constants in `shared/constants.ts`); pages never message the SW. Known limit: a forced SW stop (crash, extension update) while it's open loses the pick. Picking sends `setActive`; the SW toasts "Now saving to X" in the tab that had focus, or sets the badge if it can't toast there. A hotkey-opened switcher closes the popup after pick/create; from the header dropdown it returns to the list. Esc closes the picker (switcher → close the popup; dropdown / Move to… → back to the list). |
| **Background sync (M-37–M-47)** | Not user-triggered. Runner loop in §6.4. |
| **Download (M-34, M-55)** | Popup → SW `export {notebookId, uninstall?}` (local copy) → SW → offscreen `buildExport` (reads IDB, builds Markdown + zip, returns a blob URL; the zip is built with fflate's streaming `Zip` + `ZipPassThrough` into chunks, never one whole-zip buffer) → SW stores `{url, all, uninstall?}` under the session key `pendingExports[downloadId]` (§5.4) and calls `downloads.download` → on `downloads.onChanged` complete **or** interrupted, SW reads `pendingExports[downloadId]` (so it still works after an SW restart, e.g. while Chrome's Save As dialog is open), tells offscreen `{revoke: url}` and removes the entry; on complete with `uninstall`, it calls `management.uninstallSelf({showConfirmDialog: true})`. A note's stored `markdown` is used as-is when present, otherwise its plain text is Markdown-escaped; only `http`/`https` links are kept at any nesting depth (escape-aware), and autolinks, reference definitions and raw `<a href>` with other schemes are neutralised. The zip (store only) holds one `<notebook>.md` per notebook (for all notebooks: each notebook with notes; names made safe and unique, "Notes (2)") and `images/<noteId>.png`, linked by relative path. Filename `eazy-notes/eazy-notes-<safe name or all>-YYYY-MM-DD.zip`; safe name removes `/\:*?"<>\|`, leading dots and trailing spaces. **Google Docs copy:** Popup → SW `exportDocs {notebookId}` → needs Google connected and `driveSync` on → for each chosen notebook with a `docId`, Drive `files/{id}/export` as .docx (`drive.file` covers it; Google's 10 MB export limit → `docs-too-big`, a network failure → `offline`) → base64 to offscreen `buildDocsExport {files}` → one .docx blob, or a zip for several → `eazy-notes/<name>-YYYY-MM-DD.docx` or `eazy-notes/eazy-notes-all-google-docs-YYYY-MM-DD.zip`, finished like a local copy. A running download keeps the offscreen document open until the SW reports it finished. |
| **Scheduled work** | `chrome.alarms`: `sync` only (next backoff time; also 30-min Drive-full recheck). Sweep (housekeeping) has no alarm: it runs on `runtime.onStartup` and on popup open (`sweep` message), never on every SW wake, because it scans every note row and would add DB work to each cold save (R-9); deleted notes are already hidden by `deletedAt`. No other background jobs. |

**Copy fallback detail (M-06–M-09).**

- `ensureOffscreen()` keeps one document, created with reasons `[CLIPBOARD, BLOBS]`, guarded by a module-level promise plus `runtime.getContexts` so two callers can't create it twice. It closes itself after 60 s without messages.
- All clipboard I/O uses `execCommand('paste'/'copy')` on a hidden textarea, because an offscreen document never has focus, so `navigator.clipboard` fails there. Writes go through a `copy` event handler (`setData('text/plain', s)` + `preventDefault()`) fired by `execCommand('copy')`, so any string, including `""`, can be written and the sentinel never stays on the clipboard.
- **Mode A** (reachable pages: Docs, canvas apps): `prev = clipboardRead()` (`""` if the clipboard held an image or nothing; held in a SW local variable for this one save, never stored or logged; the offscreen document only reads and writes and keeps nothing) → `clipboardWrite(sentinel)` (a random string) → `capture.copy()` in the focused frame, so the page's own copy handler fills the clipboard → `text = clipboardRead()` → `clipboardWrite(prev)` **always**, also when `text == sentinel`. `text == sentinel` means the page didn't copy → toast "Press <copy key> first, or right-click → Save to eazy-notes".
- **Mode B** (PDF viewer, cross-site frame): `text = clipboardRead()`. Empty, or `hash(text) == lastFallbackHash` → the same "Press <copy key> first…" toast.
- Both modes: trimmed text empty → "Nothing selected"; else save as plain text, set `lastFallbackHash = hash(text)`, toast `Added to X notes: "<first words>…"` (offline wording per §6.1 step 9). `<copy key>` is the platform's copy key (Ctrl+C, or ⌘C on Mac).

### 6.4 Sync runner (the background flow)

```mermaid
sequenceDiagram
    autonumber
    participant T as Trigger (new op / alarm / startup / popup open / Retry)
    participant R as Runner (single-flight)
    participant DB as IndexedDB
    participant G as Google client
    participant D as Drive / Docs

    T->>R: kick()
    R->>R: already running? set rerun flag, return
    R->>G: cleanup pendingDriveFiles (delete each, 404 = done)
    R->>G: account check (permissionId) once per run
    R->>R: google.status ≠ connected or pausedReason set → stop (driveFull: alarm +30 min first)
    loop until queue empty, paused, or head waiting
        R->>DB: head = lowest seq with status ∈ {ready, waiting, running}
        R->>DB: no head → confirm empty in the same tx, clear the sync alarm, stop
        R->>R: note missing → drop op · note deleted → park op in note.deletedOp
        R->>R: head.nextAt > now → set alarm(nextAt) (+ setTimeout if < 30 s and SW awake; alarms have a 30 s minimum), stop
        R->>DB: head.status=running (attempts++ and firstTriedAt ??= now happen only when a counted failure is recorded, §10.3)
        R->>G: run op (append / move / rename)
        G->>D: fetch … (25 s timeout, rate-limited)
        D-->>G: response
        G-->>R: ok | typed GoogleError
        R->>R: classify(error, op, now, step, rebuilds) → transient / per-note permanent / global pause / recreate / revision conflict (errors only; success is the runner's own path)
        R->>DB: update op + note (sync, docId, rangeName, contentHash) in one tx
        R-)T: BroadcastChannel {changed:[noteId]}
    end
    R->>R: finally: running=false; if rerun → kick()
```

The text append op in detail (M-39, P-14):

```mermaid
sequenceDiagram
    autonumber
    participant O as ops.append
    participant DR as drive.ts
    participant DO as docs.ts
    participant B as buildAppend (pure)

    O->>DR: ensureFolder() (appProperties lookup, trashed check, create if missing)
    O->>DR: ensureDoc(notebook) (docId + trashed check once per Doc per run, or find by name in folder, or create)
    O->>DO: get(fields=revisionId)
    alt revisionId == docCache.revisionId
        O->>O: use cached endIndex / endsEmpty
    else
        O->>DO: full get (field mask below) → endIndex, endsEmpty
    end
    opt op.attempts > 0 or op.kills > 0 or op.lastReason set (lost-reply check)
        O->>DO: get(fields=namedRanges) → has en_<noteId>_<seq>? → mark synced, done
    end
    O->>B: buildAppend(state, sanitisedText, rangeName)
    B-->>O: requests[] (insertText, style resets, createNamedRange)
    O->>DO: batchUpdate(requests, requiredRevisionId)
    alt revision conflict
        O->>O: refetch state and rebuild (max 3), then transient
    end
    O->>O: update docCache · note synced · if this append crosses 80% of the limit → docAlmostFull notice, once (M-47)
    O->>O: if note.notebookId changed during the write → add move op
```

**Doc layout and `buildAppend` rules (M-39).**

- Layout: `[note][empty][note][empty]…`. Each note is its own paragraph(s) followed by one empty paragraph; the Doc always ends with exactly one empty paragraph, which is the Doc's mandatory final paragraph.
- Sanitise (`shared/sanitize.ts`) before hashing or writing: `\r\n`/`\r` → `\n`; remove U+0000–U+0008 and U+000B–U+001F (keep `\n` and tab); remove private-use U+E000–U+F8FF. `contentHash` is over this sanitised string. All lengths and Doc indices are UTF-16 code units.
- Read: cheap `get(fields=revisionId)`; on mismatch or no cache, full `get(fields=revisionId,documentStyle,body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content)))))` (a full read is needed when the user edited the Doc or there is no cache; `documentStyle` gives the content width). `E` = last `endIndex`; `endsEmpty` = the final paragraph has no text.
- Insert at `E−1`:

| Doc end state | Insert | Result |
|---|---|---|
| Empty Doc (body is only the final `\n`) | `text + "\n"` at index 1 | `[text][empty]` |
| Ends with an empty final paragraph | `"\n" + text + "\n"` | old empty paragraph becomes the separator |
| Ends with text | `"\n\n" + text + "\n"` | `[user text][empty][text][empty]` |

- Style reset over a range from the first new paragraph to the end, never the user's own last paragraph. In the "ends empty" case the range includes the old empty paragraph (now the separator), because it may carry a leftover bullet. Requests: `updateParagraphStyle {namedStyleType: NORMAL_TEXT}, fields:'*'`; `deleteParagraphBullets`; `updateTextStyle {}, fields:'*'`.
- `createNamedRange(en_<noteId>_<op.seq>)` over the note text only. Requests apply in order, so named-range indices are post-insert.
- On success: new `revisionId` from the reply's `writeControl`, or one `get(fields=revisionId)` if absent (R-22); `endIndex += inserted length`; `endsEmpty = true`. Size warning (M-47) when `E > 0.8 × 1,020,000` (kept conservative although one insert into an empty Doc took ~1.53 M characters, R-23).

**Image append (M-40, NFR-12):** `files.generateIds` → add to `pendingDriveFiles` → multipart `files.create` with that id, name `<random>.png`, parent the `screenshots` folder (upload copy ≤ 2× Doc content width (~1250 px) and ≤ 25 MP to keep uploads small and fast; original untouched) → `permissions.create {type:'anyone', role:'reader'}` (org refusal → per-note permanent) → `batchUpdate` with `insertInlineImage` (`uri` = `https://drive.google.com/uc?export=download&id=<fileId>`; backup form `https://lh3.googleusercontent.com/d/<fileId>`; never the `drive/v3/files/<id>?alt=media` URL, which Docs refuses, R-5) at the computed index with the same surrounding `"\n"`s as text, `objectSize.width = min(content width, imageWidthCss × 0.75)` pt (scale down only, never up), the same style reset, and `createNamedRange` over the image → `files.delete` → remove from `pendingDriveFiles`. Docs copies the image at insert time, so deleting the Drive file afterwards is safe. The Doc's inline image keeps the Drive URL as its source URI, which stops working once the file is deleted while the image still renders (R-5 confirmed; the privacy policy states this). Steps after the upload are retried from the cleanup list if the SW dies. The `eazy-notes/screenshots` subfolder keeps temporary images apart from notebook Docs and is normally empty; it is created on the first screenshot, reused after, and recreated if deleted or trashed.

**Remove (move source, M-19):** `get(fields=namedRanges,body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content)))))` → find `note.rangeName`; missing, the text no longer hashes to `contentHash` (image notes have no hash), or the range no longer ends where its paragraph's text ends (the user typed after the note) → skip the removal. Otherwise one `batchUpdate` with `requiredRevisionId`: `deleteContentRange` over the note plus its following separator (never the Doc's final newline) and `deleteNamedRange` in the same batch; then drop the old Doc's `docCache` entry (not updated: the next append to it does one full read).

**Discovery (M-37, M-38):**

- Folder created with `appProperties {eazyNotes:'root'}`, found with `appProperties has {key='eazyNotes' and value='root'} and trashed=false`; fallback `name='eazy-notes' and mimeType='application/vnd.google-apps.folder' and trashed=false`. Not limited to the My Drive root, so a moved folder is still found. The `screenshots` subfolder is found the same way with value `'screenshots'`.
- Doc: `name='<name>' and '<folderId>' in parents and mimeType='application/vnd.google-apps.document' and trashed=false`; else create the Doc in the folder. Oldest `createdTime` wins for both folder and Doc.
- Query escaping: `\` → `\\`, `'` → `\'`.
- Trashed check (`files.get(id, fields=trashed)`): the folder before creating a Doc in it; each Doc once per runner run. Only `trashed` counts: the user renaming or moving the folder or a Doc in Drive is harmless, because they are tracked by file ID (P-16).

---

## 7. API / interface design

There is no HTTP API of our own. The interfaces are (a) the internal message protocol between extension contexts and (b) the Google REST endpoints we consume.

### 7.1 Style

- **Request/response RPC over `chrome.runtime.sendMessage`** for extension pages → SW. One TypeScript discriminated union in `shared/messages.ts`; `request<T extends Message['type']>(msg)` returns a typed reply. Chosen over long-lived ports because each call is independent and the SW may restart between calls.
- **Broadcast** (`BroadcastChannel('db')`, name held in `DB_CHANNEL` in `shared/constants.ts`) for SW → pages change notifications. Fire-and-forget, no reply.
- **Function injection** (`scripting.executeScript({func, args})`) for SW → page scripts. The function's return value is the response. `capture` is injected first as a file (`{files}`), then called with `{func}` (§6.1 step 5).
- **Runtime messages with a `target: 'offscreen'` field** for SW ↔ offscreen document.
- **One port**, `grant`, for the permission request hand-off, because the SW must notice when the popup closes (§8.3).

### 7.2 Shapes

```ts
// request
type Message =
  | { type: 'setActive'; notebookId: string }
  | { type: 'createNotebook'; name: string; makeActive?: boolean }
  | { type: 'renameNotebook'; notebookId: string; name: string }
  | { type: 'deleteNotebook'; notebookId: string }
  | { type: 'moveNote'; noteId: string; notebookId?: string; newNotebookName?: string }
  | { type: 'deleteNote'; noteId: string }
  | { type: 'undoDelete'; noteId: string }
  | { type: 'retryNote'; noteId: string }
  | { type: 'retryNow' }
  | { type: 'sweep' }
  | { type: 'refreshBadge' }
  | { type: 'connectGoogle' }
  | { type: 'disconnectGoogle' }
  | { type: 'export'; notebookId: string | 'all' }
  | { type: 'getDebugInfo' };

// reply
type Reply<T> = { ok: true; data: T } | { ok: false; error: AppErrorShape };
type AppErrorShape = { code: ErrorCode; message: string; retryable: boolean };
```

- Names are `camelCase` verbs; payloads use entity IDs, never whole rows.
- `message` is the user-facing text from `copy.ts`, so views can display it directly; views may also switch on `code`.
- **Pagination:** none over messages. Lists are read straight from IndexedDB by the popup and paged in the DOM (100 rows per batch).
- **Versioning:** all contexts ship in one bundle and update together, so the protocol has no version field. An extension update reloads extension pages; `db.onversionchange` closes stale DB handles.
- **Validation:** `messages.ts` (SW side) checks `sender.id === chrome.runtime.id` and `sender.url` starts with `chrome.runtime.getURL('')`, then validates the payload shape with hand-written type guards (no schema library). An unknown message type or a payload that fails its guard gets a `Reply` error, never silence. Messages from page scripts are rejected: their `sender.url` is the web page's URL, so the prefix check fails.

### 7.3 Messages by area

| Area | Messages | Notes |
|---|---|---|
| Notebooks | `setActive`, `createNotebook`, `renameNotebook`, `deleteNotebook` | Name rules + uniqueness enforced in the SW and by the `byNameKey` unique index. Inbox guarded. |
| Notes | `moveNote`, `deleteNote`, `undoDelete`, `sweep`, `refreshBadge` | `undoDelete` valid ≤ 5 s after delete. |
| Sync | `retryNote`, `retryNow`, `dismissNotice` | `dismissNotice {noticeId}` removes that entry from `notices` (the SW is the only writer); an unknown id is a no-op. `retryNote` re-adds the op with a new `seq` (end of the Doc, M-42). `retryNow` clears pause/backoff and kicks. |
| Google | `connectGoogle`, `disconnectGoogle`, `setDriveSync {on}` | Interactive auth must start from a user click → sent from popup/welcome only. |
| Export / support | `export {notebookId, uninstall?}`, `exportDocs {notebookId}`, `getDebugInfo` | `getDebugInfo` returns a structured `DebugInfo` object (`version` plus the §14 Debug info fields), never note content, titles, URLs or tokens. The popup turns it into text (pretty-printed JSON) for "Copy debug info", so new fields need no popup change. |
| SW → offscreen | `clipboardRead`, `clipboardWrite`, `buildExport`, `buildDocsExport`, `revoke` | Offscreen accepts messages only from the SW (`sender.url` is the SW script). The request and reply types (`OffscreenRequest`/`OffscreenReply`) live in `shared/messages.ts`: `sw/` and `offscreen/` may not import each other (§4.3). |
| SW → page | `probe()`, `capture()`, `capture.copy()`, `ui.toast(text, secondLine?, visibleMs?)`, `ui.overlay()` | Injected functions; args are plain data and never `undefined` (Chrome refuses it), so an absent second line is sent as `''`. Save toasts stay 4 s, error toasts 5 s. |
| SW → pages (broadcast) | `{changed: string[] \| 'all'}`, `{show: 'switcher'}` | |
| Port `grant` | popup → SW: `requesting`, `denied` | See §8.3. |

### 7.4 Google endpoints used

All through `google/client.ts`: `Authorization: Bearer`, `AbortSignal.timeout(25_000)`, token buckets (~1 write/s, ~5 reads/s; NFR-11), `Retry-After` honoured on 429, errors parsed into `GoogleError`: `reason` from `error.errors[0].reason` (Drive replies) and `apiStatus` from the top-level `error.status` (e.g. `FAILED_PRECONDITION`). Docs replies have no `errors[]`, so only `apiStatus` is set for them (R-22, R-23).

| Purpose | Endpoint |
|---|---|
| Account | `GET drive/v3/about?fields=user(emailAddress,permissionId)` |
| Find folder / Doc | `GET drive/v3/files?q=…` (`appProperties`, name, parent, mimeType, `trashed=false`; exact queries in §6.4 Discovery). The folder query has no parent filter, so it searches anywhere in Drive. |
| Create folder / Doc | `POST drive/v3/files` (Docs created as `application/vnd.google-apps.document` with parent) |
| Trashed check | `GET drive/v3/files/{id}?fields=trashed` (a missing or trashed file is reported as a typed 404 `GoogleError`, which the classifier maps to recreate; `deleteFile` instead returns `false` on a 404, meaning the cleanup is already done) |
| Rename Doc | `PATCH drive/v3/files/{id}` `{name}` |
| Screenshot upload | `GET drive/v3/files/generateIds` → `POST upload/drive/v3/files?uploadType=multipart` |
| Share / unshare | `POST drive/v3/files/{id}/permissions` `{type:'anyone', role:'reader'}`; `DELETE drive/v3/files/{id}` |
| Read Doc | `GET docs/v1/documents/{id}?fields=…`: `revisionId` (cheap check); `revisionId,documentStyle,body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content))))` (end state); `namedRanges` (lost-reply check); `revisionId,namedRanges,body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content))))` (remove; the write uses `requiredRevisionId`) |
| Write Doc | `POST docs/v1/documents/{id}:batchUpdate` with `writeControl.requiredRevisionId` |
| Download Doc as .docx | `GET drive/v3/files/{id}/export?mimeType=application/vnd.openxmlformats-officedocument.wordprocessingml.document` (binary reply; 10 MB limit, `exportSizeLimitExceeded`) |
| Revoke | `POST https://oauth2.googleapis.com/revoke` (token in form body) |

---

## 8. Authentication

eazy-notes has **no accounts of its own**. The only authentication is Google OAuth for Drive/Docs, using the Google account Chrome is signed into (M-36, P-17). Template topics map as follows.

| Topic | eazy-notes |
|---|---|
| Sign-up | None. Install = ready to save into Inbox (D-17). |
| Login | "Connect Google" (popup Settings or Welcome page). |
| Sessions / tokens | Chrome's identity API holds and refreshes tokens. We call `getAuthToken({interactive:false})` per request and never persist the token. |
| Password reset | Not applicable (Google handles its own). |
| Invites | Not applicable (no sharing; PRD "Not for: teams"). |
| Logout | "Disconnect" (M-45). |
| Session expiry | Access tokens last ~1 h; Chrome refreshes silently. A refresh failure or revoked grant → "Reconnect Google" (M-43). |

### 8.1 Connect (M-36, M-37, M-38)

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant PO as Popup / Welcome
    participant SW as Service worker
    participant CI as chrome.identity
    participant D as Drive

    U->>PO: Connect Google
    PO->>SW: connectGoogle
    SW->>SW: google.status = connecting (broadcast)
    SW->>CI: getAuthToken({interactive:true})
    CI-->>U: Google consent (drive.file)
    CI-->>SW: token + grantedScopes
    SW->>SW: drive.file in grantedScopes? else error "permission not granted"
    SW->>D: about.get(user.emailAddress, user.permissionId)
    D-->>SW: email, permissionId
    SW->>SW: permissionId differs from stored? → clear every notebook's docId, folderId/screenshotsFolderId and docCache
    SW->>SW: google = {connected, email, permissionId}
    SW->>D: ensureFolder() (find or create the eazy-notes folder now, so "Open Drive folder" works right away, M-37, M-38; if it fails, connect still succeeds and the runner retries it on the first op, §10)
    SW-->>PO: ok
    SW->>SW: kick sync
```

Errors shown: "Sign in to Chrome first" (no Chrome account), "Chrome sign-in is turned off on this device" (policy), "permission not granted" (`drive.file` missing). Cancelled is not an error: no message, state back to disconnected. Each error has its own `ErrorCode` (`google-no-chrome-account`, `google-sign-in-disabled`, `google-not-granted`, §10.1) so the popup can tell them apart; `errorText` maps them to the `connectError.*` strings. Notes keep their own `docId`/`rangeName` after an account switch: a move or remove from them fails as not found, and §10.2 then skips the removal. Disconnect keeps `permissionId` and `folderId`, so the next connect can tell that the account changed.

### 8.2 Ongoing auth and account checks (M-43, P-17, P-19)

- Every API call: `getAuthToken({interactive:false})`. On 401: `removeCachedAuthToken`, retry once; a second 401 → global pause, `status='reconnect'`.
- Account check on `runtime.onStartup`, on `identity.onSignInChanged`, and once per runner run: `about.get` → compare `permissionId`. Different → pause with "Chrome is signed into a different Google account (x@…). Reconnect to use it." Never switches silently.
- Reconnect = Connect. Notes queued meanwhile sync after reconnect (D-7).

### 8.3 Clipboard permission hand-off (M-08)

Chrome shows the optional-permission prompt only after a click inside the extension, so a hotkey can't request it directly.

1. Fallback needed and `clipboardRead` not granted → SW stores `pendingSave` and `popupIntent {view:'grant'}`, toasts "One-time setup needed", calls `action.openPopup()`. If `openPopup()` rejects → toast "Click the eazy-notes icon to finish setup"; the grant intent stays valid 60 s, like `pendingSave`.
2. Popup – permission request opens a `grant` port. **Allow** posts `requesting` then calls `chrome.permissions.request({permissions:['clipboardRead']})` in the same click handler.
3. SW `permissions.onAdded` → set `fallbackEnabled=true`; then, if `pendingSave` < 60 s old and its tab is still active → finish the save the same way the hotkey does (`save.ts` `storeAndAnnounce` / `failSave`). `onRemoved` sets `fallbackEnabled=false`. The grant port handler checks the sender like any other message (§7.2).
4. **Not now** / denied → toast "Can't read the selection here. Use right-click → Save to eazy-notes" in `pendingSave.tabId`, and clear `pendingSave`. Port closed before `requesting` → same. Port closed after `requesting` (Chrome's prompt closes the popup) → wait for `onAdded` until `pendingSave` expires; on expiry → the same toast. The 60 s expiry is a `setTimeout` kept alive like the §6.3 switcher wait (not an alarm; alarms are for sync). Known limit: if Chrome stops the SW, the expiry toast is lost, though the save still expires. **Not now** skips only that save; the next fallback hotkey asks again. After Allow or Not now the grant view closes the popup.

### 8.4 Disconnect (M-45)

`status='disconnected'` is set first, so the runner starts no new op (it checks `google.status` before each op). Then wait for the running op to finish (`whenIdle()` exported by `sync/runner.ts`) → delete everything in `pendingDriveFiles` → `POST /revoke` (failure ignored) → `identity.clearAllCachedAuthTokens()`. The revoke is a plain `fetch` with `AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS)`, not through `google/client.ts`: it takes no Bearer token and shouldn't use up a write token. Local notes, queue and Docs are untouched; queued and newly saved notes stay `pending` and sync after the next connect.

---

## 9. Permissions

### 9.1 Roles

PRD defines one role, **User**, who can do everything. There is no role field anywhere in the data model. The "permission" questions in this system are instead:

1. **Which execution context may do what** (enforced in code, so a compromised web page can't drive the extension).
2. **Which Chrome permissions the extension holds** (NFR-3, M-50).
3. **Which Google data the extension can touch** (`drive.file` only, M-36).
4. **Product guards** (Inbox protection, name rules) enforced in the SW.

### 9.2 Context × action matrix

✓ = allowed · ✗ = rejected/impossible · R = read only

| Action | Web page (page scripts) | Popup / Welcome | Image viewer | Offscreen | Service worker |
|---|---|---|---|---|---|
| Write IndexedDB / `storage.local` | ✗ | ✗ (only `listFilter`) | ✗ | ✗ | ✓ |
| Read IndexedDB | ✗ | R | R (one image) | R (export) | ✓ |
| Send extension messages | ✗ (sender check rejects) | ✓ | ✓ | to SW only | — |
| Call Google APIs | ✗ | ✗ | ✗ | ✗ | ✓ |
| Read clipboard | ✗ | ✗ | ✗ | ✓ (on SW request, during a fallback save only) | via offscreen |
| Trigger page copy (`execCommand('copy')`) | ✓ (only `capture.copy()`, only when injected for fallback A) | ✗ | ✗ | ✗ | via injection |
| Request `clipboardRead` | ✗ | ✓ (click handler) | ✗ | ✗ | ✗ (no gesture) |
| Start interactive Google auth | ✗ | ✓ (by message) | ✗ | ✗ | ✓ (on that message) |
| Show toast / screenshot layer | ✓ (injected) | ✗ | ✗ | ✗ | via injection |
| Rename / delete Inbox | ✗ | UI hides it | ✗ | ✗ | rejects with `inbox-protected` |

### 9.3 Where checks happen

- **SW (authoritative):** message sender check; payload type guards; notebook name rules; Inbox guard; note/notebook existence; undo window.
- **Database:** unique `byNameKey` index (duplicate names), single-FK fields, transactions (atomicity).
- **UI (convenience only):** hides Inbox rename/delete, shows the note's current notebook in Move to… with `aria-disabled` and the label "current" (still focusable and announced), shows inline name errors before sending.
- **Chrome:** `activeTab` limits page access to the tab and gesture; `drive.file` limits Google access to files we created.

### 9.4 Chrome permissions (exactly these; NFR-3)

| Permission | Needed for | Install warning |
|---|---|---|
| `storage`, `unlimitedStorage` | Notes, images, settings (M-10, "No limit"); `unlimitedStorage` removes Chrome's 10 MB default quota | No |
| `contextMenus` | "Save to eazy-notes" and its per-notebook submenu (M-02) | No |
| `activeTab`, `scripting` | Probe, capture, toast, screenshot layer in the gesture's tab only (M-01, M-11, M-22) | No |
| `downloads` | Local copy zip and Google Docs copy downloads (M-34) | "Manage your downloads" |
| `identity` + `oauth2.scopes: drive.file` | Google sign-in (M-36) | No (Google's consent screen) |
| `alarms` | Retries after SW sleep / restart (M-41) | No |
| `notifications` | Sync alerts (M-53) | "Display notifications" |
| `clipboardWrite`, `offscreen` | Copy fallback, clipboard restore, export zip (M-06, M-34) | No |
| `clipboardRead` (**optional**) | Read copied text (M-06–M-08) | Only when the user allows it: "Read data you copy and paste" |

Icons: manifest `icons` and `action.default_icon` both point to `icons/icon-{16,32,48,128}.png`, copied by `scripts/build.ts` from `src/icons/`. Notifications need a loadable `iconUrl` (§14), so without them no alert could show. No permission is involved.

Manifest commands: `save-selection` (Ctrl/⌘+Shift+X), `screenshot` (Ctrl/⌘+Shift+S), `switch-notebook` (Ctrl/⌘+Shift+Y), `_execute_action` (no default key; the user can set one).

`management.uninstallSelf` (Remove extension, M-55) needs no permission.

No host permissions, no content scripts. If prototype check 4 shows Google API `fetch` needs one, add `https://www.googleapis.com/*` only, and update the store permission reasons (M-50).

---

## 10. Error handling

### 10.1 Standard error shape

```ts
type ErrorCode =
  // capture / save
  | 'nothing-selected' | 'restricted-page' | 'capture-failed' | 'capture-rate-limited'
  | 'clipboard-denied' | 'clipboard-stale' | 'setup-needed'
  // validation / conflict
  | 'name-empty' | 'name-too-long' | 'name-spaces' | 'name-taken' | 'inbox-protected' | 'same-notebook'
  // not found
  | 'note-not-found' | 'notebook-not-found' | 'undo-expired'
  // Google
  | 'google-not-connected' | 'google-reconnect' | 'google-wrong-account' | 'google-drive-full'
  | 'google-no-chrome-account' | 'google-sign-in-disabled' | 'google-not-granted'
  | 'google-doc-too-big' | 'google-bad-image' | 'google-sharing-blocked' | 'google-retry-limit'
  | 'offline'
  // export / internal
  | 'export-failed' | 'internal';

class AppError extends Error {
  constructor(readonly code: ErrorCode, readonly retryable = false) { super(code); }
}
```

User-facing text for each code lives in `shared/copy.ts` (one table, unit-tested). Services throw `AppError`; adapters throw typed `GoogleError {status, reason?, apiStatus?, retryAfter?}` / `NetworkError {kind: 'offline' | 'timeout' | 'connection'}`; the Entry layer converts anything to `Reply` and unknown exceptions to `internal`.

### 10.2 Categories

| Category | Raised by | Propagation | User sees | Logged |
|---|---|---|---|---|
| **Validation** (empty selection, password field, bad notebook name) | Services (`save.ts`, `names.ts`) | `AppError` → toast (save) or reply (popup) | Toast "Nothing selected" (M-05); inline name error | No (expected) |
| **Capture** (restricted page, injection fails, capture rate limit, clipboard denied/stale) | `save.ts`, `screenshot.ts`, `fallback.ts` | `AppError` → toast, or "!" badge where no toast is possible | "!" badge (M-23); "Too fast, try again" (M-13); "Press <copy key> first…" (M-09); "Can't read the selection here…" | `console.warn` in dev builds only |
| **Auth** (401 twice, `insufficientPermissions` (account-level), scope missing, wrong account, sign-in disabled) | `google/client.ts`, `auth.ts` | `GoogleError` → classifier → **global pause** | Header "Reconnect Google" + reason (M-43) | `errorLog` |
| **Not found** (local) | Services | `AppError` → reply | Rare: list refreshes, nothing shown | No |
| **Not found** (Google: Doc/folder 404 or trashed, `appNotAuthorizedToFile`, `insufficientFilePermissions` on a Doc) | Google client | classifier → **recreate**: append → clear the ID, recreate, notice (M-46), retry; move source gone → skip the removal, continue with the append; rename → clear `docId`, drop the op, no notice (no Doc is created just to rename) | One-time banner "React Doc was deleted in Drive, so a new one was created" (M-46) | `errorLog` |
| **Conflict** (duplicate notebook name; Doc revision changed) | DB unique index / Docs `requiredRevisionId`: a stale revision comes back as HTTP 400 whose message contains "does not match the latest revision", not 409/412 (R-22) | Name: `AppError('name-taken')` → inline. Revision: refetch + rebuild ≤ 3, then transient | "A notebook with this name already exists"; revision conflicts are invisible | revision: `errorLog` only after 3 |
| **Network** (offline, connection refused, timeout) | `fetch` rejects / `AbortSignal.timeout` | `NetworkError` → classifier → **transient**; offline doesn't count toward limits, timeouts do | Header "Offline · N waiting" (M-44) | `errorLog` (timeouts) |
| **Server / quota** (5xx, 429, `rateLimitExceeded` / `userRateLimitExceeded`, often sent as 403) | Google client | **transient** with backoff / `Retry-After` | Header "Syncing N…" | `errorLog` |
| **Drive full** (`storageQuotaExceeded`) | Google client | **global pause** `pausedReason='driveFull'`, recheck every 30 min | Header "Google Drive is full. Free space, then retry" + Retry now; sync alert (M-53) | `errorLog` |
| **Per-note permanent** (bad image, request too large (a Docs `batchUpdate` insert answered with HTTP 400 `FAILED_PRECONDITION` "Precondition check failed.", not 413; R-23), Doc over size limit, org blocks link sharing, retry limit reached) | classifier | op `failed`, note ⚠ with `syncReason`; queue continues | ⚠ + Retry on the note (M-42); sync alert (M-53) | `errorLog` |
| **Internal** (bug, unexpected exception) | anywhere | caught at Entry → `internal`; a save that fails internally shows an error toast but never reports success | Toast "Something went wrong. Try again." | `errorLog` + `console.error` |

### 10.3 Sync retry rules (D-22)

| Rule | Value |
|---|---|
| Transient | Op `status='waiting'`, `nextAt` = now + backoff. Waits < 30 s also get a `setTimeout` while the SW is awake (alarms have a 30 s minimum). |
| Backoff | 30 s → 2 min → 10 min → 30 min (then every 30 min) |
| 429 | `Retry-After` if given, else 5 s doubling to 60 s |
| Attempt limit | 8 counted attempts → per-note permanent "Couldn't sync after several tries" |
| Time limit | 24 h since `firstTriedAt` → same |
| Kill limit | 5 SW deaths while `running` → same |
| Offline | Fetch rejected while `navigator.onLine === false`, or `TypeError` before any response → no `attempts++`, no `firstTriedAt`; retry on the next alarm or popup open (the SW never receives `online`, R-10) |
| Timeouts | Always count (so a stuck upload can't block the queue forever) |
| Revision conflict | Refetch + rebuild up to 3× within one attempt |
| Recreate | A Doc/folder is recreated at most once per op; a second not-found in the same op backs off as transient |
| Manual | Retry (note) → new `seq` at the end, note shows ⏳ at once; Retry now (header) → clear `pausedReason`/`nextAt` and kick |

`AppError('google-bad-image')` (thrown by the image op for an image that is corrupt, not a PNG, truncated or missing) is classified as per-note permanent `google-bad-image`: the note fails at once, with no retries. The classifier is one pure function (`sync/classify.ts`) with a table test covering every row above. It is called only on errors, so its verdict has no success case: `transient` (with `nextAt` and whether the attempt counts), `permanent` (with a `SyncReason`), `pause` (with the reason and, for Drive full, the recheck time), `recreate` or `revisionConflict`. Its input is the error, the op counters, `now`, a `step` (`docInsert` \| `imageShare` \| `other`) and the `rebuilds` already done in this attempt. The op reports the call that failed (`ctx.step`) for the classifier. The step tells apart a Docs insert's `FAILED_PRECONDITION` (request too large, `google-doc-too-big`) from a 403 on image sharing (org blocks link sharing); `rebuilds` caps revision rebuilds at 3.

Docs replies carry no `errors[0].reason`, so the classifier keys them on `apiStatus`: 400 `FAILED_PRECONDITION` on an insert → per-note permanent too large; 403 `PERMISSION_DENIED` with no reason → recreate. Exception: a message about insufficient authentication scopes → global pause, reconnect. `classify.ts` keeps structural copies of `GoogleError`/`NetworkError` (matched on `name`) because the pure-module rule (§4.3) bans importing `sw/google/client.ts`; its tests use the real classes, so drift fails them.

### 10.4 Rules

- Never swallow an error: every `catch` either rethrows, converts to `AppError`, or records to `errorLog`.
- A save is reported successful **only after** the IndexedDB transaction commits.
- Alerts (M-53) are raised only on transitions to `failed` or into `driveFull`, never on transient errors.

---

## 11. Offline behaviour & sync

**Supported** (Key rules: "everything except Google sync works offline").

| Aspect | Behaviour |
|---|---|
| Works offline | Saving text and screenshots, notebooks, quick switcher, move, delete/undo, search, filters, export, image viewer. All of it reads/writes IndexedDB only. |
| Doesn't work offline | Google sync, Connect/Disconnect. |
| Local storage | IndexedDB is the source of truth for notes; Docs are a one-way copy. |
| Sync triggers | New queue op; `chrome.alarms` at `nextAt`; `runtime.onStartup`; popup open (`sweep` also kicks); Retry / Retry now. |
| Ordering | One global FIFO by `seq`; offline notes drain in save order once online (journey 4). ~1 write/s → 100 notes in ~2–3 minutes. |
| Conflict resolution | **There is no two-way conflict**: Docs never flow back (D-18). The only "conflicts" are (a) the user editing the Doc between our reads and writes → `requiredRevisionId` rejects the write → refetch end state and rebuild; (b) a move whose source text the user edited or deleted → leave the old Doc alone and still append to the new one (Key rules). |
| Duplicates after lost replies | Before re-running an append that has `attempts > 0`, `kills > 0` or a `lastReason` (it may have reached Google), look for its named range in the Doc; found → mark synced (P-14). |
| Crash / restart mid-op | `running` was persisted → on SW start, `kills++` and treated as transient. Screenshots left public are deleted from `pendingDriveFiles` at the next run. |
| What the user sees offline | Each new note shows ⏳ "Waiting to sync"; Drive card "Offline · N notes waiting" plus the queued-up warning bar. No alerts (they're only for ⚠ and Drive full). |
| What the user sees during sync | Drive card "Saving N notes to Google Docs…"; rows flip ⏳ → ✓ live via BroadcastChannel. |
| Not connected | Notes are `pending`. The Drive card always shows the state with **Connect**: "Not connected" when nothing waits, "Not connected · N notes waiting" otherwise. |
| Drive sync off (M-54) | `driveSync: false`: the runner doesn't run, notes stay `pending`, the not-connected "!" isn't set, and the Drive card says "Paused · notes are saved on this computer only". Turning it on kicks the runner. |
| Not connected: banner and badge | While `google.status` is `disconnected` or `reconnect` and at least 1 note is `pending` (waiting), `header.ts` shows a non-dismissible warning bar "Saving to Google Docs is queued up. Please connect your Google account." with **Connect** (not a `notices` entry: it is derived from status and queue count, so it vanishes when either changes; offline gives "…Please connect to the Internet." with **Retry now**). The toolbar icon shows the same persistent "!" (M-29, M-53). One SW watcher, `watchNotConnectedBadge()`, called at top level in `src/sw/index.ts`, owns it. "Waiting" means a non-failed `append` op exists in the queue. It sets the global badge text "!" when the condition holds and, when it doesn't, clears the text only if it set it earlier (recorded as the `notConnectedBadge` session key, §5.4), so a sync-alert "!" is never cleared by it. It listens on the `db` BroadcastChannel (queue and note changes) and on `chrome.storage.onChanged` for `google` (status changes), refreshes at SW start, and also runs on the popup's `refreshBadge` message after the popup clears the alert "!" on open. Alert badge writes and not-connected badge writes share one serial queue. The popup never decides the badge itself. |
| Access lost (reconnect) | The header line always starts "Reconnect Google". The only stored reason is the wrong-account email (`google.wrongAccountEmail`, set by the §8.2 account check): when set, the wrong-account text follows; other auth failures show no reason, and no other reason is stored. |

---

## 12. Configuration & environments

| Environment | What it is | Manifest | Google |
|---|---|---|---|
| **Local dev** | `npm run dev` → esbuild watch → load `dist/dev/` unpacked | `manifest.dev.json` (includes `key`, so the extension ID matches the store item and the OAuth client) | Real Google account; same OAuth client |
| **Test / CI** | GitHub Actions on every push and PR | dev manifest | **Google fake only** (no network, no secrets) |
| **Production** | Chrome Web Store item, uploaded by hand from `dist/store.zip` | `manifest.store.json` (no `key`) | OAuth consent screen "In production", brand-verified |

There is no staging environment: a Web Store item can be uploaded as an unlisted draft for a final manual check, which is enough for a single-user extension with no backend.

### 12.1 Build-time configuration

The extension has no runtime config and no `.env` at runtime. Values are injected by `scripts/build.ts` into the manifests. When `OAUTH_CLIENT_ID` is empty (a fresh-clone dev build; the store build fails instead), the built manifest drops `oauth2` entirely, because Chrome rejects `oauth2` without a `client_id` and the extension would not load. `BUILD_TARGET`, `PRIVACY_POLICY_URL` and `SUPPORT_URL` are also exposed to the bundled code as esbuild defines `__BUILD_TARGET__`, `__PRIVACY_POLICY_URL__` and `__SUPPORT_URL__` (empty strings when unset in a dev build). Code that reads one declares it with `declare const`; if unit tests import that code, `vitest.config.ts` needs the same `define`.

| Name | Purpose | Secret? |
|---|---|---|
| `OAUTH_CLIENT_ID` | `oauth2.client_id` in both manifests (Chrome-extension OAuth client bound to the extension ID) | No (public by design), kept in `.env.local` / CI variable for convenience |
| `EXTENSION_PUBLIC_KEY` | `key` in the dev manifest, pins the dev extension ID | No (public key) |
| `BUILD_TARGET` | `dev` \| `store`: picks the manifest overlay, enables dev-only logging | No |
| `PRIVACY_POLICY_URL`, `SUPPORT_URL` | Links in Settings and Welcome (M-33, M-49, M-51) | No |

### 12.2 Secrets

- **None in the repo or the bundle.** The extension's private signing key (`.pem`) is held by the Web Store; we never need it.
- Things that are secret are account credentials (Web Store developer account, Google Cloud project owner): kept in the owner's password manager, never in CI. Release upload is manual, so CI needs no secrets.
- User tokens: owned by Chrome; never stored, logged or included in debug info.

### 12.3 Deployment

1. `npm run release` → `check` + `test` + `build` (store target) → `dist/store.zip`.
2. Load `dist/store/` unpacked and run the manual checklist (§15.4) plus the update-from-previous-version check with real data (NFR-13).
3. Upload `store.zip` in the Web Store dashboard; permission reasons and data-use form must match `site/privacy.md` (M-49, M-50).
4. The home page and privacy policy deploy automatically from `site/` via Cloudflare (Workers Builds, `npx wrangler deploy`) on push to `main`.

**One-time setup** (prerequisite, not part of the build): Web Store developer account and draft item (gives the permanent ID); Google Cloud project with Docs + Drive APIs, consent screen with `drive.file`, "In production" (in Testing only 100 listed users can sign in and they are signed out every 7 days), brand verification; Chrome-extension OAuth client with the extension ID; privacy-policy domain verified in Search Console (needed for the consent screen's homepage and privacy links); if Google won't accept the `github.io` domain, buy a cheap custom domain (~$10/yr).

---

## 13. Non-functional design

| Area | Target | How the design meets it |
|---|---|---|
| **Save speed** | Toast < 200 ms normal, < 300 ms copy fallback (D-28); a saved note shows in an open popup within 0.2 s | SW ≤ 150 KB; Turndown only in the page bundle; one IDB transaction; toast injected right after commit; sync never awaited; offscreen document created in parallel with the probe when a fallback is likely; the popup updates on BroadcastChannel `{changed}`. Measured in Playwright (cold and warm SW). |
| **Popup speed** | Opens and shows notes < 300 ms with 5,000 text notes + 500 images (NFR-6) | No framework; image bytes in a separate store; thumbnails (~240 px) loaded lazily per visible row; the first page (100 rows) is read from a reverse index cursor (`byCreated` / `byNotebookCreated`) and rendered before the rest of the notes load in the background for search, filters and counts. Because the first transaction on a large database is slow on every open (150–250 ms), the popup paints in three steps: (1) the SW-written `listSnapshot` session key (§5.4) when it matches the current view (its notebook equals the stored active notebook; only for the `'active'` and `'all'` filters; not during a search), (2) the IndexedDB first page, reconciled into the same rows, (3) the full load. Thumbnails, counts, the connect banner, the header's Doc link and notebook notices wait for IndexedDB; thumbnail boxes reserve their size in `popup.html` / `noteRow.ts` so rows don't jump, and `popup/main.ts` starts opening the database at once as a warm-up. Measured in Playwright with a seeded fixture. |
| **Screenshot accuracy** | Pixel-exact at 100/125/150/200% scaling and non-100% zoom (M-12) | `scale = bitmap.width / innerWidth`; overlay removed and two rAFs awaited before capture; crop math in pure `crop.ts`, unit-tested; e2e at 150% zoom. |
| **Durability** | Zero lost saves, including two tabs at once and crashes (NFR-5) | Single writer; atomic note+op transaction; persisted queue state; idempotent ops with lost-reply check; cleanup list. |
| **Sync throughput** | Stay under Docs quotas (~60 writes/min; NFR-11) | Token bucket ~1 write/s, ~5 reads/s; `docCache` avoids full Doc reads. |
| **Security** | No page can drive the extension; no XSS in extension pages | Sender check; type guards; `textContent` only, no `innerHTML` (ESLint rule); strict default MV3 CSP; only `http/https/file` links opened; no remote code (NFR-10). |
| **Privacy** | Note content only to the user's Google Drive (NFR-4) | No analytics or network calls except Google APIs. A CI test scans the bundle for scheme URLs and bare domains; the allowlist is the API/OAuth hosts (`www`/`docs`/`oauth2.googleapis.com`), the user-opened link and image URI hosts (`drive.google.com`, `docs.google.com`), the restricted-URL comparison hosts (`chromewebstore.google.com`, `chrome.google.com`), `*.apps.googleusercontent.com` (the OAuth client id) and the `PRIVACY_POLICY_URL`/`SUPPORT_URL` hosts; clipboard read only during a fallback save; previous clipboard held in memory only; notifications contain counts and fixed text (they can appear on the lock screen); tokens and URLs scrubbed from logs; screenshots public for seconds and always deleted. |
| **Minimal permissions** | Exactly §9.4 (NFR-3) | Manifest snapshot test fails if permissions change. |
| **Accessibility** | Keyboard-only popup/switcher, visible focus, toast announced, WCAG AA contrast (NFR-7) | Semantic HTML; ARIA combobox for the notebook picker (input + `role=listbox` + `aria-activedescendant`); `:focus-visible` ring; `role=status aria-live=polite` toast, created empty and filled on the next frame so screen readers announce it; colour tokens checked to 4.5:1 in light and dark; `prefers-reduced-motion` respected. Playwright + `@axe-core/playwright` check on popup views. |
| **Page safety** | No visual change to pages; fully removed after close (NFR-8) | Closed Shadow DOM, `adoptedStyleSheets`, `pointer-events:none` toast, single host element, all listeners removed on close. E2E on a strict-CSP fixture page. |
| **Upgrade safety** | No data lost on update (NFR-13) | Versioned migrations + fixture test per release. |
| **Reliability of Google sync** | One bad note never blocks others; nothing dropped on auth/quota issues | Retry limits (§10.3); global pause instead of per-note failure for account-wide problems. |
| **Browser support** | Chrome current + previous stable (NFR-9) | `minimum_chrome_version`; no feature detection for older versions. |

---

## 14. Logging & monitoring

There is no telemetry (NFR-4), so "monitoring" means making problems visible to the user and easy to report.

| What | Where | Retention | Content rules |
|---|---|---|---|
| Sync errors | `chrome.storage.local.errorLog` | Last 20 | `{at, opKind, errorClass, code}` only. No note text, titles, URLs, tokens or Doc IDs. |
| Debug info | Generated on "Copy debug info" (M-52) | On demand | Extension version, Chrome version, OS, `google.status`, queue counts by status, `pausedReason`, `errorLog`, DB schema version. Never note content. |
| Developer console | `console.*` | Session | Dev builds log decisions and timings; store builds log only `console.error` for unexpected exceptions. Never note content. |
| User-visible health | Popup header, ⚠ rows, banners, badge (alert "!" and the persistent not-connected "!", §11) | Live | M-29, M-42, M-44, M-46, M-47, M-53. |
| Alerts | `chrome.notifications.create(id, {type:'basic', iconUrl:'icons/icon-128.png', title:'eazy-notes', message})`, ids `sync-failed`, `drive-full` | Until replaced/cleared | M-53. Counts and fixed text only. One notification per kind: a new one with the same id replaces the old. `sync-failed`: "N notes didn't sync. Open eazy-notes to retry.", N = count of currently failed notes. `drive-full`: "Google Drive is full. Notes are waiting to sync.", once per pause, cleared when the pause ends. The title "eazy-notes" names the app; message texts never start with an "eazy-notes:" prefix, and the toast second line shows the same message without one. A failed `notifications.create` is caught: the badge and `pendingAlerts` are still set and sync is not aborted. Clicking a notification calls `action.openPopup()`; if that is refused, the list opens in a tab (`popup.html`). |

**How problems are detected:** users see ⚠ / pause states and system notifications; they file a GitHub issue with pasted debug info (M-51, M-52); Web Store reviews and crash reports in the developer dashboard. Before each release, the manual checklist and update test (§15.4) catch regressions on real Google.

---

## 15. Testing strategy

### 15.1 Unit (Vitest)

Pure functions, table-driven, exhaustive at boundaries:

- `classify`: every error row in §10.2/§10.3, including attempt / kill / 24 h limits and offline-not-counted.
- `buildAppend`: the resulting paragraph list after 3 appends from each start state (`"\n"`, `"X\n"`, `"X\n\n"`, heading, bullet, emoji/surrogate pairs, stripped control characters), user's last paragraph style untouched, named range covers exactly the note.
- `buildRemove`: separator removed, final newline kept.
- `buildAppend`/`buildRemove` tests run against `test/unit/sw/google/docModel.ts`, a small fake Doc that applies the built requests. `DocEndState.contentWidthPt` is required (it caps image width), so callers pass the Doc's content width.
- `sanitize`, `crop`, `names` (1/60/61 chars, spaces, case, Unicode), `copy` (no "notes notes", ⌘ on Mac, actual shortcut text), Drive query escaping, restricted URL list, ULID ordering, Markdown export builder, save-path `decide()`.

### 15.2 Integration (Vitest + fake-indexeddb + `googleFake`)

- Runner ordering: transient holds the head; permanent moves on; limit demotes a stuck head; killed op counted; delete + undo restores `seq`; ops for deleted/missing notes parked/dropped; global pause stops everything; Drive full recheck.
- `buildAppend`/`buildRemove` run end to end against `googleFake` (not only `docModel`), to catch any gap between the two models.
- Lost reply → named range found → no duplicate. Revision conflict ×3 → transient.
- Move: synced / unsynced / in-flight append / source edited.
- Notebook delete: notes to Inbox, Doc links cleared, renames dropped, Inbox becomes active.
- Image flow + crash between upload and delete → cleanup on next run.
- Sync alerts: none for transient, one on reaching the limit, one per driveFull pause; never contain note content.
- Grant flow: popup closed before vs after `requesting`; 60 s expiry.
- Migrations from previous-version fixtures.

The **Google fake** implements the endpoints in §7.4 in memory (files, permissions, Docs body as paragraphs, named ranges, revision IDs) and can inject lost replies, revision conflicts, 429, quota, trashed files and unauthorized files.

### 15.3 End-to-end (Playwright, unpacked dev build, Google fake via request interception)

Save on a normal page; text box selection; whitespace-only; same-origin iframe; password field ignored; strict-CSP page toast; screenshot crop at 150% zoom; quick switcher; Move to…; delete/undo; search and filters; export zip contents (unzipped and checked); save-latency and popup-latency measurements against the targets in §13; axe accessibility scan of each popup view.

`perf.spec.ts` runs in its own Playwright project that starts after all other specs, with one worker, because parallel workers distort timings by up to 3×. "Cold" means the first save after the worker boots (Playwright can't force a fully stopped worker). The fixture option `grantClipboardRead` is opt-in and used only by perf, so the copy-fallback save can be timed.

The e2e fixture (`test/e2e/fixtures.ts`) loads a temp copy of `dist/dev/` with `oauth2` removed from the manifest (`key` kept, so the extension ID is unchanged): with a real OAuth client ID from `.env.local`, Playwright's Chrome for Testing refuses to load the unpacked extension. E2E uses the Google fake, so `chrome.identity.getAuthToken` can't work there and specs that connect Google stub `chrome.identity`.

### 15.4 Manual checklist (before each release)

Google Docs page (fallback A), Chrome PDF viewer and a cross-site iframe (fallback B and right-click), `chrome://` and Web Store pages (badge, clipboard untouched), real Google account end to end (connect, append, image, move, rename, delete Doc in Drive → recreate, disconnect), Mac shortcut text, update from the previous store version with real data.

### 15.5 Must always have tests

Anything touching: the sync classifier and runner; `buildAppend`/`buildRemove`; DB migrations; the save `decide()` logic; clipboard handling; notebook name rules; message sender check; any change to the manifest's permissions (snapshot test).

CI runs `check` (tsc + ESLint + Prettier), unit, integration and e2e on every push; the build fails if bundle budgets are exceeded.

---

## 16. Decisions log

| Decision | Context | Alternatives considered | Why this one | Trade-offs accepted |
|---|---|---|---|---|
| **No backend; pure extension** | PRD forbids eazy-notes servers, accounts, analytics | Small backend for sync/image hosting | Nothing in the PRD needs one; privacy rule forbids it | Image insertion needs a temporary public Drive link; no server-side error visibility |
| **SW is the only writer** | Two tabs can save at once; P-10 | Each context writes its own records; `navigator.locks` | One place for rules and transactions; IDB serialises overlapping transactions | Popup actions need a message round trip (~ms) |
| **IndexedDB for notes and queue** | Need Blobs, size, atomic multi-record writes; P-11 suggested `chrome.storage` for the queue | `chrome.storage.local` for everything | Note + queue op in **one transaction** is what makes "a save is never lost" true | Extra `idb` dependency; schema migrations to maintain |
| **Image bytes in separate stores** | Popup must open < 300 ms with 500 images (P-22) | Blob inside the note row | List reads never touch image bytes | Three writes per image note (still one transaction) |
| **One global FIFO queue + limits** | Save order per Doc (FR-32); one bad note mustn't block (D-22) | Per-notebook queues | No per-Doc bookkeeping; trivial ordering | A slow notebook delays others briefly; acceptable at ~1 write/s |
| **Ops read targets at run time** | Moves and notebook deletes of unsynced notes | Store target notebook/Doc in each op and rewrite the queue | Moves/deletes never edit the queue | Ops must handle "note gone" or "notebook changed" when they run |
| **Named ranges as hidden markers** | Find a note again for moves; avoid duplicates after lost replies (P-13, P-14) | Search by text; store indices; no dedupe | Named ranges move with text edits | Depends on prototype check 6; fallback: moves only append, rare duplicates |
| **`requiredRevisionId` + `docCache`** | User may edit the Doc between our read and write | Re-read the whole Doc every append | Correct and cheap: one small read per append | Up to 3 refetches when the user is typing in the same Doc |
| **Temporary public Drive link for images** | Docs only inserts images from a fetchable URL (P-9) | External image host; base64 (unsupported) | Stays in the user's Google account | Image is link-public for seconds; cleanup list mitigates crashes |
| **Chrome `getAuthToken`, `drive.file`** | M-36, D-3 | `launchWebAuthFlow` with our own token storage; broader Drive scope | Chrome stores/refreshes tokens; non-sensitive scope means no security audit | Only Chrome's signed-in account (accepted, P-17); can't see hand-made Docs (P-16) |
| **Quick switcher = popup view** | Must work on `chrome://` and PDFs (M-18, D-21) | In-page dialog | Works everywhere, no page CSS clashes | Appears top-right, not centred; needs `action.openPopup` (prototype check 2) |
| **Offscreen document for clipboard and zip** | SW has no DOM, clipboard or blob URLs | Opening a hidden tab; popup doing it | Purpose-built MV3 API, invisible | Lifecycle to manage (one doc, 60 s idle close) |
| **TypeScript strict** | Seven contexts exchange messages; an AI agent writes the code | JS + JSDoc `@ts-check` (same checks, no build step, clumsier; the fallback if TS tooling blocks); plain JS (fastest start, prototype only) | Cross-context protocol bugs become compile errors | Needs `tsc --noEmit` alongside esbuild |
| **No UI framework** | Few small views; popup speed target | React/Preact/Lit | Smallest bundle, no framework conventions to learn | More manual DOM code; mitigated by small component functions |
| **esbuild + tsc** | Need bundling and type checking | Vite, webpack, Rollup | Simplest config for multiple entry points; fast | No dev server/HMR (reload the extension instead) |
| **`idb` + `fflate` added to Turndown** (deviation: sources said one runtime dependency) | An AI agent writes the code; IDB transaction lifetimes and zip CRC/headers are easy to get subtly wrong | Raw IndexedDB; hand-written zip | Well-tested, tiny, widely used | Two more pinned dependencies to update |
| **ESLint (`no-floating-promises`) and GitHub Actions** (not in sources) | Un-awaited promises in a SW can be killed mid-write | `tsc` only | Catches the exact bug class that loses saves | Lint config to maintain |
| **Sync alerts via `chrome.notifications`** | Page toast can't appear without a gesture (NFR-3, D-24) | All-sites access to show page toasts | Keeps the minimal-permission promise | One install warning ("Display notifications") |
| **Hard delete of notebooks; clear Doc links on their notes** | M-21: old Doc untouched; same name later continues the old Doc | Soft delete with Doc ownership | Name immediately reusable; old Doc never written again by moves | A later notebook with the same name finds the old Doc by name (intended) |
| **Message RPC + BroadcastChannel** | Popup needs replies and live updates | Long-lived ports; `chrome.storage.onChanged` | Simple request/reply; broadcast reaches all open pages | Two mechanisms instead of one |
| **Google fake for tests** | Sync is the riskiest code; real Google in CI needs secrets and is flaky | Mock each fetch; record/replay | Behavioural fake covers lost replies, conflicts, quotas | The fake can drift from Google: manual real-account checklist each release |

---

## 17. Decided against

| Not used | Reason |
|---|---|
| Any backend, database server, serverless function or proxy | PRD forbids eazy-notes servers; nothing requires one. |
| Analytics, telemetry, crash reporting (Sentry etc.) | NFR-4. "Copy debug info" replaces it. |
| Content scripts or host permissions | NFR-3: no site access before a gesture. |
| Remote code: CDN scripts, `gapi` client, remote config, `eval` | NFR-10 and Web Store policy. |
| UI frameworks (React, Vue, Svelte, Lit) and CSS frameworks | A few small views; bundle size and popup speed. |
| State management libraries (Redux, Zustand) | IndexedDB is the state; the popup re-reads on broadcast. |
| Schema validation libraries (Zod etc.) | ~14 message types; hand-written type guards are enough and keep the SW bundle small. |
| `googleapis` / Google client libraries | Node-only or remote-loaded; a few REST calls are simpler. |
| `chrome.storage` for notes or the queue | No multi-key atomic transactions with Blobs; breaks "a save is never lost". |
| `navigator.locks` / cross-context locking | The single writer + in-memory single-flight flag in the SW is enough. |
| Per-notebook sync queues | Global FIFO + limits is simpler and meets ordering (D-22). |
| Batching many notes into one Docs write | One note per write keeps named ranges, retries and errors per note; 1 write/s is fast enough. |
| Resumable/chunked image uploads | Upload copies are capped (≤ 25 MP), so single multipart requests suffice. |
| Two-way sync, Docs change watching, push notifications from Google | PRD: one-way sync. |
| `debugger` permission or a bundled PDF viewer for PDF auto-copy | D-20: install warning + yellow bar, or a large bundle. |
| `launchWebAuthFlow` / storing refresh tokens / other Google accounts | D-3, P-17; more code and token-handling risk. |
| Real formatting in Docs, AI cleanup, tags, auto rules, editing notes | PRD "Not doing" / "Later". `markdown` is stored so FR-43 can be added later. |
| Automatic Doc splitting | D-9. |
| A staging environment | No backend to stage; unlisted draft + manual checklist cover it. |
| Automated Web Store publishing from CI | Would need store credentials in CI for a rare, manual release. |
| Monorepo / multiple packages | One deployable; one `package.json`. |
| Service-worker-side Turndown or zip code | Keeps the SW small for save latency. |
| Rust / Go / Kotlin compiled to WASM | Still needs JS glue for every Chrome API, and nothing here is CPU-bound. |
| Plain JavaScript (no types) | Untyped cross-context messages hide bugs; fine for the throwaway spike only. |

---

## 18. Risks & open questions

Prototype items are R-1…R-25 below; T-2.2 and T-2.3 run them. Every fallback is accepted in advance (D-30) except R-5, R-20 and R-21, which have none: a failure there is escalated to the user. The recommended answer is what to do if the prototype doesn't settle it.

| # | Risk / unknown | Impact | Recommended answer |
|---|---|---|---|
| R-1 | Google Docs/Sheets/Slides and canvas apps copy their selection when the extension calls `execCommand('copy')` (M-06) | One-key saves in Docs | Prototype first. Per-site fallback to "Ctrl+C (⌘C on Mac) then shortcut". |
| R-2 | `chrome.action.openPopup()` from a command handler opens the popup reliably (M-18, M-08) | Quick switcher and permission hand-off | Prototype; probe the failure modes: no focused window, popup already open, called outside a user gesture. Fallback when `openPopup()` rejects: on scriptable pages show the in-page switcher, drawn top right inside the page; where that's impossible, "!" badge + toast "Click the eazy-notes icon to switch notebooks" (grant: "…to finish setup", §8.3). The SW stays alive while the in-page switcher waits (keep-alive call every ~20 s, self-close after ~4 min; §6.3); a forced SW stop loses the pick, accepted. |
| R-3 | `clipboardRead` works as an optional permission requested from the popup, and the popup survives the prompt (M-08) | Copy fallback | Prototype. Fallback: request at install, or right-click only. |
| R-4 | Google API `fetch` from the SW works without host permissions | Install warning | Prototype. Fallback: `https://www.googleapis.com/*` host permission + store text update. |
| R-5 | `insertInlineImage` accepts a briefly link-shared Drive file URL (M-40) | Screenshots in Docs | Works (T-2.3): use `uc?export=download&id=<fileId>` (backup `lh3.googleusercontent.com/d/<fileId>`), never `?alt=media` (§6.4). The image still renders after the file is deleted; the Doc keeps the dead Drive URL as its source URI. |
| R-6 | Named ranges survive edits around them (M-19, P-14) | Moves, duplicate prevention | Prototype. Fallback: moves only append, retries accept rare duplicates. |
| R-7 | `drive.file` still sees the folder after a reinstall (M-38) | Continuity | Prototype. Fallback: new folder; old Docs stay in Drive. |
| R-8 | `allFrames:true` under `activeTab` reaches `about:blank` frames (Docs' text-event iframe) and skips cross-site frames cleanly | Save decision logic | Works (T-2.2): the `about:blank` frame is reached and reports focus; cross-site frames are skipped with no error. `decide()` checks the focused child frame before the top frame's `IFRAME` tag (§6.1 step 4). |
| R-9 | Cold SW save latency fits 200 ms on slower machines (M-22) | Speed target | Measure in the spike on a low-end machine, for both the normal path (≤ 200 ms) and the copy-fallback path (≤ 300 ms), cold and warm; if over, pre-warm with `runtime.onStartup` work and trim the SW bundle further. |
| R-10 | The SW receives the `online` event | Offline notes sync promptly | Confirmed (T-2.2): the SW gets no `online`/`offline` events, though `navigator.onLine` updates. Sync relies on alarms at backoff times plus popup-open kicks only. |
| R-11 | Offline detection is imprecise (captive portals, flaky Wi-Fi report "online") | Notes reaching ⚠ during a long bad connection | Accept: timeouts count, by design, so nothing is stuck forever; Retry adds the note at the end. |
| R-12 | The 80% warning counts characters only; image-heavy Docs slow down earlier (M-47) | Slow Docs before any warning | Accept for v1; note in the privacy/help text. Revisit if users report it. |
| R-13 | `turndown-plugin-gfm` is stable but rarely updated | Unmaintained dependency | Accept; it's small, bundled and only runs in pages. If it breaks, vendor the two rules we use (tables, strikethrough). Math (MathML/KaTeX) converts poorly and is saved as text. |
| R-14 | Google brand verification time and Web Store review rejections (P-26, P-27) | Release date | First reviews take a day to a few weeks. Most rejections are permissions without a clear reason or a privacy policy that doesn't match behaviour; §9.4 reasons and `site/privacy.md` cover both (M-49, M-50). Start verification as soon as the privacy policy is live; publish only after verification (PRD Done means). |
| R-15 | Google fake drifts from real API behaviour | Tests pass, production fails | Manual real-account checklist before each release; update the fake whenever a real-world bug is found. |
| R-16 | A link-public screenshot outlives the few seconds (crash + browser never restarts the SW) | Privacy (Key rules) | Cleanup runs on every sync run, startup and disconnect; random file names; document in the privacy policy. |
| R-17 | Users with Chrome sign-in disabled by policy can't connect | Can't sync | Clear message; local use + export still work (PRD "Not for" covers non-Google users). |
| R-18 | The toast can be shown on Chrome's PDF viewer pages | Save confirmation on PDFs | Works (T-2.2): the toast shows, so no badge fallback. Injection does not fail on PDFs and sees no selection, so §6.1 detects PDFs by `document.contentType` and sends them to fallback B. |
| R-19 | `drive.file` passes Google verification without a security audit | Release date | Not a spike; checked during T-9.4. Mitigation: plan for a longer review before release. |
| R-20 | `execCommand('paste')` works in the offscreen document | Copy fallback reads | Spike T-2.2. Fallback: escalate; right-click still works. |
| R-21 | The offscreen document can write `""` and arbitrary text via a `copy` event handler, and the sentinel is always removed, even when the clipboard held an image | Stale saves; clipboard left holding the sentinel | Spike T-2.2. Fallback: escalate; right-click still works. |
| R-22 | The `batchUpdate` reply includes the new revision ID (`docCache` depends on it) | One extra read per append | Works (T-2.3): the reply's `writeControl.requiredRevisionId` is the next revision. A stale revision gets HTTP 400 "…does not match the latest revision" (§10.2). Keep the `get(fields=revisionId)` fallback for a missing reply field. |
| R-23 | Insert size limit for very large text | Very long notes fail to sync | Spike T-2.3: one `insertText` into an empty Doc succeeded up to 1,535,937 characters; 1,550,000 failed with HTTP 400 `FAILED_PRECONDITION` "Precondition check failed.". That reply is per-note permanent "request too large" (§10.2). The M-47 warning stays at 0.8 × 1,020,000. |
| R-24 | A trashed Doc is still writable (why the trashed check exists) | Notes written into the trash unnoticed | Spike T-2.3. Keep the trashed check (§6.4 Discovery) either way. |
| R-25 | The token revoke POST to `oauth2.googleapis.com` works from the SW (CORS); R-4 covers `googleapis.com` only | Disconnect leaves the grant in place | Spike T-2.3. Fallback: failure ignored; `clearAllCachedAuthTokens` still signs out locally. |
| R-26 | Other people's sites will break selection reading, screenshots or the toast (P-28) | Saves fail on some sites | Accept. Mitigations: page-safety rules (NFR-8, §13), fallback messages (M-07, M-09), "Copy debug info" (M-52) for reports. |
| Q-1 | Root `PRD.md` vs empty `docs/AI/PRD.md` | Two places for the source of truth | Resolved: `PRD.md` moved to `docs/AI/`; links updated. |

---

## 19. PRD coverage

| PRD ID | Delivered by | Notes |
|---|---|---|
| M-01 | `sw/commands.ts` → `sw/save.ts`, `page/probe.ts`, `page/capture.ts`; manifest command `save-selection` | Key changeable in Chrome (§9.4) |
| M-02 | `install.ts` (context menu, `contexts:['selection']`), `save.ts` | `info.selectionText` fallback when capture can't run |
| M-03 | `page/capture.ts` (Turndown + GFM), `notes.markdown` | Plain text for fallback / PDF / frames |
| M-04 | `page/probe.ts` (text box selection, password detection through shadow roots) | |
| M-05 | `save.ts` decide + validation, `copy.ts` | |
| M-06 | `sw/fallback.ts` mode A, `page/capture.ts` `copy()`, `offscreen/clipboard.ts` | Prototype R-1 |
| M-07 | `fallback.ts` mode B, right-click path | |
| M-08 | Optional `clipboardRead`, Popup – permission request (`grant`), `pendingSave`, `permissions.onAdded` (§8.3) | Prototype R-2, R-3 |
| M-09 | `storage.session.lastFallbackHash`, sentinel check | |
| M-10 | `notes` store fields | |
| M-11 | `page/ui.ts` overlay, `sw/screenshot.ts` | |
| M-12 | `captureVisibleTab`, `shared/crop.ts`, `images` store | |
| M-13 | Overlay 5×5 rule; capture rate-limit → `capture-rate-limited` | |
| M-14 | `thumbs` store, `viewer/` | |
| M-15 | `notebooks` id `'inbox'`, `install.ts`, SW Inbox guard | |
| M-16 | `notebookPicker` component (dropdown, switcher, move), `createNotebook` / `moveNote` with `newNotebookName` | |
| M-17 | `storage.local.activeNotebookId` | |
| M-18 | Popup switcher view, `popupIntent`, `action.openPopup`, `page/switcher.ts` fallback, `lastUsedAt` sort, toast "Now saving to …" | Prototype R-2 |
| M-19 | `moveNote`, `move` op, `buildRemove`, named ranges, `contentHash` | Prototype R-6 |
| M-20 | `renameNotebook`, `rename` op → Drive `files.update` | |
| M-21 | `deleteNotebook` transaction, Popup – confirm | |
| M-22 | `page/ui.ts` toast, `copy.ts` | |
| M-23 | Toast error codes, `sw/badge.ts` | |
| M-24 | Popup – note list (`list.ts`, `noteRow.ts`), `byCreated` / `byNotebookCreated` | |
| M-25 | `noteRow.ts` source link (http/https/file only) | |
| M-26 | `deleteNote` / `undoDelete`, `deletedAt`, `deletedOp`, `sweep`, status slot | |
| M-27 | In-memory search in `list.ts` | |
| M-28 | `listFilter` (`normalizeFilter`), `notes.sync`, flat filter in `list.ts` | |
| M-29 | `header.ts` (top bar, inline New notebook form, Drive card, warning bar), `google` state, queue counts | |
| M-30 | `header.ts` links from `notebooks.docId`, `google.folderId`, `driveSync` (greyed out with `aria-disabled`) | |
| M-31 | `list.ts` empty states, `commands.getAll()` via `copy.ts` | |
| M-32 | One dark theme in `popup.html` and `welcome.html`; footer credit in `popup/main.ts` (`DEVELOPER_URL`) | |
| M-33 | Popup – settings (`settings.ts`), `commands.getAll()`, `tabs.create('chrome://extensions/shortcuts')` | |
| M-34 | `export` / `exportDocs` messages, `downloadDialog.ts`, `offscreen/export.ts` (fflate), `google/drive.ts` `exportDocx`, `chrome.downloads` | |
| M-35 | Removed 2026-12-29 (no backup reminder) | |
| M-36 | `google/auth.ts`, manifest `oauth2` `drive.file` | |
| M-37 | `google/drive.ts` ensureFolder on connect, ensureDoc on first append | |
| M-38 | Discovery by `appProperties` and name (§6.4, §7.4) | Prototype R-7 |
| M-39 | `buildAppend`, `sanitize` | |
| M-40 | Image append op, `pendingDriveFiles`, `imageWidthCss` | Prototype R-5 |
| M-41 | Atomic note+op write, `queue` store, runner, `chrome.alarms` | |
| M-42 | `notes.sync`, `noteRow.ts` icons, `retryNote` | |
| M-43 | Classifier global pause, `google.status='reconnect'`, account check | |
| M-44 | `syncReason` codes + header states, `copy.ts` | |
| M-45 | `disconnectGoogle` (§8.4) | |
| M-46 | Classifier recreate class, `notices` | |
| M-47 | `buildAppend` size check, `notices` | Characters only (R-12) |
| M-48 | `welcome/` (three steps; reuses `googleSection`, `fallbackSwitch`), `onInstalled` | |
| M-49 | `site/` privacy policy, served by Cloudflare at `eazy-notes.udbhavsai.com` | |
| M-50 | Store listing (outside the codebase), §9.4 permission reasons, manifest snapshot test | |
| M-51 | `SUPPORT_URL` in Settings and listing | |
| M-52 | `getDebugInfo`, `errorLog` | |
| M-53 | `sw/alerts.ts`: `chrome.notifications`, badge, `pendingAlerts`, `watchNotConnectedBadge()` (no "!" while `driveSync` is off) | |
| M-54 | `driveSync` key, `setDriveSync` message, `runner.ts` `mayRun()`, Drive card switch | |
| M-55 | Settings Remove card, `choiceDialog.ts`, `export {uninstall: true}`, `management.uninstallSelf` | |

**Gaps:** none in the design. Coverage of M-06, M-08, M-18, M-19, M-38 and M-40 depends on prototype results (R-1–R-7), each with an accepted fallback except M-40 (R-5), which has no fallback within the PRD's no-server rule; R-5 passed in T-2.3. M-49 and M-50 are release work rather than code; the architecture provides the hosting (`site/`) and the inputs (permission table, privacy guarantees) they need.
