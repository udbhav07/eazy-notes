# eazy-notes: Requirements (draft v0.2)

A Chrome extension (Manifest V3) that saves text selections, AI chat Q&A and region screenshots into topic **notebooks** with one key press. Notes are stored locally and can optionally sync, one way, to one Google Doc per notebook inside a single Google Drive folder.

**How to review this file**
- Tick `[x]` next to each requirement you accept. Strike it out or write a comment next to it if you don't.
- Requirements I added or changed beyond your notes are marked **(NEW)** or **(CHANGED)**.
- Section 9 lists **open decisions**. They need an answer before design starts.
- Section 8 lists **problems and risks** I found. Some of them change the requirements, and I've noted where.

---

## 1. Scope at a glance

| Release | What's in it |
|---|---|
| **MVP** | Text capture (hotkey + right-click), AI Q&A capture, region screenshot, notebooks + quick switcher, toast, popup list/search/delete, Markdown export to a folder, backup reminder, Google Docs sync (one Drive folder, one Doc per notebook) |
| **v1.1** | AI cleanup, tag/comment at save, edit note, filter by site/tag, move note also in Docs, automatic notebook rules |
| **Out of scope** | Sync across devices (except through Docs), accounts, mobile app, Firefox/Safari/Edge/Brave, flashcards/spaced repetition, two-way Docs sync |

---

## 2. Concepts and glossary

| Term | Meaning |
|---|---|
| **Note** | One saved item: text, Q&A or image, plus its page title, URL, timestamp and notebook. |
| **Notebook** | A named collection of notes on one topic ("React", "System Design"). There's always an **Inbox**. |
| **Active notebook** | The notebook every hotkey or right-click save goes to. It's chosen in the popup or the quick switcher. |
| **Doc** | The Google Doc that mirrors one notebook. All Docs live in one Drive folder. |
| **Sync queue** | Notes saved locally that are still waiting to be written to their Doc. |

---

## 3. Functional requirements: MVP

### 3.1 Text capture

- [ ] **FR-1** Pressing a keyboard shortcut (default `Ctrl+Shift+S`, `Cmd+Shift+S` on Mac) saves the selected text on the current page. The user can change it in `chrome://extensions/shortcuts`.
  - *Acceptance:* select text → press the hotkey → the note appears in the popup within 200 ms, in the active notebook.
- [ ] **FR-2** The right-click menu on a selection shows **"Save to eazy-notes"** and saves the selection.
  - *Acceptance:* the menu item appears only when text is selected.
- [ ] **FR-3** Each note stores: text (or image), page title, URL, timestamp, notebook ID, type (`text` / `qa` / `image`) and sync status.
- [ ] **FR-4** (CHANGED, see FR-37) A brief confirmation appears on the page without stealing focus from the page or moving the cursor.
- [ ] **FR-5** If nothing is selected, no note is created and the toast says **"Nothing selected"**.
  - *Acceptance:* whitespace-only selections also count as "nothing selected".
- [ ] **FR-35 (NEW, from your notes)** Each selection becomes its **own new paragraph** (new line) in the notebook's Doc. Selections are never merged into one paragraph with earlier notes.
  - See open decision **D-1** on whether every selection also gets its own heading.

### 3.2 AI chat capture

