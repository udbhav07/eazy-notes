# eazy-notes: Design

Implements [REQUIREMENTS.md](REQUIREMENTS.md). IDs (FR-n, NFR-n, P-n, D-n) refer to that file. The design is language-neutral; section 1 recommends a language.

---

## 1. Language and tooling

Chrome extensions run JavaScript (and WebAssembly). Every option compiles to JavaScript.

| Option | Assessment |
|---|---|
| **TypeScript (strict)** | Typed Chrome APIs (`@types/chrome`) and a typed message protocol across 7 contexts. Most cross-context bugs become compile errors. **Recommended.** |
| JavaScript + JSDoc `// @ts-check` | Same checking with no build step; clumsier syntax. Good fallback. |
| Plain JavaScript | Fastest start; untyped messages between contexts are where bugs hide. Prototype only. |
| Rust/Go/Kotlin → WASM/JS | Still needs JS glue for every Chrome API; nothing here is CPU-bound. Not recommended. |

**Recommended stack**
- TypeScript, **no UI framework** (a few small views; plain DOM).
- **esbuild** to bundle, plus **`tsc --noEmit`** in `npm run check` and CI (esbuild strips types without checking them).
- **Vitest** + **fake-indexeddb** for unit tests; **Playwright** for end-to-end (loads the unpacked extension; the popup is tested by opening `popup.html` in a tab).
- One runtime dependency: **Turndown + GFM plugin** (HTML→Markdown, ~30 KB, bundled; runs only in the page).
- Node version pinned (`.nvmrc`). Two manifests from one source: **dev** (with `key`, to pin the extension ID for the OAuth client) and **store** (without `key`; the Web Store rejects it).

---

## 2. Components

```
  hotkeys / right-click
          │
          ▼
 ┌───────────────────── Service worker (SW) ─────────────────────┐
 │ command & menu handlers · save pipeline · sync engine         │
 │ Google client · cleanup · badge · ONLY writer of data         │
 └──┬───────────────┬──────────────────┬───────────────┬─────────┘
    │executeScript  │BroadcastChannel  │runtime msgs   │fetch (CORS)
    ▼               ▼ 'db'             ▼  / ports      ▼
 ┌──────────────┐ ┌──────────────────┐ ┌────────────┐ ┌──────────────┐
 │ Page scripts │ │ Popup · Welcome ·│ │ Offscreen  │ │ Google Drive │
 │ probe ·      │ │ Viewer pages     │ │ clipboard ·│ │ v3 · Docs v1 │
 │ capture ·    │ │ (read IndexedDB, │ │ export zip │ └──────────────┘
 │ ui (toast,   │ │  send commands)  │ └────────────┘
 │ overlay)     │ └──────────────────┘
 └──────────────┘
```

| Context | Lifetime | Job |
|---|---|---|
| **Service worker** | wakes on events, sleeps after ~30 s idle | All writes; save pipeline; sync engine; Google calls; injects page scripts; badge; sync alerts (§5.5) |
| **probe** (page) | one function call per frame | Has a non-whitespace selection (incl. text boxes)? has focus? focused element? password field? |
| **capture** (page) | injected into one chosen frame | Selection → `{plain, markdown}` (Turndown); `execCommand('copy')` for fallback A |
| **ui** (page) | injected on demand | Toast (FR-18) and screenshot overlay (FR-9) |
| **Offscreen document** | created on demand, closes itself after 60 s idle | Clipboard read/write; export zip + blob URL (revokes its own URLs) |
| **Popup** | while open | Views: list, notebook picker, settings, grant, confirm |
| **Welcome page** | tab on install | FR-37 (reuses settings components) |
| **Viewer page** | `viewer.html?id=` tab | Full-size image (FR-11); reads the blob from IndexedDB itself |

### 2.1 Manifest

```
permissions:          storage, unlimitedStorage, contextMenus, activeTab, scripting,
                      downloads, identity, alarms, clipboardWrite, offscreen, notifications
optional_permissions: clipboardRead
oauth2.scopes:        https://www.googleapis.com/auth/drive.file
host_permissions:     (none)
commands:             save-selection Ctrl+Shift+S · screenshot Ctrl+Shift+X ·
                      switch-notebook Ctrl+Shift+E · _execute_action (no default)
```
Exactly REQUIREMENTS §8 (NFR-3). No content scripts. Incognito: Chrome's default (the extension is off in incognito unless the user allows it in Chrome's extension settings).

---

## 3. Data

### 3.1 Storage locations

**IndexedDB `eazy-notes`** (SW writes; other pages read):

| Store | Key | Indexes | Contents |
|---|---|---|---|
| `notebooks` | `id` | `byNameKey` (unique) | Notebook |
| `notes` | `id` | `byNotebookCreated`, `byCreated` | Note (no image bytes) |
| `thumbs` | `noteId` | | ~240 px PNG Blob (list view) |
| `images` | `noteId` | | full PNG Blob, unchanged (FR-10) |
| `queue` | `seq` (auto-increment) | | QueueOp |
| `pendingDriveFiles` | `fileId` | | `{fileId}` (NFR-12 list) |

