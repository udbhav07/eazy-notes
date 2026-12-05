# eazy-notes: Requirements

A Chrome extension (Manifest V3) that saves text selections and region screenshots into topic **notebooks** with one key press. Notes are saved locally first, then copied one way into **one Google Doc per notebook**, all inside one Google Drive folder.

**Sections:** 1 product overview · 2 scope · 3 glossary · 4 MVP requirements · 5 later (v1.1) · 6 shortcuts · 7 non-functional requirements · 8 permissions · 9 problems and limits · 10 decisions · 11 public release · 12 typical flows · 13 next step · 14 prototype checks

---

## 1. Product overview

### 1.1 The real problem
While reading or learning (docs, articles, any web page), you want to keep the useful bits **without breaking your flow**, and later find them **organised by topic** in a place you already use.

What people do today: copy, switch to a Google Doc, find the right Doc, paste, switch back. That's 4 to 6 steps and a context switch per note, so most useful things never get saved.

**The product is "one key press, and it's in the right Google Doc."** Everything else is support.

### 1.2 Where it sits
Similar tools: Google Keep extension, Notion Web Clipper, Readwise/Glasp-style highlighters, Evernote clipper. They all keep your notes **in their own app**. eazy-notes' angle:
1. **Your notes live in plain Google Docs you own.** No new app to open, no account, no lock-in, readable on phone through Google Docs.
2. **Topic routing is set once per reading session** (quick switcher), not per note.
3. **Region screenshots** go into the same Doc as the text, in order.

### 1.3 What this means for scope
- **Google Docs is the main way you read your notes.** The popup is for checking that a save worked, fixing mistakes and searching. It doesn't need to be a full notes app.
- **Saving must never feel slow or fail.** Local-first save + background sync queue is a must, not a nice-to-have.
- **Anything that only exists locally and doesn't reach the Doc is lower priority** (for example editing a note). It confuses people when the Doc and the popup disagree. That's why moving a note also moves it in Docs.

---

## 2. Scope at a glance

| Release | What's in it |
|---|---|
| **MVP** | Text capture (hotkey + right-click, formatting kept locally as Markdown), region screenshot, notebooks + quick switcher hotkey, black toast, popup list/search/delete, move note to another notebook (also in Docs), notebook rename/delete, Google Docs sync (one Drive folder, one Doc per notebook, offline queue, sync alerts), zip export, settings view, welcome page |
| **v1.1** | AI cleanup, tag/comment at save, edit note, filter by site/tag, automatic notebook rules, real formatting (bold, lists, code font) in the Doc |
| **Out of scope** | Automatic copy in Chrome's PDF viewer (debugger permission or own PDF viewer), two-way Docs sync, sync of edits/deletes to Docs, accounts/servers, mobile app, Firefox/Safari/Edge/Brave, flashcards/spaced repetition |

---

## 3. Glossary

| Term | Meaning |
|---|---|
| **Note** | One saved item: text or image, plus its page title, URL, timestamp, notebook and sync status (stored locally). |
| **Notebook** | A named collection of notes on one topic. There's always an **Inbox**. |
| **Active notebook** | Where every save goes. Changed with the quick switcher or the popup. |
| **Doc** | The Google Doc that mirrors one notebook. Named exactly like the notebook. |
| **eazy-notes folder** | The one Drive folder that holds all the Docs, plus a `screenshots` subfolder used only while an image is being added to a Doc. |
| **Sync queue** | Changes waiting to be written to Google Docs: new notes, moves and notebook renames, in order. |

---

## 4. Functional requirements: MVP

### 4.1 Text capture

- **FR-1** `Ctrl+Shift+S` (`Cmd+Shift+S` on Mac) saves the selected text into the active notebook. Changeable in `chrome://extensions/shortcuts`.
  - *Done when:* select text → press the hotkey → toast appears and the note is in the popup within 200 ms.