- [ ] **FR-6** On `claude.ai` and `chatgpt.com`, a **"Save Q&A"** action saves the last user question and the AI's answer together as one note.
  - (CHANGED: how it's triggered) To avoid asking for site access at install, I recommend triggering it from the right-click menu ("Save last Q&A", shown only on those two sites) and from a button in the popup, rather than a button injected into the chat page. See **D-4** and problem **P-6**.
- [ ] **FR-7** Code blocks (with language), lists, headings, bold/italic and links are kept as **Markdown**, not flattened to plain text.
  - See **D-5** on whether ordinary text selections also keep formatting.

### 3.3 Region screenshot

- [ ] **FR-19** A second hotkey (default `Ctrl+Shift+X`) dims the page and shows a crosshair. Dragging draws a rectangle. `Esc` cancels.
  - *Acceptance:* the dim layer and rectangle aren't visible in the final image (see **P-12**). The page doesn't scroll or react to clicks while the overlay is open.
- [ ] **FR-20** Only the rectangle is captured and saved, unchanged (PNG), as an image note with page title, URL, timestamp and notebook.
  - *Acceptance:* the crop is pixel-accurate on 100%, 125%, 150% and 200% display scaling and at page zoom levels other than 100%.
- [ ] **FR-21** The popup shows image notes as thumbnails. Clicking one opens it full size in a new tab.
- Limits (accepted, not bugs): only the visible part of the tab is captured, not other apps or areas you'd have to scroll to. It doesn't work on `chrome://` pages, the Chrome Web Store or other extension pages.

### 3.4 Notebooks

- [ ] **FR-29** The user can create notebooks. There's always an **Inbox**, which can't be deleted.
- [ ] **FR-30** The popup has an **active notebook** dropdown. Every hotkey or right-click save goes to the active notebook.
- [ ] **FR-36 (NEW, from your notes) Quick notebook switcher.** A third hotkey (proposed `Ctrl+Shift+E`, see **D-2**) opens a small dialog on top of the current page:
  - It lists notebooks with the active one highlighted, filters as you type, and you move with `↑`/`↓`, pick with `Enter` and close with `Esc`.
  - It has a "Create notebook "<typed text>"" option when nothing matches.
  - Once you pick one, it becomes the active notebook, and all following text and image saves go there until you change it again.
  - It must not steal the page's text selection. After it closes, the selection is still there, so you can switch and then save.
  - Fallback: on pages where the dialog can't be shown (`chrome://`, Web Store, PDF viewer), the hotkey opens the toolbar popup with the notebook dropdown focused.
- [ ] **FR-31** The popup's note list can be filtered by notebook (default: active notebook; option: "All notebooks").
- [ ] **FR-32** A note can be moved to another notebook (locally only in MVP; the copy already in the old Doc stays there, see **P-17**).
- [ ] **FR-38 (NEW, my proposal) Rename and delete a notebook.**
  - Rename also renames its Doc in Drive.
  - Delete asks for confirmation and moves its notes to Inbox. Its Doc stays in Drive untouched.
  - Cross it out if you don't want it in the MVP. Without it, a typo in a notebook name is permanent.

### 3.5 Save confirmation (toast)

- [ ] **FR-37 (NEW, from your notes)** After every save, a small **black** notification appears in the **bottom-right** corner of the page with **"Added to <notebook> notes"** (for example "Added to React notes").
  - It shows for about 2 seconds, then fades out. A second save restarts the timer instead of stacking toasts.
  - It doesn't take focus or block clicks, and screen readers announce it (`aria-live="polite"`).
  - The page's CSS can't change how it looks, and it can't change the page's CSS (Shadow DOM).
  - Same style for errors: "Nothing selected", "Can't save on this page", "Screenshot cancelled" isn't shown (Esc is silent).
  - Fallback where the page can't be touched: the toolbar icon shows a ✓ badge for 2 seconds.

### 3.6 View and manage (popup)

- [ ] **FR-8** The popup lists notes newest first: a snippet (first ~2 lines) or a thumbnail, the source title, relative time ("5 min ago") and sync status icon.
- [ ] **FR-9** Clicking a note's source opens its original URL in a new tab.
- [ ] **FR-10** A single note can be deleted (with undo for ~5 seconds instead of a confirm dialog). Deleting locally does **not** remove it from the Doc (one-way sync, see **P-16**).
- [ ] **FR-11** Notes are searchable by text (case-insensitive substring match on text, page title and URL), within the current notebook filter.

### 3.7 Export and backup

- [ ] **FR-12 / FR-33** Export as Markdown, either for **one notebook** or **all notebooks**. The file is grouped by notebook, then by source page, then in time order.
- [ ] **FR-22 (CHANGED)** Export uses `chrome.downloads` to write into a real folder:
  ```
  Downloads/eazy-notes/
    eazy-notes-2026-12-01.md      (or eazy-notes-React-2026-12-01.md)
    images/<note-id>.png
  ```
  The Markdown links images by relative path (`![](images/<note-id>.png)`). See **P-14** for the "Save as…" prompt problem.
- [ ] **FR-23** The popup shows **"Last backup: 12 days ago"** with a one-click **Export now**. It turns amber after 7 days (threshold to confirm in **D-9**). "Never" is shown if there's been no export.

### 3.8 Storage

- [ ] **FR-13** Notes are stored locally (`chrome.storage.local`, images possibly in IndexedDB, see **P-10**). No eazy-notes account and no eazy-notes server.
- [ ] **FR-14** Notes survive browser restarts and extension updates.
  - Known gap: **uninstalling the extension deletes all local notes**. Docs sync (FR-24+) and export (FR-22) are the backups.
- [ ] Storage has no 10 MB cap (`unlimitedStorage` permission).

### 3.9 Google Drive and Docs sync

- [ ] **FR-24** A **"Connect Google"** button in the popup signs in with the user's Google account (`chrome.identity.getAuthToken`, scope `drive.file` only).
- [ ] **FR-34 (NEW, from your notes) One Drive folder.** On connect, the extension creates a folder **`eazy-notes`** in My Drive. Each notebook is one Google Doc in that folder, **named after the notebook** ("React", "System Design", "Inbox"). Opening the folder in Drive shows all notebooks.
  - The Doc is created the first time a note in that notebook syncs, not when the notebook is created (no empty Docs).
  - Popup: each notebook has an "Open in Google Docs" link, and there's an "Open Drive folder" link.
- [ ] **FR-25** Each note is appended to the end of its notebook's Doc. Proposed layout (depends on **D-1**):
  ```
  ## 1 Dec 2026, 14:05 · React docs – useEffect          ← heading (shows in Docs outline)
  Source: https://react.dev/reference/react/useEffect     ← link
  <selected text, one paragraph per selection>             ← FR-35
  <or the image>
  ──────────                                              ← divider (see P-9)
  ```
- [ ] **FR-26** Notes are always saved locally first and then synced. If offline or the API fails, they wait in a queue and retry with backoff (for example 30 s, 2 min, 10 min, then every 30 min) and after the browser restarts. A save is never lost because of sync.
  - Notes are written to a Doc **in the order they were saved**.
- [ ] **FR-27** Each note shows its status: ✓ synced, ⏳ pending, ⚠ failed (with **Retry**). The popup header shows a count when anything is pending or failed.
- [ ] **FR-28** **"Disconnect"** stops syncing and revokes the token. Local notes and the Docs in Drive stay as they are. Notes saved while disconnected are marked "not synced". On reconnect, the user is asked whether to sync them (see **D-8**).
- [ ] **FR-39 (NEW, needed for robustness)** If a notebook's Doc or the folder has been deleted or trashed in Drive, the next sync creates a new one instead of failing forever, and tells the user once.

---

## 4. Functional requirements: v1.1

- [ ] **FR-15** AI cleanup rewrites a raw capture into a short note (Concept / Why / Example) using the user's own API key, stored locally. Off by default.
- [ ] **FR-16** Optional tag or one-line comment at save time.
- [ ] **FR-17** Edit a note's text in the popup (local only; the Doc isn't updated).
- [ ] **FR-18** Filter notes by source site or tag.
- [ ] **FR-32b** Moving a note also moves it in Docs.
- [ ] **FR-40** Automatic notebook rules, for example "anything from react.dev goes to React".