Every page sets `db.onversionchange = () => db.close()` so an open popup never blocks an upgrade (NFR-13).

**`chrome.storage.local`** (small, persistent): `settingsVersion`, `activeNotebookId`, `listFilter` (`'active'|'all'`), `google {status, email, permissionId, folderId, screenshotsFolderId, pausedReason?}`, `docCache {notebookId → {docId, revisionId, endIndex, endsEmpty}}`, `lastExportAt` (set only by an all-notebooks export, D-27), `pendingAlerts {syncFailed?: count, driveFull?: true}` (for the next save toast and the badge, §5.5), `notices[]` (one-time banners), `errorLog[]` (last 20 `{at, opKind, class, reason}`, never content or URLs).

**`chrome.storage.session`** (memory, cleared on browser restart): `popupIntent {view, at}`, `pendingSave {tabId, frameId, mode, at}`, `lastFallbackHash`.

### 3.2 Records

```
Notebook  { id, name, nameKey, docId?, createdAt, lastUsedAt }
Note      { id (ULID), notebookId, type: 'text'|'image', plain, markdown?,
            title, url, createdAt, deletedAt?, deletedOp?,
            sync: 'pending'|'synced'|'failed', syncReason?,
            docId?, rangeName?, contentHash? }
QueueOp   { seq, kind: 'append'|'move'|'rename', noteId?, notebookId?,
            status: 'ready'|'running'|'waiting'|'failed',
            attempts, kills, firstTriedAt?, nextAt, lastReason? }
```

- `append` stores no target: the engine reads `note.notebookId` when it runs. `move` stores no source: it reads `note.docId` (the Doc the note was last written to). So moves and notebook deletes never rewrite the queue.
- Named range for a write is always `en_<noteId>_<op.seq>`, computed from the running op. On success it is saved in `note.rangeName` (used only to remove the note on a later move).
- `contentHash` = SHA-256 of the sanitised text exactly as written (§6.1).
- Display: `pending` shows ⏳ when connected and "will sync when you connect" otherwise.

---

## 4. Flows

### 4.1 Install and startup

- `onInstalled` (every reason): `contextMenus.removeAll()` then create "Save to eazy-notes" with `contexts:['selection']`; open/upgrade IndexedDB; migrate `chrome.storage` by `settingsVersion`.
- `onInstalled` (install): create **Inbox**, set it active, open the welcome tab.
- `runtime.onStartup`: account check (§6.5), kick sync.
- All listeners (`commands`, `contextMenus`, `alarms`, `permissions.onAdded`, `runtime.onMessage`, `runtime.onConnect`, `identity.onSignInChanged`, `downloads.onChanged`, `onInstalled`, `onStartup`) are registered synchronously at the SW's top level.

### 4.2 Save selection (FR-1, FR-2, FR-4, FR-7, FR-8, NFR-1)

```
hotkey ─► SW onCommand('save-selection')               (activeTab granted)
  0. restricted page (tab.url is chrome:, chrome-extension:, edge:, about:, view-source:,
     the Chrome Web Store, or file: without access)  → "!" badge. Never touches the clipboard.
     tab.url unknown → run the probe; if injection then fails → "!" badge (no clipboard read).
  1. probe: executeScript({target:{tabId, allFrames:true}}, probe)
       → per frame that accepted injection: {frameId, hasFocus, selLen (trimmed),
         activeTag, isPassword, isCanvasLike}
       selLen for <input>/<textarea> uses selectionStart/End on value; types that throw
       (email, number) report unreadable.
  2. decide:
     a. a frame has selLen > 0 (prefer hasFocus)        → capture in that frameId     → 4
     b. focused field is a password field                → toast "Nothing selected"
     c. no selection, top activeTag ∈ IFRAME/EMBED/OBJECT → fallback B (cross-site frame, PDF)
     d. no selection, focus is canvas-like (a focused CANVAS, or Docs' text-event iframe)
                                                          → fallback A
        (a contenteditable with an empty selection is NOT canvas-like: Gmail, Notion and
        Slack must get "Nothing selected", not the permission prompt)
     e. otherwise                                         → toast "Nothing selected"
     f. injection fails on a non-restricted page (PDF viewer)  → fallback B
  3. fallbacks: §4.3
  4. capture → {plain, markdown}; trimmed plain empty → "Nothing selected"; title/url from tab
  5. one IDB transaction: put note (sync 'pending'), add QueueOp append
  6. inject ui → toast "Added to <Notebook> notes"  (✓ badge if injection fails)
     + if pendingAlerts is set: second line with the alert message (§5.5), then clear it
  7. post 'db' change; kick sync engine (not awaited)
```

- Right-click: `contextMenus.onClicked` gives `frameId`; capture runs there when allowed, else `info.selectionText` is saved as plain text (loses line breaks; P-3).
- Password detection walks `activeElement` through shadow roots; `type=password` or `autocomplete` in `current-password|new-password|one-time-code` (FR-7).
- `activeNotebookId` is checked on every save; a missing notebook falls back to Inbox.
- **Latency budget (NFR-1):** normal path ≤ 200 ms: SW cold wake ~50 ms (SW bundle ≤ 150 KB: no Turndown, no zip), probe ~20 ms, capture ~30 ms, IDB ~5 ms, toast ~20 ms. Fallback path ≤ 300 ms including offscreen creation, which starts in parallel with the probe when step 2 is likely to choose a fallback. Both measured in the spike.