- **FR-2** Right-click on a selection → **"Save to eazy-notes"** saves it the same way. The item appears only when text is selected. Formatting is kept where the page can be read directly; elsewhere (PDFs, embedded frames) Chrome's plain selected text is saved.
- **FR-3** Each note is stored **locally** with: text (or image), page title, URL, timestamp, notebook, type (`text` / `image`) and sync status. These are for the popup and export. **Only the text or image goes into the Doc.**
- **FR-4** If nothing (or only whitespace) is selected, no note is created and the toast says **"Nothing selected"**.
- **FR-5** Formatting in the selection (code blocks, lists, headings, bold/italic, links) is kept locally as **Markdown** and used in the export. Applies on every page where the selection can be read directly. Saves made through the copy fallback (FR-8) or right-click on PDFs/frames are plain text.
- **FR-6** Each selection becomes its **own new paragraph** in the Doc, never merged with earlier notes.
- **FR-7** Text selected inside a text box (`<input>`, `<textarea>`) is saved too. **Password fields are never read**: a selection there counts as "Nothing selected".
- **FR-8 The shortcut works everywhere, using a copy fallback.**
  - **Normal web pages:** the shortcut reads the selection directly (one key press, formatting kept).
  - **Pages where the selection can't be read directly** (Google Docs/Sheets/Slides, Figma and other canvas apps, Chrome's PDF viewer, frames embedded from other sites): the shortcut falls back to the **clipboard**:
    1. **Pages the extension can reach (Google Docs/Sheets/Slides, canvas apps):** the shortcut makes the page copy its own selection, the same way `Ctrl+C` would, then saves the copied text. Still one key press.
    2. **Chrome's PDF viewer and frames embedded from other sites** (Chrome doesn't let the extension run code inside them, so it can't copy for you): press `Ctrl+C`, then the shortcut. The shortcut saves what you just copied. **Or** right-click → **Save to eazy-notes**, which works there with no `Ctrl+C` and no permission.
  - Text saved this way is **plain text** (no Markdown formatting).
  - **Your clipboard is put back:** after the extension copies for you (case 1), your previous clipboard text is restored. (If your clipboard held an image, it isn't restored.)
  - **No stale saves:** if the clipboard still holds the same text the fallback saved last time, nothing is saved and the toast says **"Press Ctrl+C first, or right-click → Save to eazy-notes"**.
  - The toast shows the start of what was saved ("Added to React notes: "useEffect runs after…"") so a wrong save is obvious.
  - **Permission, asked only once and only if you need it:** reading the clipboard needs Chrome's clipboard permission. It's **not** asked at install. The first time the fallback is needed (or from a switch on the welcome page / settings: "Make the shortcut work in PDFs and Google Docs"), the toast says **"One-time setup needed"** and the eazy-notes popup opens with a short explanation and an **Allow** button, which shows Chrome's permission prompt (Chrome only shows it after a click inside the extension). The save is done right after you allow it. If you say no, the toast says "Can't read the selection here. Use right-click → Save to eazy-notes" and nothing else changes.
  - Right-click (FR-2) keeps working everywhere Chrome shows its own menu, without any permission.
  - The clipboard is read **only** when you press the shortcut on one of these pages. Never in the background.
  - Case 1 (making Google Docs and canvas apps copy their own selection) must be confirmed in the first prototype (section 14). If a site refuses, it falls back to case 2 (`Ctrl+C` first) for that site.

### 4.2 Region screenshot

- **FR-9** `Ctrl+Shift+X` dims the page and shows a crosshair. Drag a rectangle to capture. `Esc` cancels silently.
  - The page doesn't scroll or react to clicks while the overlay is open.
- **FR-10** Only the rectangle is saved, unchanged (PNG), as an image note in the active notebook.
  - *Done when:* the overlay isn't visible in the image, and the crop is pixel-exact at 100/125/150/200% display scaling and non-100% page zoom.
  - A rectangle smaller than 5×5 px counts as a cancelled click, not a note.
- **FR-11** The popup shows image notes as thumbnails. Clicking one opens it full size in a new tab.
- If you press the shortcut again too fast (Chrome allows about 2 screenshots a second), the toast says "Too fast, try again".
- Known limits: only the visible part of the tab; no `chrome://` pages, Chrome Web Store or other extension pages (the icon shows a "!" badge instead).

### 4.3 Notebooks

- **FR-12** The user can create notebooks from three places: the popup's notebook dropdown (**"New notebook…"**), the quick switcher (FR-14) and **Move to…** (FR-16). **Inbox** always exists and can't be deleted. It's the active notebook on first install.
- **FR-13** The popup has an **active notebook** dropdown. Every save goes to the active notebook. The active notebook is remembered across browser restarts.
- **FR-14 Quick notebook switcher.** `Ctrl+Shift+E` opens a small dialog at the **top right of the browser**, just under the eazy-notes toolbar icon (it's the extension's popup, opened in a compact "switcher" view):
  - search box focused straight away; lists notebooks, active one highlighted, most recently used first;
  - type to filter, `↑`/`↓` to move, `Enter` to pick, `Esc` to close;
  - **"Create "<typed text>""** when nothing matches;
  - after picking, the dialog closes, the page toast says **"Now saving to <notebook>"** (or the icon badge where the page can't show it), and every following text and image save goes there;
  - the page's text selection is still there after the dialog closes;
  - works on **every** page, including `chrome://` pages, the Web Store and PDFs, because it's part of Chrome's toolbar, not drawn inside the page;
  - clicking the toolbar icon still opens the normal full popup.
  - Needs the eazy-notes icon pinned to the toolbar to appear under it. If it isn't pinned, Chrome shows the popup at the top right anyway (under the extensions puzzle icon). The welcome page asks the user to pin the icon.
- **FR-15** The popup's list shows the active notebook by default, with "All notebooks" and "Didn't sync" (only ⚠ notes) options. The header's "N didn't sync" link selects "Didn't sync".
- **FR-16 Move a note to another notebook.** Each note in the popup has **"Move to…"**. It opens the same notebook list as the quick switcher (FR-14), inside the popup:
  - lists the existing notebooks (the note's current one is marked and can't be picked);
  - type to filter, `↑`/`↓`, `Enter` to pick, `Esc` to cancel;
  - **"Create "<typed text>""** creates a new notebook and moves the note into it in one step;
  - after moving, the popup shows "Moved to <notebook> notes".
  - **In Google Docs:** the note is removed from the old notebook's Doc and appended to the end of the new one's Doc (so it lands after notes already there, not at its original time position).
  - If the note isn't synced yet, only the local notebook changes and it syncs to the new Doc as normal.
  - If you deleted or edited that text in the old Doc yourself, the extension doesn't touch the old Doc and just adds the note to the new one.
  - Moving doesn't change which notebook is active.
- **FR-17** Rename and delete a notebook, from the **Notebooks** list in the popup's settings (FR-23).
  - Rename also renames its Doc.
  - Delete asks for confirmation and moves its notes to Inbox **locally only**. Its Doc stays in Drive untouched, and notes already in that Doc are not copied into the Inbox Doc. Notes that hadn't synced yet sync to the Inbox Doc.
  - If the deleted notebook was active, Inbox becomes active.
  - Inbox can't be renamed or deleted.
- Notebook names: 1 to 60 characters, unique (case-insensitive), no leading/trailing spaces. Creating or renaming to a name that's taken shows "A notebook with this name already exists".
- No limit on the number of notebooks or notes (D-26). A Doc's practical ceiling is handled by FR-36.

### 4.4 Save notification (toast)

- **FR-18** After every save, a small **black** notification appears in the **bottom-right** of the page: **"Added to <notebook> notes"** (if the name already ends in "notes", it isn't repeated: "Added to React notes", not "React notes notes"). Saves made through the copy fallback add the first few words of the saved text (FR-8).
  - Visible ~2 seconds, then fades. A new save replaces it instead of stacking.
  - Doesn't take focus or block clicks. Announced to screen readers.
  - Not affected by the page's styles, and doesn't affect the page.
  - The same toast shows errors: "Nothing selected", "Can't read the selection here…", "Press Ctrl+C first…", "One-time setup needed", "Too fast, try again".
  - Where the page can't show it, the toolbar icon shows a ✓ badge (or "!" for an error) for 2 seconds.

### 4.5 Popup

- **FR-19** Lists notes newest first: snippet (first ~2 lines) or thumbnail, source title, relative time ("5 min ago"), sync icon.
- **FR-20** Clicking a note's source opens the original URL in a new tab.
- **FR-21** Delete a single note, with **Undo** for 5 seconds. Deleting removes it from the extension only. If it's already in the Doc, it stays there (said in the undo bar: "Deleted here. Still in Google Docs."). If it hadn't synced yet, it's taken out of the queue and never reaches the Doc.
- **FR-22** Search by text (case-insensitive, matches note text, page title and URL), within the current notebook filter.
- Header shows: active notebook dropdown, Google connection state, count of pending/failed syncs.
- Links: "Open <notebook> in Google Docs" and "Open Drive folder" (shown once connected).
- Empty states: no notes yet → "No notes yet. Select text and press <current save shortcut>." (the user's actual shortcut, ⌘ on Mac; D-25); no search results → "No notes match".
- The popup follows the system light/dark theme. (The page toast is always black.)
- **FR-23 Settings** (a ⚙ view inside the popup) contains:
  - **Google:** Connect / Disconnect / Reconnect, the connected account's email, "Open Drive folder";
  - **Notebooks:** list with rename and delete (FR-17);
  - **Shortcuts:** all 4 commands (section 6) with their current keys ("not set" if none), each with a **Change** button that opens `chrome://extensions/shortcuts` in a new tab (Chrome doesn't let an extension change its own shortcuts). The list refreshes when the popup reopens (D-25);
  - **Copy fallback:** the switch "Make the shortcut work in PDFs and Google Docs" (FR-8);
  - **Export:** one notebook or all (FR-24/FR-25), and "Last backup" (FR-26);
  - **About:** the one-way sync line ("Changes you make in Google Docs stay in Docs; deleting here doesn't delete there"), the uninstall warning, support link to GitHub issues (FR-46), "Copy debug info" (NFR-14), privacy policy link (FR-44) and version.

### 4.6 Export and backup

- **FR-24** Export **one notebook** or **all notebooks** as Markdown, grouped by notebook, then by source page, in time order. Each source shows page title, URL and date.
- **FR-25** Export downloads **one zip file** into an `eazy-notes` subfolder of Chrome's download folder: `Downloads/eazy-notes/eazy-notes-<notebook or all>-YYYY-MM-DD.zip`, containing `notes.md` and `images/<note-id>.png`. The Markdown links images by relative path.
- **FR-26** When Google is **not** connected, the popup shows **"Last backup: N days ago"** (or "Never") with **Export now**, highlighted after 7 days. Hidden while Docs sync is connected. Only an **all notebooks** export counts as a backup; exporting one notebook doesn't reset it (D-27).

### 4.7 Local storage

- **FR-27** Notes are stored in the browser only (no eazy-notes server, no account).
- **FR-28** Notes survive browser restarts and extension updates.
- No 10 MB limit (`unlimitedStorage`).
- Known limit: **uninstalling the extension deletes local notes.** The Docs and exports are the backups. The welcome page and settings say so.

### 4.8 Google Drive / Docs sync

- **FR-29** **"Connect Google"** in the popup (and on the welcome page) signs in with the Google account Chrome is signed into. Permission asked: **only files this extension creates** (`drive.file`).
- **FR-30** On connect, the extension creates a Drive folder **`eazy-notes`**. Each notebook becomes one Google Doc in it, **named exactly like the notebook**. A notebook's Doc is created on its first synced note (no empty Docs).
  - **Reinstall or new computer:** if an `eazy-notes` folder made by this extension already exists in that Google account, it's reused instead of creating a second one. A notebook whose name matches an existing Doc in that folder continues that Doc (new notes are added at its end).
- **FR-31** Each note is appended to the **end** of its notebook's Doc as **only its content**:
  ```
  <selected text, as plain text with its line breaks>
                                                   ← one blank line
  <next selected text>
  
  <image>
  
  ```
  - No heading, date, title, link or divider. (Trade-off: the Doc has no outline and no source links. Those are in the popup and export.)
  - Text is plain: no Markdown symbols like `**` or ```` ``` ````.
  - Images: stored **temporarily in Google Drive**, then deleted once they're in the Doc:
    1. upload the screenshot into the **`eazy-notes/screenshots`** Drive folder (created on the first screenshot, reused after that, recreated if deleted);
    2. turn on "anyone with the link can view" (Google Docs can only fetch images it can open without signing in);
    3. insert it into the Doc (Google copies the image into the Doc at this moment);
    4. **delete** the Drive file (this also removes the link).
    The whole sequence takes a few seconds. The original stays in the extension.
  - Images are inserted at a width that fits the page; very large screenshots are scaled down in the Doc only.
- **FR-32** Save locally first, sync after. Every change to Docs (new note, move, notebook rename) goes through one ordered queue. If offline or Google fails, changes wait in the queue and retry (about 30 s, 2 min, 10 min, then every 30 min), after browser restarts, and as soon as the internet connection comes back.
  - **Retry limit (D-22):** a change that keeps failing becomes ⚠ after **8 tries or 24 hours** of failing. Time spent offline never counts toward either limit, so notes saved on a long trip all stay ⏳ until the connection returns. Notes reach each Doc **in the order they were saved** (a moved note goes to the end, FR-16). A save is never lost because of sync.
  - A change that fails for a reason that won't fix itself by retrying (for example Google rejects one image) is marked ⚠ and **doesn't block** the notes after it. Pressing **Retry** adds it to the end of the Doc.
- **FR-33** Each note shows ✓ synced, ⏳ waiting, or ⚠ failed with **Retry**. If Google access stops working (revoked, expired, wrong account), the popup shows **"Reconnect Google"** and syncing pauses until then; nothing is dropped.
  - **Drive full (D-23):** syncing pauses for all notes; the header shows "Google Drive is full. Free space, then retry" with **Retry now**, rechecked every 30 min. Notes stay queued.
  - Clear messages for: Drive full, Doc too big, no internet.
- **FR-33a Sync alerts (D-24).** When a note becomes ⚠ (retry limit reached, or a failure that retrying can't fix) and when syncing pauses because Drive is full, the user is told in three ways:
  1. **Chrome system notification**, right away, in the format **`eazy-notes: <message>`** (title "eazy-notes", body the message): "N notes didn't sync. Open eazy-notes to retry." / "Google Drive is full. Notes are waiting to sync." One notification per problem; a newer one replaces the older one of the same kind. Never contains note content.
  2. **"!" badge** on the toolbar icon until the popup is opened.
  3. **Black toast at the next save** (the page toast can only appear right after a hotkey or right-click, NFR-3): the save toast gets a second line with the same message. Shown once per problem.
  - Not shown for retries still in progress; only when a note becomes ⚠ or Drive-full pause starts.
- **FR-34** **"Disconnect"** stops syncing and signs out. Local notes and Docs stay. Notes saved while disconnected sync automatically on the next connect.
- **FR-35** If a notebook's Doc or the folder was deleted in Drive, the next sync creates a new one and tells the user once.
- **FR-36** When a Doc reaches about 80% of Google's size limit, the popup warns: "React Doc is almost full. Create a new notebook (e.g. React 2) soon."
- One-way only: **moving** a note (FR-16) and **renaming** a notebook (FR-17) update Docs. Deleting a note or notebook, or editing in the extension doesn't change the Doc, and changes made in the Doc never come back. Settings says this in one line.

### 4.9 First run

- **FR-37** On install, a welcome tab opens showing: the 3 hotkeys (with a "Change shortcuts" link), how notebooks work, a **Connect Google** button, a "Pin eazy-notes to the toolbar" hint (the switcher appears under the icon), a switch **"Make the shortcut work in PDFs and Google Docs"** (asks for the clipboard permission, FR-8), and the uninstall warning. If Chrome didn't assign a hotkey because of a conflict, it says so and links to the shortcuts page.

---

## 5. v1.1 (next)

- **FR-38** AI cleanup (Concept / Why / Example) with the user's own API key, stored locally, off by default.
- **FR-39** Tag or one-line comment at save time.
- **FR-40** Edit a note's text (local only).
- **FR-41** Filter by source site or tag.
- **FR-42** Automatic notebook rules ("react.dev → React").
- **FR-43** Real formatting in the Doc (bold, lists, monospace code).

---

## 6. Keyboard shortcuts

Chrome allows at most 4 suggested shortcuts per extension.

| Command | Default (Win/Linux) | Mac |
|---|---|---|
| Save selection | `Ctrl+Shift+S` | `Cmd+Shift+S` |
| Region screenshot | `Ctrl+Shift+X` | `Cmd+Shift+X` |
| Quick notebook switcher | `Ctrl+Shift+E` | `Cmd+Shift+E` |
| Open popup | not set (user can set it) | |

If a key is already taken by another extension, Chrome leaves it unset. The popup and welcome page detect this and link to `chrome://extensions/shortcuts`.

---

## 7. Non-functional requirements

| ID | Requirement |
|---|---|
| **NFR-1** | A local save (text or image) shows its toast in **< 200 ms**; a copy-fallback save (FR-8) in **< 300 ms** (D-28). Sync is in the background. |
| **NFR-2** | Everything except Google sync works **offline**. |
| **NFR-3** | **Minimal permissions**, exactly the list in section 8. No access to any website until you press a hotkey or right-click there. |
| **NFR-4** | **Privacy:** note content leaves the browser only to Google Drive/Docs when connected (and to the AI provider in v1.1 if turned on). No analytics, no telemetry, no other servers. The clipboard is read only when the shortcut uses the copy fallback (FR-8), and password fields are never read (FR-7). |
| **NFR-5** | **No lost saves:** two saves at the same moment (two tabs/windows) both survive. A crash or restart mid-sync doesn't lose or skip a note. |
| **NFR-6** | **Popup speed:** opens and shows notes in < 300 ms with 5,000 text notes and 500 images. Images load on demand. |
| **NFR-7** | **Accessibility:** popup and switcher fully usable by keyboard with visible focus. Toast announced to screen readers. WCAG AA contrast. |
| **NFR-8** | **Doesn't break pages:** injected UI (toast, screenshot overlay) is isolated (Shadow DOM) and fully removed when closed. |
| **NFR-9** | **Browsers:** Chrome current and previous stable only. |
| **NFR-10** | **No remote code.** No CDN libraries; everything ships in the package. |
| **NFR-11** | **Google limits:** writes are serialised per Doc and stay under Docs API quotas (~60 writes/min). |
| **NFR-12** | **No leftovers:** a screenshot in `eazy-notes/screenshots` is never left behind with its link on. The extension keeps a list of uploaded-but-not-yet-deleted files and deletes them on the next start if it stopped mid-way. |
| **NFR-15** | **Incognito:** Chrome's default. Off unless the user allows eazy-notes in incognito; then it works and syncs like a normal window (D-31). |

---

## 8. Permissions

| Permission | Why | Install warning |
|---|---|---|
| `storage`, `unlimitedStorage` | Save notes and images | No |
| `contextMenus` | Right-click "Save to eazy-notes" | No |
| `activeTab` | Read the selection / screenshot **only in the tab where you used a hotkey or the menu** | No |
| `scripting` | Read the selection and show the toast and screenshot overlay in that tab | No |
| `downloads` | Zip export to `Downloads/eazy-notes/` | Yes: "Manage your downloads" |
| `identity` + `oauth2` (`drive.file`) | Google sign-in, Drive/Docs access to its own files only | No (Google shows its own consent screen) |
| `alarms` | Retry sync after the background worker has slept | No |
| `notifications` | Sync alerts (FR-33a): "eazy-notes: <message>" | Yes: "Display notifications" |
| `clipboardWrite`, `offscreen` | Copy fallback (FR-8): make the page copy its selection and put your clipboard back | No |
| `clipboardRead` (**optional**, asked at first use) | Copy fallback (FR-8): read the copied text | Only when you allow it: "Read data you copy and paste" |

No host permissions. Calls to Google's APIs should work without one (prototype check #4, section 14).

---

## 9. Problems, risks and limits

🔴 must be solved in design · 🟠 has a decided workaround · 🟢 known limit, documented

### Capture
- **P-1 🟠 Unreadable selections** (Google Docs pages, PDF viewer, canvas apps, frames from other sites). Solved by the copy fallback (FR-8). Costs: one optional permission, `Ctrl+C` first in the PDF viewer and embedded frames, plain text only, an image on the clipboard isn't restored.
- **P-2 🟢 Restricted pages** (`chrome://`, Web Store, extension pages, `file://` by default): no toast or screenshot; badge instead.
- **P-3 🟠 Right-click gives plain text only** (`info.selectionText`). Formatting needs an injected script reading the selection's HTML. Use the script when possible, `selectionText` as fallback.
- **P-4 🟠 Hotkey conflicts.** Extension shortcuts override a site's own `Ctrl+Shift+S/X/E`. Chrome won't assign a key another extension owns. Handled by FR-37 and section 6.
- **P-5 🟢 4-shortcut limit reached.** Any new hotkey replaces one.
- **P-6 🟠 HTML → Markdown conversion.** Code, lists, headings, links, bold/italic are easy. Tables and math are harder. Small in-house converter vs bundled library (Turndown): to be decided in design.
- **P-7 🔴 Overlay in the screenshot.** Hide the overlay and wait for a repaint before capturing. Chrome allows ~2 captures/second; faster attempts must show an error, not crash.
- **P-8 🔴 High-DPI and zoom.** Crop coordinates × `devicePixelRatio` (includes page zoom). Tested per FR-10.

### Google sync
- **P-9 🔴 Images need a public URL for a few seconds.** Docs can only insert an image from a URL. Upload to `eazy-notes/screenshots` → share by link → insert → delete (FR-31). Risk: screenshot reachable by its unguessable link for seconds; a crash could leave it shared. Mitigation: NFR-12 cleanup list checked on every start.
- **P-10 🔴 Lost writes when two saves happen at once.** All saves go through one place (the background worker) or each note gets its own storage key. To be decided in design.
- **P-11 🔴 Background worker sleeps after ~30 s.** Queue stored in `chrome.storage`; retries use `chrome.alarms`.
- **P-12 🟢 One-way sync.** Deletes/edits in the extension don't reach the Doc; Doc edits don't come back. Stated in the UI. (Moves and notebook renames are the exceptions, FR-16/FR-17.)
- **P-13 🟠 Finding a note again inside a Doc (for FR-16 and P-14).** After other notes are added or you edit the Doc, the note's position changes. Decision: when a note is written to a Doc, it's tagged with a hidden **named range** (a Docs feature that moves along with the text). Moving looks up that range and deletes exactly that text. If the range is gone or was edited, the old Doc is left alone (FR-16). Images are tagged the same way. Moving a note = 2 Doc writes (delete + append), both through the same ordered sync queue.
- **P-14 🟠 Duplicate note after a retry.** If a write succeeds but the reply is lost, the retry would append it again. Decision: before retrying, check whether the note's hidden marker (named range, P-13) is already in the Doc. If it is, mark the note synced instead of writing again.
- **P-15 🟠 Doc size limit** (~1.02M characters; slow with hundreds of images). FR-36 warning.
- **P-16 🟢 User changes things in Drive.** Rename/move: fine (tracked by ID). Delete: FR-35. A Doc the user makes by hand isn't visible to the extension (`drive.file`), so a second Doc with the same name can appear.
- **P-17 🟢 Chrome-only sign-in, using the Google account Chrome is signed into.** Users not signed into Chrome are asked to sign in. Using a different Google account than Chrome's isn't supported in MVP.
- **P-18 🟠 Google Cloud setup.** Needs a Cloud project, Docs + Drive APIs, a consent screen and a Chrome-extension OAuth client tied to the extension ID. The extension ID must be pinned (`key` in the manifest) or the client stops matching during development. See section 11.
- **P-19 🟢 Tokens expire hourly.** On 401: drop cached token, retry once, then show "Reconnect Google".
- **P-20 🟠 Drive full / quota errors.** Global pause with a clear message and a sync alert (FR-33, FR-33a); notes stay queued.

### Storage and export
- **P-21 ✅ solved** by zip export (one download, no per-file "Save as" prompts). Needs a small zip writer (no compression, ~100 lines) or a small bundled library.
- **P-22 🔴 Images are big.** Keep note list data separate from image data so the popup doesn't load every image. To be decided in design.
- **P-23 🟢 Uninstall deletes local data.** Mitigated by Docs + export + welcome page warning.
- **P-24 🟢 (v1.1) API key stored unencrypted** in extension storage.

### Publishing
- **P-25 🟠 Chrome Web Store review** needs a privacy policy and a reason for each permission. See section 11.

---

## 10. Decisions

| ID | Decision | Reason |
|---|---|---|
| D-1 | **No headings in the Doc.** Only text/images, one paragraph each, blank line between notes. | The Doc is for content only. |
| D-2 | Quick switcher hotkey: **`Ctrl+Shift+E`** | Free in Chrome, sits next to S and X. |
| D-3 | Sign-in: **Chrome's built-in Google sign-in** (`getAuthToken`) | Least code, safest token handling. Other browsers are out of scope anyway. |
| D-4 | Markdown formatting: **kept locally and in export wherever the page can be read directly** (plain text for copy-fallback and PDF/frame saves) | Same converter for all normal pages. |
| D-5 | Screenshots go temporarily into **`eazy-notes/screenshots`** and are **deleted after they're in the Doc** | Keeps screenshots apart from the notebook Docs; the subfolder is normally empty. Original stays local. |
| D-6 | Move note between notebooks: **in MVP, moves in Docs too**, using the switcher-style dialog with "create new" | Moving in Docs as well keeps the Doc and popup in agreement. |
| D-7 | Notes saved while disconnected: **sync automatically on reconnect** | Sync only adds to Docs, so there's nothing to confirm. |
| D-8 | Backup reminder: **7 days, only when Google isn't connected** | Docs is the backup when connected. |
| D-9 | Doc size: **warn at ~80%**, no automatic split | Simple; user decides the new notebook name. |
| D-10 | Export: **one zip** (notes.md + images/) | One download, works with "Ask where to save" on. |
| D-11 | Toast wording: **don't repeat "notes"** | "Added to React notes", never "React notes notes". |
| D-12 | Rename/delete notebook: **in MVP** | Otherwise typos are permanent. |
| D-13 | Text in the Doc: **plain text** | No raw Markdown symbols in Docs. |
| D-14 | **Public release** on the Chrome Web Store | See section 11 (privacy policy, store listing, Google verification). |
| D-15 | Popup role: **check, search, fix**. Not a full notes reader. | Google Docs is where notes are read. |
| D-16 | Toast after switching notebook: **"Now saving to <notebook>"** | Confirms the switch without opening anything. |
| D-17 | New-install default: **Inbox active, welcome tab opens** | First save works without any setup. |
| D-18 | Delete: **local only**, the Doc keeps the note | Google Docs is the permanent record; deleting in the popup just tidies the extension. |
| D-19 | Shortcut everywhere: **copy fallback with an optional clipboard permission**, asked at first need, not at install | The shortcut must work everywhere with the least cost to the user. No install warning; only users who need it see one prompt. |
| D-20 | PDFs: **`Ctrl+C` then shortcut, or right-click**. No automatic copy in PDFs. | Automatic copy would need the "debugger" permission (install warning + yellow "debugging this browser" bar each time) or a bundled PDF viewer (large). Both rejected. |
| D-21 | Notebook switcher: **top-right dialog = extension popup in a compact switcher view** | Using Chrome's own popup instead of drawing in the page makes it work on every page (PDFs, chrome://), with no clash with page styles. |
| D-22 | Sync retry limit: **8 tries or 24 h**, offline time never counts; retry resumes when the connection returns | One stuck note can't hold up every note behind it. |
| D-23 | Drive full: **global pause + Retry now**, not ⚠ per note | Every note would fail anyway; one message beats many. |
| D-24 | Sync alerts: **Chrome system notification "eazy-notes: <message>" + "!" badge + black toast at the next save** | The page toast can't appear at an arbitrary moment without access to all sites (NFR-3); the notification reaches the user right away. Costs one install warning ("Display notifications"). |
| D-25 | Shortcuts: **show the user's actual keys everywhere**; Settings lists all 4 with a Change button to Chrome's shortcuts page | Fixed text is wrong on Mac and after changes; Chrome doesn't let extensions set their own shortcuts. |
| D-26 | **No limit** on notebooks or notes | Nothing needs one; FR-36 covers the Doc ceiling. |
| D-27 | "Last backup" reset **only by an all-notebooks export** | Exporting one small notebook shouldn't silence the reminder. |
| D-28 | Toast time: **< 200 ms normal, < 300 ms copy fallback** | The fallback copies and reads the clipboard. |
| D-29 | Support: **GitHub issues** | Public, no personal inbox exposed, debug info pastes straight in. |
| D-30 | Prototype fallbacks (section 14): **accepted in advance** | Unblocks building; docs updated after the prototype. |
| D-31 | Incognito: **Chrome's default** (off unless the user allows it; then saves are kept and synced normally). Privacy policy says so | No extra work; a user who allows it wants their saves kept. |

---

## 11. Public release on the Chrome Web Store

### 11.1 Release requirements

- **FR-44 Privacy policy page**, hosted on a website you control (a free GitHub Pages site is enough). It must say: what's stored (notes, images, locally), what goes to Google (note content, only when connected), that nothing goes anywhere else, how to delete data (uninstall + delete the Docs), that incognito saves (when allowed) are kept and synced like any other, and the **Google API "Limited Use"** statement (data from Google APIs is only used to provide the feature, never sold or used for ads).
- **FR-45 Store listing:** name, short and long description, icon (128 px), at least 1 screenshot (1280×800), a short reason for every permission, and the Web Store's data-use form ticked to match the privacy policy.
- **FR-46 Support contact:** a **GitHub issues** link in the listing and in the popup's settings (D-29).
- **NFR-13 Safe updates:** when a new version changes how notes are stored, it converts old data on update without losing anything. Tested by updating from the previous version with real data before every release.
- **NFR-14 Error reporting without telemetry:** since there's no analytics, the popup has **"Copy debug info"** (version, Chrome version, last sync errors, never note content) for users to paste into a GitHub issue.

### 11.2 One-time setup

1. **Chrome Web Store developer account:** $5 one-time fee. Upload a first draft (unpublished) early to get the **permanent extension ID**. The Google sign-in client must use this ID.
2. **Website for the privacy policy:** e.g. `<you>.github.io/eazy-notes`. Verify it in Google Search Console, because Google's consent screen requires a verified domain for the homepage and privacy policy links. If Google won't accept the `github.io` address, a cheap custom domain (about $10/year) is the fallback.
3. **Google Cloud project:**
   - enable **Google Docs API** and **Google Drive API**;
   - consent screen: app name, logo, support email, homepage, privacy policy link, scope `drive.file` only;
   - set it to **"In production"** (in "Testing" only 100 listed users can sign in and they're signed out every 7 days);
   - submit for **brand verification** (Google checks the name, logo and links). `drive.file` is a non-sensitive scope, so no security audit is needed. Verification usually takes a few days; until it's done, users see an "unverified app" warning;
   - create an OAuth client of type **Chrome extension** with the extension ID from step 1.

### 11.3 Release risks

- **P-26 🟠 Store review time and rejections.** First reviews take from a day to a few weeks. Most rejections are for permissions without a clear reason or a privacy policy that doesn't match what the extension does. FR-44/45 cover both.
- **P-27 🟠 "Unverified app" warning** on Google sign-in until brand verification passes. Plan: publish to the store only after Google verification is done.
- **P-28 🟢 Other people's sites will break things.** With many users, selection reading, screenshots and the toast meet sites we never tested. Mitigated by NFR-8, FR-8 messages and NFR-14 debug info.

---

## 12. Typical flows

1. **Start a topic:** `Ctrl+Shift+E` → type "rea" → `Enter` → toast "Now saving to React".
2. **Save text:** select → `Ctrl+Shift+S` → "Added to React notes" (bottom-right, black) → a few seconds later the text is a new paragraph at the end of the "React" Doc in the `eazy-notes` Drive folder.
3. **Screenshot:** `Ctrl+Shift+X` → drag → "Added to React notes" → the image appears in the React Doc.
4. **Offline:** save 5 notes on a train → ⏳ → back online → synced in order → ✓.
5. **Wrong notebook:** toast says "Added to Inbox notes" → you notice → popup → note → **Move to…** → type "rea" → `Enter` (or "Create "React"") → "Moved to React notes" → it disappears from the Inbox Doc and appears at the end of the React Doc.
6. **Read later:** open the `eazy-notes` Drive folder → one Doc per notebook, just your text and images in order.

---

## 13. Next step

Storage layout (notes, images, queue), message flow (page ↔ background worker ↔ popup), Docs write sequence (text, image, retries), popup and switcher UI, then a build order with tasks.

---

## 14. What the first prototype must confirm

These are believed to work but haven't been tested. Each has a fallback if it fails. All fallbacks below are accepted in advance (D-30); the PRD and this file are updated after the prototype.

| # | Assumption | If it fails |
|---|---|---|
| 1 | Google Docs/Sheets/Slides and canvas apps copy their selection when the extension asks (FR-8 case 1) | That site uses `Ctrl+C` first (case 2) |
| 2 | The switcher hotkey can open the popup (`chrome.action.openPopup`) (FR-14) | Switcher drawn top right inside the page, with the popup as fallback on `chrome://` and PDF pages |
| 3 | `clipboardRead` can be an optional permission asked at runtime (FR-8) | Ask for it at install, or drop case 1/2 and keep right-click only |
| 4 | Google Docs/Drive API calls work without host permissions (section 8) | Add `https://www.googleapis.com/*` as a host permission (adds an install warning about googleapis.com; update FR-45 permission reasons) |
| 5 | Docs inserts an image from a briefly shared Drive link (FR-31) | Find another temporary public URL approach before building image sync |
| 6 | Named ranges stay attached to a note after other notes are added and the Doc is edited (P-13, P-14) | Moves only add to the new Doc and leave the old copy; retries accept a rare duplicate |
| 7 | The toast can appear on Chrome PDF pages (FR-18) | Icon badge instead |
| 8 | `drive.file` passes Google review without a security audit (section 11) | Plan for a longer review before release |
| 9 | A reinstalled extension can still see the `eazy-notes` folder it made before (FR-30) | Reinstall starts a new folder; old Docs stay in Drive |