---

## 5. Keyboard shortcuts

Chrome lets an extension suggest **at most 4** default shortcuts. We'd use all four:

| # | Command | Proposed default (Win/Linux) | Mac |
|---|---|---|---|
| 1 | Save selection | `Ctrl+Shift+S` | `Cmd+Shift+S` |
| 2 | Region screenshot | `Ctrl+Shift+X` | `Cmd+Shift+X` |
| 3 | Quick notebook switcher | `Ctrl+Shift+E` (D-2) | `Cmd+Shift+E` |
| 4 | Open popup | none by default (user can set one) or `Ctrl+Shift+Y` | |

If another extension already uses a key, Chrome silently doesn't assign it. The popup should detect unassigned shortcuts (`chrome.commands.getAll`) and show "Set shortcut" linking to `chrome://extensions/shortcuts`.

---

## 6. Non-functional requirements

| ID | Requirement | Check |
|---|---|---|
| [ ] **NFR-1** | A local save (text or image) finishes, with toast, in **< 200 ms** on a normal page. Sync happens later in the background. | Measure hotkey → toast |
| [ ] **NFR-2** | Everything except Docs sync and AI cleanup **works offline**. | Turn off network and use all features |
| [ ] **NFR-3 (CHANGED)** | **Minimal permissions.** No "read and change all your data on all websites" at install. Final list in section 7. | Install warning shows only what's in section 7 |
| [ ] **NFR-4 (CHANGED)** | **Privacy:** no note content leaves the browser **unless the user connects Google (FR-24) or turns on AI cleanup (FR-15)**. With Google connected, it goes only to Google's Drive/Docs APIs. No analytics or telemetry. | Network log shows no other requests |
| [ ] **NFR-5** | **Data safety:** two saves at the same moment (two tabs, two windows) both survive. No save is lost to a race (see **P-11**). | Concurrent save test |
| [ ] **NFR-6** | **Popup speed:** the popup opens and shows the first notes in < 300 ms with 5,000 text notes and 500 images. Images load lazily. | Seeded test data |
| [ ] **NFR-7** | **Accessibility:** popup and switcher are fully keyboard-usable with visible focus. The toast is announced to screen readers. Text contrast meets WCAG AA. | Keyboard-only walkthrough |
| [ ] **NFR-8** | **Doesn't break pages:** injected UI (toast, overlay, switcher) uses Shadow DOM and is removed completely when closed. No global listeners left behind. | Test on 10 popular sites |
| [ ] **NFR-9** | **Browser support:** Chrome (current and previous stable). Docs sync is Chrome-only. Edge/Brave are not supported targets. | |
| [ ] **NFR-10** | **No remote code** (Web Store rule). All code ships in the package. No CDN libraries. | |
| [ ] **NFR-11** | **Sync limits:** stays under Google API quotas (Docs API ~60 writes/min per user) by batching and serialising writes. | |
| [ ] **NFR-12** | **Doc size:** warn the user when a Doc gets close to Google's limits (see **P-19**). | |