### 4.3 Copy fallback (FR-8, D-19, D-20)

Needs optional `clipboardRead`. All clipboard access is in the offscreen document via `document.execCommand('paste'|'copy')` on a hidden textarea (offscreen documents never have focus, so `navigator.clipboard` doesn't work there).

```
if clipboardRead not granted:
   pendingSave = {tabId, frameId, mode:'A'|'B', at}; popupIntent = {view:'grant', at}
   toast "One-time setup needed"; action.openPopup()
       (rejects → toast "Click the eazy-notes icon to finish setup"; the grant intent
        stays valid for 60 s, like pendingSave)
   grant view opens a runtime port 'grant'; [Allow] posts 'requesting' on the port, then calls
       permissions.request() synchronously in the same click handler
   SW permissions.onAdded → pendingSave fresh (< 60 s) and tab still active → run mode
   'Not now', or request() resolves false → grant view posts 'denied' → toast in tabId:
       "Can't read the selection here. Use right-click → Save to eazy-notes"; clear pendingSave
   port disconnects BEFORE 'requesting' (popup closed without choosing) → same toast
   port disconnects AFTER 'requesting' (Chrome's prompt closed the popup) → keep waiting for
       onAdded until pendingSave expires (60 s); on expiry → same toast

mode A (page reachable: Docs, canvas apps):
   prev = offscreen.read()                 (offscreen memory only; never stored or logged; "" if
                                            the clipboard held an image or nothing)
   offscreen.write(sentinel)               (random string)
   capture.copy() in the focused frame     (the page's own copy handler fills the clipboard)
   text = offscreen.read(); offscreen.write(prev)   (always, also when text == sentinel)
   text == sentinel → the page didn't copy → toast "Press <copy key> first, or right-click → Save to eazy-notes"
   Offscreen writes use a 'copy' event handler (clipboardData.setData('text/plain', s) +
   preventDefault) triggered by execCommand('copy'), so any string, including "", can be written
   and the sentinel never stays on the clipboard.
mode B (PDF viewer, cross-site frame):
   text = offscreen.read()
   text empty or hash(text) == lastFallbackHash → same toast
both: text.trim() empty → "Nothing selected"; else save as plain text;
      lastFallbackHash = hash(text); toast "Added to X notes: "<first words>…"" (FR-18)
```

`ensureOffscreen()`: one document with reasons `[CLIPBOARD, BLOBS]`, guarded by a module-level promise plus `runtime.getContexts`. It closes itself after 60 s without messages; an export keeps it open until the SW reports the download finished.

### 4.4 Screenshot (FR-9..FR-11)

```
hotkey ─► SW: restricted page → "!" badge; else inject ui.overlay
overlay: removes any eazy-notes toast; full-viewport fixed layer, dim + crosshair;
         blocks wheel, keys (except Esc) and pointer events on the page; Esc → cancel silently;
         drag < 5×5 CSS px → cancel; else → {rect, innerWidth}; remove layer; await 2× rAF
SW: dataUrl = captureVisibleTab(windowId, {format:'png'})   (rate limit → toast "Too fast, try again")
    bitmap = createImageBitmap(await (await fetch(dataUrl)).blob())
    scale = bitmap.width / innerWidth            (covers OS scaling and page zoom)
    crop on OffscreenCanvas → full PNG (unchanged, FR-10) + ~240 px thumb
    IDB tx: note(type image) + images + thumbs + QueueOp → toast → kick sync
```

### 4.5 Notebooks, switcher, move, delete

- **Switcher hotkey:** SW checks `runtime.getContexts({contextTypes:['POPUP']})`.
  - Popup already open → post `{show:'switcher'}` on the BroadcastChannel.
  - Else set `popupIntent {view:'switcher', at}` and `action.openPopup()`. The popup uses an intent only if it is < 2 s old (grant: < 60 s) and clears it.
  - `openPopup` rejects → clear the intent, "!" badge + toast "Click the eazy-notes icon to switch notebooks".
- **Pick / create:** `setActive(id)` or `createNotebook(name)` (1–60 chars, trimmed, unique case-insensitive). SW sets `lastUsedAt` and toasts "Now saving to X" in the tab that had focus (badge if it can't).
- **Move (FR-16):** never changes the active notebook. SW updates `note.notebookId`.
  - Not yet synced: nothing else (the append reads the notebook at run time).
  - Synced: add a `move` op.
  - Append in flight: after it succeeds, the engine compares `note.notebookId` with the notebook it wrote for and adds a `move` op if they differ.
  - Popup shows "Moved to X notes" in the status slot.
- **Delete note (FR-21):** one transaction sets `note.deletedAt`, removes the note's queued op (if not `running`) and keeps a copy in `note.deletedOp`. **Undo** (5 s) clears `deletedAt` and puts the op back with its original `seq` (explicit key), so order is kept and nothing waits. If the op was already running, the note may still reach the Doc; the undo bar then shows "Deleted here. Still in Google Docs." once it turns synced. A sweep in the SW (on start, and when the popup sends `sweep` on open) removes notes deleted > 5 s ago with their images.
- **Rename notebook (FR-17):** update name; always add a `rename` op (at run time it is skipped if the notebook still has no Doc). **Inbox can't be renamed or deleted** (UI hides the actions; SW rejects them).
- **Delete notebook (FR-17):** confirmation, then one transaction: delete the notebook row (hard delete, so the name can be reused), move its notes to Inbox, **clear `docId`/`rangeName`/`contentHash` on its synced notes** (its Doc is never touched again; a later move only appends), drop its `rename` ops, set Inbox active if needed. A later notebook with the same name finds the old Doc by name and continues it (FR-30).

---

## 5. Sync engine (FR-29..FR-36, NFR-5, NFR-11)

### 5.1 Ordering model

**One global FIFO queue.** The head is the oldest op that is not `failed`. Only the head runs. Every Doc gets notes in save order (FR-32) with no per-Doc bookkeeping. Attempt limits (§5.3) make sure one bad op can never stall the queue.

### 5.2 Runner

```
kick(): if running { rerun = true; return } ; running = true
loop:
  step 0 (first iteration): cleanup pendingDriveFiles (§6.2); account check once per run (§6.5)
  if google.status != 'connected' or pausedReason → (driveFull: alarm +30 min) stop
  head = first op by seq with status in {ready, waiting, running}
  if none → confirm in the same transaction; clear alarm; stop
  if head's note is missing → delete the op; continue
  if head's note has deletedAt → move the op into note.deletedOp (Undo restores it); continue
  if head.nextAt > now → wait: setTimeout if < 30 s and SW awake, plus alarm at nextAt; stop
  persist head.status='running', attempts++, firstTriedAt ??= now   (before any network call)
  result = run(head)            (every fetch: AbortSignal.timeout(25 s))
  classify(result) → §5.3
finally: running=false; if rerun { rerun=false; kick() }
```

Triggers: new op, `alarms.onAlarm`, `runtime.onStartup`, `online` event, Retry buttons. On SW start, an op still `running` was killed mid-op: `kills++`, handled as transient.

### 5.3 Error classes

Classified on Google's `error.errors[0].reason` / `error.status`, not the HTTP code alone. One pure function, table-tested.

| Class | Examples | Effect | User sees |
|---|---|---|---|
| **Global pause** | 401 after one token refresh, `insufficientPermissions` (account-level), missing `drive.file` scope, account changed, `storageQuotaExceeded`, Chrome sign-in disabled | Stop; `google.status='reconnect'` or `pausedReason='driveFull'` (re-check every 30 min; entering driveFull raises a sync alert, §5.5) | Header: "Reconnect Google" / "Google Drive is full. Free space, then retry" + **Retry now** |
| **Transient** | network, timeout, 5xx, 429, `rateLimitExceeded`, `userRateLimitExceeded`, revision conflict ×3, SW killed | `waiting`, backoff 30 s → 2 m → 10 m → 30 m; 429 uses `Retry-After` (or 5 s → 60 s). **Limit:** 8 attempts, 5 kills or 24 h since `firstTriedAt` → becomes per-note permanent ("Couldn't sync after several tries"). **Being offline never counts:** a failed fetch while `navigator.onLine` is false, or a connection failure (fetch rejects with `TypeError` — DNS, connection refused — before any response), doesn't increase `attempts` or start `firstTriedAt`, so notes saved on a long trip all stay ⏳ (flow 4). **Timeouts always count** (`AbortSignal.timeout` → `TimeoutError`), so an upload that keeps timing out still reaches the limit and can't block the queue | Header: "Offline · N waiting" or "Syncing…" |
| **Per-note permanent** | 400 bad image, request too large, Doc over size limit, organisation blocks link sharing, attempt limit reached | Op `failed`, note ⚠ with reason; queue moves on; sync alert (§5.5) | ⚠ + Retry on the note; one-time notice for the organisation case |
| **Recreate** | Doc/folder 404 or `trashed`, `appNotAuthorizedToFile`, `insufficientFilePermissions` on a Doc | **append:** clear the ID, recreate, notice (FR-35), retry. **move source:** skip the removal, continue with the append. **rename:** clear `docId`, drop the op | Banner "React Doc was deleted in Drive, so a new one was created" |

**Retry** on a failed note re-adds its op with a new `seq` (end of the Doc, FR-32) and shows ⏳ at once. **Retry now** (header) clears `pausedReason`/`nextAt` and kicks the runner.

**Rate limit (NFR-11):** token bucket in the Google client, ~1 write/s and ~5 reads/s. 100 offline notes drain in ~2–3 minutes.

### 5.4 Ops

| Op | Steps |
|---|---|
| `append` | ensure folder (trashed check) → ensure Doc for `note.notebookId` (trashed check once per Doc per run) → write text or image (§6) → note `synced`, `docId`, `rangeName`, `contentHash` → if the notebook changed meanwhile, add a `move` op |
| `move` | remove from `note.docId` (§6.4; skipped if the note has no `docId`) → append into the current notebook |
| `rename` | skip if no `docId`; else `drive.files.update(docId, {name})` |

### 5.5 Sync alerts (FR-33a, D-24)

Raised when an op becomes `failed` (per-note permanent, including the attempt limit) and when `pausedReason` becomes `driveFull`. Never while an op is still `waiting`.

1. `chrome.notifications.create(id, {type:'basic', iconUrl, title:'eazy-notes', message})`. Shown by the OS as **eazy-notes: <message>**.
   - id `'sync-failed'`: "N notes didn't sync. Open eazy-notes to retry." (N = count of `failed` notes; same id replaces the previous one).
   - id `'drive-full'`: "Google Drive is full. Notes are waiting to sync." Once per pause; cleared when the pause ends.
2. Badge "!" until the popup opens (popup open clears it).
3. `pendingAlerts` in `chrome.storage.local`; the next save's toast adds the same message as a second line, then clears it (§4.2 step 6). The page toast can't be shown earlier because there's no tab access outside a user gesture (NFR-3).

Rule-tested with the runner: a transient failure raises nothing; reaching the attempt limit raises one alert; driveFull raises one per pause.

---

## 6. Google Drive and Docs

### 6.1 Text append (FR-6, FR-31, D-1, D-13)

**Layout rule:** notes are separate paragraphs with one empty paragraph between them, and the Doc ends with exactly one empty final paragraph:
`[note][empty][note][empty]` — the last empty paragraph is the Doc's mandatory final paragraph.

1. **Sanitise:** `\r\n`/`\r` → `\n`; remove U+0000–U+0008, U+000B–U+001F (keep `\n`), U+E000–U+F8FF. Lengths are UTF-16 code units. `contentHash` uses this string.
2. **Read state cheaply:** `documents.get(fields=revisionId)`. If it equals `docCache.revisionId` → use cached `endIndex`/`endsEmpty`. Otherwise (user edited the Doc, or no cache) → `documents.get(fields=revisionId,documentStyle,body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content)))))` and compute `E` (last `endIndex`) and `endsEmpty` (final paragraph has no text).
3. **Lost-reply check (P-14):** only when `op.attempts > 1`: `documents.get(fields=namedRanges)` and look for `en_<noteId>_<op.seq>`. Found → already written → done.
4. **Build one `batchUpdate`** with `writeControl.requiredRevisionId` — pure function `buildAppend(state, text, rangeName)`, unit-tested:

   | Doc state | Insert at `E−1` | Result |
   |---|---|---|
   | new/empty Doc (body is only the final `\n`) | `text + "\n"` (at index 1) | `[text][empty]` |
   | ends with an empty final paragraph | `"\n" + text + "\n"` | the old empty paragraph becomes the separator |
   | ends with text (user typed in the last paragraph) | `"\n\n" + text + "\n"` | `[user text][empty][text][empty]` |

   Then, over the range from the **first new paragraph** (never the user's own last paragraph; in the "ends with an empty final paragraph" case this includes that empty paragraph, which becomes the separator and may carry a leftover bullet) to the end: `updateParagraphStyle {namedStyleType: NORMAL_TEXT}, fields:'*'`, `deleteParagraphBullets`, `updateTextStyle {}, fields:'*'`. Then `createNamedRange(en_<noteId>_<op.seq>)` over the note text only (indices after the insert; requests apply in order).
5. **Success:** update `docCache` (revision from the reply's `writeControl`, or one `get(fields=revisionId)` if absent; `endIndex += inserted length`; `endsEmpty = true`).
6. **Revision mismatch:** refetch (step 2, full) and repeat, max 3, then transient.
7. **Size warning (FR-36):** if `E > 0.8 × 1,020,000` → one-time notice "X Doc is almost full".

### 6.2 Image append (FR-31, D-5, NFR-12)

1. **Upload copy:** scale to at most 2× the Doc's content width (~1250 px wide) and ≤ 25 megapixels; the local original stays unchanged (FR-10). Keeps uploads small and fast.
2. `files.generateIds` → add `{fileId}` to `pendingDriveFiles` → multipart `files.create` with that `id`, name `<random>.png`, parent = `screenshots` folder.
3. `permissions.create {type:'anyone', role:'reader'}` (organisation refusal → per-note permanent).
4. Same layout rule as §6.1: `insertInlineImage` at the computed index with the URI form confirmed by prototype check 5; `objectSize.width` = `min(content width, crop CSS width × 0.75)` pt (scale down only, never up); surrounding `"\n"`s; style reset; `createNamedRange` over the image.
5. `files.delete` → remove from `pendingDriveFiles`.

**Cleanup (NFR-12):** runner step 0 deletes every file in `pendingDriveFiles` (a 404 counts as deleted). Disconnect runs the same cleanup first (§6.5).

### 6.3 Discovery (FR-30, FR-35, P-16)

- **Folder:** created with `appProperties {eazyNotes:'root'}`; found with `appProperties has {key='eazyNotes' and value='root'} and trashed=false`, falling back to `name='eazy-notes' and mimeType=folder and trashed=false`; oldest `createdTime` wins. Not limited to My Drive root, so a folder the user moved is still found. `screenshots` subfolder: same, with value `'screenshots'`.
- **Doc:** `name='<escaped>' and '<folderId>' in parents and mimeType='application/vnd.google-apps.document' and trashed=false`; oldest wins; else create in the folder. Escaping: `\` → `\\`, `'` → `\'`.
- `drive.file` returns only files this app created, including from a previous install (prototype check 9).
- **Trashed check:** `files.get(id, fields=trashed)` for the folder before creating a Doc in it, and for each Doc once per runner run. Only `trashed` counts; a Doc or folder the user renamed or moved is still used (P-16).

### 6.4 Remove (move)

`documents.get(fields=namedRanges, body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content)))))` → find `note.rangeName` → missing, or its text no longer hashes to `contentHash` → skip (FR-16) → else one batch with `requiredRevisionId`: `deleteContentRange` over the note **plus its following separator paragraph** (never the Doc's final newline), `deleteNamedRange`. Update `docCache`.

### 6.5 Auth (FR-29, FR-33, FR-34)

- **Connect:** `status='connecting'` → `identity.getAuthToken({interactive:true})` → check `grantedScopes` includes `drive.file` → `about.get(fields=user(emailAddress,permissionId))` → store → `connected` → kick sync. Errors: "Chrome sign-in is turned off on this device" (policy), "Sign in to Chrome first", cancelled.
- **API calls:** `getAuthToken({interactive:false})`; 401 → `removeCachedAuthToken` → retry once → Global pause.
- **Account check:** on `runtime.onStartup`, on `identity.onSignInChanged`, and once per runner run — compare `permissionId`; different → pause with "Chrome is signed into a different Google account (x@…). Reconnect to use it." Folder/Doc IDs are cleared only when the user reconnects with the new account.
- **Disconnect:** wait for the running op to finish → run `pendingDriveFiles` cleanup → `POST https://oauth2.googleapis.com/revoke` (token in the form body; an unreadable response counts as done) → `identity.clearAllCachedAuthTokens()` → `status='disconnected'`.
- The extension never stores the token; URLs and `Authorization` values are scrubbed before anything goes into `errorLog`.

### 6.6 Export (FR-24, FR-25)

Popup → SW `export(notebookId|all)` → offscreen builds Markdown (notebook → source → time; Markdown escaped, only http/https links kept) and a store-only zip (`notes.md`, `images/<noteId>.png`) → returns a blob URL → SW `downloads.download({url, filename:'eazy-notes/eazy-notes-<safe name>-<YYYY-MM-DD>.zip'})` → on `downloads.onChanged` complete/interrupted → SW tells offscreen `{revoke: url}` → on complete of an **all-notebooks** export, set `lastExportAt` (D-27). Safe name: remove `/\:*?"<>|`, leading dots, trailing spaces.

---

## 7. User interface

### 7.1 Popup views

| View | Entry | Exit |
|---|---|---|
| **List** (default) | icon click | — |
| **Notebook picker** (switcher) | switcher hotkey; header dropdown | pick / create → closes popup (hotkey) or back to list; Esc |
| **Notebook picker** (move) | "Move to…" on a note | pick / create → list + "Moved to X notes"; Esc |
| **Settings** | ⚙ | back |
| **Grant** | copy fallback needs permission | Allow / Not now → closes |
| **Confirm** | delete notebook | Delete / Cancel |

Switcher, move dialog and header dropdown are **one component** `notebookPicker({current?, mode, onPick, onCreate})`: ARIA combobox (input + `role=listbox` + `aria-activedescendant`), most recently used first, the active notebook highlighted, in move mode the note's current notebook shown with `aria-disabled` ("current"), "Create "<text>"" when nothing matches, inline name errors.

### 7.2 Header

Active notebook dropdown · Google state · counts, always shown together, e.g. "Offline · 3 waiting · 1 didn't sync".

| State | Text | Action |
|---|---|---|
| Not connected | "Not connected · N will sync when you connect" | Connect |
| Connecting | "Connecting to Google…" | — |
| Syncing | "Syncing N…" | — |
| Offline / waiting | "Offline · N waiting" | Retry now |
| Paused: reconnect | "Reconnect Google" (+ reason) | Reconnect |
| Paused: Drive full | "Google Drive is full. Free space, then retry" | Retry now |
| Failed count > 0 | "· N didn't sync" (appended) | filter to failed |

### 7.3 List

- **Filter:** "Showing: <active notebook> ▾ / All notebooks / Didn't sync" (FR-15); defaults to the active notebook; search is scoped to it (FR-22); the header's "N didn't sync" link selects "Didn't sync".
- Newest first; first 100 rendered, more on scroll; text fields loaded once; search filters in memory (debounced 100 ms) on text, title and URL.
- Row: snippet or thumbnail (click → viewer), source title (opens the URL; http/https/file only), relative time, sync icon with a text label ("Synced", "Waiting to sync", "Sync failed: <reason>. Retry"), "Move to…", delete.
- Banners from `notices[]` (dismissible); backup reminder (FR-26) only when not connected, highlighted after 7 days.
- Status slot (`role=status`, Undo reachable by Tab): "Deleted." / "Deleted here. Still in Google Docs." / "Moved to X notes".
- Links when connected: "Open <notebook> in Google Docs" (hidden until the notebook has a Doc) and "Open Drive folder".
- Empty states: "No notes yet. Select text and press <current save shortcut>." / "No notes match".
- Live updates via `BroadcastChannel('db')`.

### 7.4 Settings and welcome (FR-23, FR-37)

Settings: Google (connect/disconnect/reconnect, email, Open Drive folder) · Notebooks (rename, delete; not for Inbox) · Shortcuts (all 4 commands from `commands.getAll()`, "not set" shown; a **Change** button per row opens `chrome://extensions/shortcuts` via `tabs.create`, since Chrome has no API to set shortcuts; values re-read each time the popup opens) · Copy fallback switch (reads `permissions.contains`; off → `permissions.remove`) · Export + last backup · About (one-way sync line, uninstall warning, support link to GitHub issues, privacy policy, Copy debug info, version).
Welcome reuses the Google, Shortcuts and Copy-fallback components; the pin hint shows only while `action.getUserSettings().isOnToolbar` is false.

### 7.5 Toast (FR-18)

One host element per page, Shadow DOM, built with `createElement`/`textContent` and `adoptedStyleSheets` (works on strict-CSP and Trusted-Types pages), `role=status aria-live=polite`, created empty and filled on the next frame, `pointer-events:none`, never focused, ~2 s then fade (no animation with `prefers-reduced-motion`), new text replaces old.

### 7.6 Copy table

All user-facing strings live in `shared/copy.ts`, unit-tested: "notes" isn't repeated; shortcut text uses ⌘ on Mac and the user's actual shortcut from `commands.getAll()`.

### 7.7 Accessibility and theme

Every view works by keyboard alone; visible `:focus-visible` ring; light/dark colour tokens checked to 4.5:1; popup follows `prefers-color-scheme`; toast always black.

---

## 8. Messages

Extension pages → SW, one typed union `{type, …}` → `{ok, data|error}`:
`setActive`, `createNotebook`, `renameNotebook`, `deleteNotebook`, `moveNote`, `deleteNote`, `undoDelete`, `sweep`, `retryNote`, `retryNow`, `connectGoogle`, `disconnectGoogle`, `export`, `getDebugInfo`. Port: `grant` (§4.3).
SW → pages: `BroadcastChannel('db')` with `{changed: noteIds|'all'}` or `{show:'switcher'}`; SW → offscreen: `read`, `write`, `buildExport`, `revoke`.
**Sender check:** the SW accepts these only when `sender.id === chrome.runtime.id` and `sender.url` starts with `chrome.runtime.getURL('')` (popup, welcome, viewer, offscreen). Page scripts carry the page's URL and are rejected.

---

## 9. Module layout

```
src/
  manifest.dev.json  manifest.store.json
  sw/        index.ts (top-level listeners) install.ts commands.ts save.ts fallback.ts screenshot.ts
             notebooks.ts restricted.ts sync/{runner,classify,ops}.ts
             google/{client,auth,drive,docs,buildAppend,buildRemove,rateLimit}.ts
             offscreenHost.ts badge.ts
  page/      probe.ts capture.ts (Turndown) ui.ts (toast + overlay)
  offscreen/ offscreen.html clipboard.ts export.ts zip.ts
  popup/     popup.html main.ts views/{list,settings,grant,confirm}.ts
             components/{notebookPicker,header,noteRow,statusSlot}.ts
  welcome/   welcome.html welcome.ts
  viewer/    viewer.html viewer.ts
  shared/    db.ts messages.ts types.ts copy.ts names.ts sanitize.ts
test/        unit/ e2e/ fakes/googleFake.ts fixtures/
```

`sync/runner.ts` takes `{db, google, now, sleep}` so it runs against the Google fake in tests.

---

## 10. Security and privacy

- Page-derived data (text, titles, URLs, Markdown) is rendered with `textContent` only; no `innerHTML` anywhere.
- Source links: only `http:`, `https:`, `file:` are opened.
- Message sender check (§8).
- Clipboard: read only during a fallback save on a non-restricted page; previous clipboard kept in offscreen memory only; sentinel check prevents saving stale content; `lastFallbackHash` in `storage.session`. Privacy policy notes that a restored clipboard comes back as plain text.
- Password fields never read (§4.2).
- Sync alert notifications contain counts and fixed text only, never note content, titles or URLs (they can show on the lock screen).
- Temporary Drive files: random names, link-public for seconds, always deleted (§6.2); privacy policy mentions this and that the Doc keeps the dead image URL.
- Tokens: never stored by us; revoke by POST; scrubbed from logs and debug info.
- Incognito: Chrome's default — off unless the user allows the extension in incognito; then it works as in normal windows. The privacy policy says that saves made in incognito (when allowed) are kept and synced like any other.

---

## 11. Testing

- **Unit (Vitest + fake-indexeddb):** error classifier table (incl. attempt/kill/24 h limits); `buildAppend` paragraph list after 3 appends from each start state (`"\n"`, `"X\n"`, `"X\n\n"`, heading X, bullet X, emoji/surrogates, stripped characters) and that the user's paragraph style is untouched; `buildRemove` (separator removed, final newline kept); sanitiser; crop scale; zip round-trip with a real unzip; copy table; name rules; Drive query escaping; restricted-URL list; runner ordering (transient holds the head, permanent moves on, limit demotes a stuck head, offline failures don't count toward the limit, killed op counted, delete+undo restores `seq`, head op of a deleted or missing note is dropped/parked); sync alerts (none for transient, one on reaching the limit, one per driveFull pause, never note content); last-backup reset only by all-notebooks export; grant flow (popup closed before vs after 'requesting'); migrations from fixture data N-1.
- **Google fake:** in-memory Drive/Docs for the endpoints used, including lost replies, revision conflicts, 429, quota, trashed files, unauthorized file.
- **E2E (Playwright):** save on a page; text box selection; whitespace-only selection; same-origin iframe; password field ignored; strict-CSP page toast; screenshot crop at 150% zoom; switcher; move; delete/undo; export zip contents.
- **Manual checklist:** Google Docs page, PDF viewer, cross-site iframe, chrome:// and Web Store pages (badge, clipboard untouched), real Google account, Mac shortcut text.

---

## 12. Build order

0. **Prototype spike** (throwaway): REQUIREMENTS §14 checks 1–9, plus:
   - `allFrames:true` under `activeTab`: are cross-site frames skipped, and are `about:blank` frames (Docs' text-event iframe) reached? If not, copy via `iframe.contentDocument` from the top frame.
   - `execCommand('copy')` from an injected script on Docs; `execCommand('paste')` in offscreen; writing `""` and arbitrary text via a `copy` event handler in offscreen (sentinel always removed, also when the clipboard held an image).
   - Popup surviving `permissions.request`; `openPopup` failure modes.
   - `insertInlineImage` URI form; `batchUpdate` reply contains the new revision ID; insert size limit for very large text; trashed Doc still writable.
   - Revoke POST from the SW (CORS).
   - Save latency: cold SW, normal path and fallback path.
1. Skeleton: manifests, esbuild, `tsc`, IDB layer with migrations, install flow, Inbox.
2. Queue + runner + classifier against the Google fake (text appends only).
3. Text save (probe/capture, hotkey + right-click, restricted pages) + toast + popup list with live updates.
4. Notebooks, picker, switcher, settings basics.
5. Screenshot + thumbs + viewer.
6. Delete/undo, search, list filter, move.
7. Real Google: auth, discovery, text append with `docCache`, rate limit.
8. Images to Docs + cleanup list.
9. Moves and renames in Docs; trashed/recreate; notices; sync alerts (§5.5).
10. Copy fallback + optional permission + grant view.
11. Export, backup reminder, welcome page.
12. Debug info, privacy policy, store manifest, listing, release.

---

## 13. Review record

Three independent reviewers (architecture/reliability, Chrome platform/Google APIs/security, product/UX/simplicity) reviewed this design over four rounds; in round 2 each answered the others' findings. All three signed off on this version. Claims about Chrome and Google API behaviour that couldn't be confirmed from documentation are listed in §12 step 0 and must be checked in the prototype. Decisions where they disagreed:

| Topic | Options raised | Chosen |
|---|---|---|
| Sync ordering | per-notebook lanes / one global queue | One global FIFO + attempt limits so one op can't stall it |
| Drive full | per-note failure / global pause | Global pause + Retry now |
| Screenshot cleanup | sweep folder / pre-generated IDs + list | Pre-generated IDs + list (matches NFR-12); also before disconnect |
| Offscreen lifetime | close after each use / keep open / ref-count | One doc, self-closes after 60 s idle |
| Popup updates | runtime messages / BroadcastChannel | BroadcastChannel |
| Wrong account | silently switch / pause | Pause + reconnect, detected by `permissionId` |
| Frame capture | top frame only / all frames | Probe all frames, capture in the chosen one |
| Doc append layout | several index rules proposed | Rule table in §6.1, unit-tested per start state |
| Doc reads | fetch whole Doc each time / cache | Revision check + cached end state |
| Batching appends | 20 per request / one per note | One per note + 1 write/s |
| Image upload | resumable chunks / single request | Single request; upload copy ≤ 2× Doc width and ≤ 25 MP |
| Note delete | wait in queue / remove + restore seq | Remove op, restore with original `seq` on Undo |
| Notebook delete | soft delete + Doc ownership / hard delete | Hard delete; clear Doc links on its notes |
| Folder lookup | My Drive root only / anywhere | `appProperties` tag, anywhere in Drive |
| Incognito | block / Chrome default | Chrome default |
| Sync alerts | page toast only / system notification / all-sites access | System notification "eazy-notes: <message>" + badge + toast at next save (D-24) |
| Locks | `navigator.locks` / in-memory flag | In-memory single-flight flag |