---

## 7. Permissions (final list, CHANGED)

The list in the original NFR was written before export, screenshots and Docs sync were added. The full list now is:

| Permission | Why | Install warning? |
|---|---|---|
| `storage` | Save notes | No |
| `unlimitedStorage` | Remove the 10 MB cap (images) | No |
| `contextMenus` | Right-click "Save to eazy-notes" | No |
| `activeTab` | Read the selection / take a screenshot **only on the tab where you pressed the hotkey or used the menu** | No |
| `scripting` | Inject the selection reader, toast, overlay and switcher into that tab | No |
| `downloads` | Export to `Downloads/eazy-notes/` | **Yes**: "Manage your downloads" |
| `identity` | Google sign-in | No (Google shows its own consent screen) |
| `alarms` | Retry the sync queue when the background worker has been stopped | No |
| `oauth2` block in manifest | Client ID + `drive.file` scope | n/a |
| `optional_host_permissions`: `https://claude.ai/*`, `https://chatgpt.com/*` | Only if we inject a "Save Q&A" button into the chat page (D-4). Asked at runtime, not at install. | Only when the user opts in |

Calls to `googleapis.com` should work without a host permission because Google's APIs allow cross-origin requests. This has to be confirmed in the first prototype.

---

## 8. Problems, risks and limits

Severity: 🔴 must be solved in design · 🟠 needs a decision or workaround · 🟢 known limit, just document it.

### Capture

- **P-1 🟠 Selections the page doesn't expose.** `window.getSelection()` doesn't return text in these cases:
  - **Google Docs** (draws text on a canvas), **Chrome's PDF viewer** and some web apps (Figma, Notion canvas areas): no text, so we show "Can't read the selection here".
  - **Text inside `<input>`/`<textarea>`**: needs a separate path (`selectionStart/End`). Easy, must be built.
  - **Cross-origin iframes** (embedded editors, some docs sites): `activeTab` doesn't cover them. The right-click menu still works there because Chrome passes `selectionText` directly, so right-click is the fallback.
- **P-2 🟢 Restricted pages.** No injection, no screenshots on `chrome://`, the Web Store, other extensions' pages, `view-source:` and (by default) `file://` URLs. We show a badge/error instead of a toast.
- **P-3 🟠 Right-click gives plain text only.** `info.selectionText` loses formatting and newlines. To keep Markdown (FR-7) we must inject a script and read the selection's HTML instead. Right-click with injection is slower but still under 200 ms.
- **P-4 🟠 Hotkey conflicts.** `Ctrl+Shift+S` and `Ctrl+Shift+X` are free in Chrome itself, but some sites and other extensions use them. Extension commands win over page shortcuts while focus is on a page, so a site's own `Ctrl+Shift+S` stops working. Chrome may also refuse a suggested key if another extension already has it (section 5).
- **P-5 🟢 Max 4 shortcuts.** We're at the limit. Anything new (for example "Save Q&A" hotkey) means dropping one or leaving it unassigned by default.

### AI chat capture

- **P-6 🔴 Injecting a button needs site access.** A "Save Q&A" button inside claude.ai/chatgpt.com means a content script that runs on those sites all the time. That needs host permission, which shows an install warning ("Read and change your data on claude.ai and chatgpt.com") and conflicts with NFR-3. Options in **D-4**.
- **P-7 🔴 Chat sites change their HTML often.** Finding "the last question" and "the last answer" depends on their DOM structure, which changes without notice. Expect breakage every few months. Mitigation: keep selectors in one small file, fall back to "select it yourself and use the normal hotkey", and show a clear error ("Couldn't find the conversation") rather than saving garbage.
- **P-8 🟠 HTML → Markdown conversion.** Code blocks, lists, tables and math (KaTeX) need a converter. Writing a small one ourselves covers code, lists, headings, links, bold/italic. Tables and math are harder. A library (Turndown, ~10 KB) would be bundled locally, which is allowed. See **D-5**.

### Google Docs sync

- **P-9 🟠 The Docs API has no "insert divider" request.** A horizontal line can't be inserted through the API. Workarounds: a bottom border on the last paragraph (`updateParagraphStyle` → `borderBottom`, looks like a divider) or a text line like `────────`. I recommend the border.
- **P-10 🔴 Images can only be inserted from a public URL.** The Docs API's `insertInlineImage` fetches the image from a URL. It can't take the bytes directly. Workaround from your notes:
  1. upload the PNG to the `eazy-notes` folder in Drive (for example `eazy-notes/_images/`),
  2. briefly share it as "anyone with the link",
  3. insert it into the Doc (Google copies it in),
  4. remove the sharing (and optionally delete the file).

  Risks: for a few seconds the screenshot is reachable by anyone who has its unguessable link. If the extension crashes between steps 2 and 4, the file stays public. **Mitigation:** keep a list of "shared, not yet unshared" files and clean them up on every startup. Also, Google limits inserted images to 50 MB and 25 megapixels, which a normal screenshot is well under. See **D-6**.
- **P-11 🔴 Lost writes when two saves happen at once.** If notes are stored as one big array, two tabs saving at the same moment can each read the old array and the second write erases the first note. Design must make every save go through one place (the background service worker) or store each note under its own key.
- **P-12 🔴 The overlay would appear in the screenshot.** `captureVisibleTab` captures what's on screen, including our dim layer and rectangle. The overlay must be fully hidden and the page repainted (wait for two animation frames) before capturing. Also, Chrome allows only about **2 captures per second**, so very fast repeated screenshots will fail and must show an error, not crash.
- **P-13 🟠 High-DPI and zoom.** The crop rectangle must be multiplied by `devicePixelRatio`, which includes both display scaling and page zoom. Must be tested at several zoom levels (FR-20 acceptance).
- **P-15 🔴 Background worker stops after ~30 s.** Manifest V3 service workers are shut down when idle, so a `setTimeout` retry loop gets killed. The sync queue must be stored in `chrome.storage` and retries must use `chrome.alarms` (minimum period 30 s).
- **P-16 🟢 Sync is one-way.** Edits, deletes and moves in the extension don't change the Doc, and edits in the Doc never come back. This must be clear in the UI (for example a line in Settings: "Changes you make in Google Docs stay in Docs").
- **P-17 🟢 Moving a note (FR-32) leaves the old copy in the old Doc.** The new notebook's Doc gets a copy only if we sync it again. Decide in **D-7**.
- **P-18 🟠 Duplicate paragraphs after retry.** If a Doc write succeeds but the response is lost (network drops), the retry appends the note again. Mitigation: before retrying, check the Doc's revision (`writeControl.requiredRevisionId`) or search the end of the Doc for the note's ID in a hidden marker. Simplest acceptable option: accept a rare duplicate and document it.
- **P-19 🟠 Doc limits.** A Google Doc can hold about 1.02 million characters and gets slow with many images (roughly a few hundred). Notebooks help, but a busy "Inbox" can hit this. Options: warn at 80%, or automatically start "Inbox (2)". See **D-10**.
- **P-20 🟠 User changes the Doc or folder in Drive.**
  - Renamed: fine, we track by file ID, not name.
  - Moved to another folder: fine with `drive.file`.
  - Trashed or deleted: next write fails with 404. Handled by FR-39.
  - User creates a Doc by hand called "React" in the folder: the extension can't see it (`drive.file` only sees files the extension created), so it creates its own. Two "React" Docs then exist. Document this.
- **P-21 🟠 Sign-in only works in Chrome, with a signed-in Chrome profile.** `getAuthToken` needs the user signed into Chrome itself. If they aren't, Chrome prompts them to sign in to the browser, which some users don't want. Alternative (`launchWebAuthFlow`) works without browser sign-in and in Edge/Brave but needs more code (token refresh). See **D-3**.
- **P-22 🟠 Google Cloud setup and review.**
  - You need a Google Cloud project, the Docs + Drive APIs enabled, an OAuth consent screen and a **Chrome extension OAuth client ID**, which is tied to the extension's ID.
  - During development the extension ID changes with the folder path unless the manifest has a fixed `key`. We need to pin it, or the client ID stops matching.
  - While the consent screen is in **"Testing"** mode, only listed test users (max 100) can sign in.
  - For a public release, Google requires a privacy policy URL, a homepage and verified domain. `drive.file` is a non-sensitive scope, so review is lighter than for full Drive access.
- **P-23 🟢 Token expiry.** Tokens last about an hour. On a 401 the extension must drop the cached token (`removeCachedAuthToken`) and retry once before marking the note failed.

### Storage and export

- **P-14 🟠 Export may prompt once per file.** If the user has Chrome's "Ask where to save each file before downloading" turned on, exporting 40 images opens 40 "Save as" dialogs. Options in **D-11**: one `.md` with images embedded as base64 (one file, but large and some viewers handle it badly), a single `.zip` (one file, needs a small zip writer, about 100 lines with no compression), or keep separate files and warn.
- **P-24 🟠 Images in `chrome.storage.local` are slow to list.** Storing screenshots as base64 strings makes them ~33% bigger, and loading the note list would read every image. Design should keep note metadata and image data apart (images in IndexedDB as Blobs, or under separate keys loaded on demand).
- **P-25 🟢 Uninstall deletes everything.** Chrome deletes the extension's storage on uninstall. We can't prevent it, only reduce the damage: Docs sync, export and the backup reminder (FR-23). A short line in the popup's settings should say so.
- **P-26 🟢 API key stored in plain text (v1.1).** The AI cleanup key sits in `chrome.storage.local` unencrypted. Other extensions can't read it, but anyone with access to the computer's profile folder can. Acceptable for v1.1, but it should be documented.

### Publishing

- **P-27 🟠 Chrome Web Store review.** Needs a privacy policy (mandatory because of Google sign-in and user data), a clear single purpose, and a justification for each permission. `downloads` and the OAuth scope get the most questions.

---

## 9. Open decisions (answer these before design)

| ID | Question | Options | My recommendation |
|---|---|---|---|
| **D-1** | How do several selections from the **same page** look in the Doc? | **a)** Every selection gets its own heading + source + divider (as FR-25). **b)** A heading + source once per page, then each new selection is a new paragraph under it until you save from a different page or 30 minutes pass. | **b**, because it matches "each selected text goes to a new line" and keeps the Docs outline readable. |
| **D-2** | Quick switcher hotkey | `Ctrl+Shift+E`, `Ctrl+Shift+Y`, `Alt+Shift+N`, other | `Ctrl+Shift+E` (free in Chrome, easy to reach next to S and X). |
| **D-3** | Google sign-in method | **a)** `getAuthToken` (simple, Chrome only, requires Chrome profile sign-in). **b)** `launchWebAuthFlow` (works without profile sign-in and in Edge/Brave, more code). | **a** for MVP, as in your notes. |
| **D-4** | How is "Save Q&A" triggered? | **a)** Right-click item + popup button only, no site access needed. **b)** Also a button injected into the chat, after the user grants access at runtime. **c)** Button injected always (install warning). | **a** for MVP, **b** later. |
| **D-5** | Keep formatting (Markdown) for **normal** selections too, or only for Q&A? | Markdown everywhere / plain text for normal selections | Markdown everywhere. It's the same converter. |
| **D-6** | After an image is inserted into the Doc, what happens to the Drive copy? | Delete it / keep it private in `eazy-notes/_images/` | Keep it private, so there's a full-size original in Drive. |
| **D-7** | Moving a note to another notebook after it synced | Local only (MVP) / also append to the new Doc | Local only for MVP, as written. |
| **D-8** | On reconnect, sync notes saved while disconnected? | Ask / always / never | Ask once with a count ("Sync 12 notes saved while disconnected?"). |
| **D-9** | Backup reminder threshold | 7 / 14 / 30 days; also shown if Docs sync is on? | 7 days, and hidden while Docs sync is on and healthy. |
| **D-10** | A Doc is near its size limit | Warn only / auto-create "Notebook (2)" | Warn at 80% for MVP. |
| **D-11** | Export format with images | Folder of files / one zip / one md with embedded images | One zip (single download, no prompts). |
| **D-12** | Toast wording when the notebook name already ends in "notes" (e.g. "React notes") | "Added to React notes notes" / drop the extra word / "Added to «React notes»" | Drop the duplicate word. |
| **D-13** | Do you want FR-38 (rename/delete notebook) in MVP? | Yes / v1.1 | Yes. |

---

## 10. Typical flows (for checking that nothing is missing)

1. **Start reading something new:** `Ctrl+Shift+E` → type "rea" → `Enter` (React is active) → toast "Active notebook: React".
2. **Save text:** select a paragraph → `Ctrl+Shift+S` → black toast bottom-right "Added to React notes" → note stored locally → a moment later its status turns ✓ and a new paragraph appears in the "React" Doc in Drive's `eazy-notes` folder.
3. **Screenshot:** `Ctrl+Shift+X` → drag → image saved → toast "Added to React notes" → image appears in the React Doc.
4. **AI answer:** on chatgpt.com → right-click → "Save last Q&A" → toast → note with Markdown code blocks.
5. **Offline:** save 5 notes on a train → all show ⏳ → back online → they sync in order → ✓.
6. **Review:** open the Drive folder `eazy-notes` → one Doc per notebook → each Doc's outline lists every source page.

---

## 11. Next step

Once you've ticked the requirements and answered D-1 to D-13, the design phase will cover: storage layout (notes, images, queue), message flow between the page, background worker and popup, the Docs write format, popup and switcher UI, and a list of tasks in build order.
