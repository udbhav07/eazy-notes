# PRD — eazy-notes

Source IDs in brackets (FR-n, NFR-n, D-n, P-n) are labels from the original requirements, kept for traceability; everything they stood for is in PRD.md and ARCHITECTURE.md.

## What it is
- A Chrome browser add-on for people reading or learning on the web. It saves highlighted text or a screenshot of part of the page with one key press.
- Each save goes into a topic **notebook**. Each notebook is copied into its own plain **Google Doc**, owned by the user, in one Google Drive folder.
- The problem it solves: saving a useful snippet today takes 4–6 steps and a switch to another window, so most snippets never get saved.
- The core is one key press that puts the snippet in the right Google Doc. Every other feature supports that.

## Who it is for
- **For:** one person reading docs, articles or any web page in Chrome who wants snippets sorted by topic, in a place they already use (Google Docs, including on their phone).
- **Not for:**
  - teams or shared notebooks;
  - people who want a full notes app;
  - users of Firefox, Safari, Edge or Brave, or mobile browsers;
  - people who want flashcards or study tools;
  - people who don't want to use Google (the add-on still works for them, but only locally, with export as the backup).

## User roles
- **User** (the only role). There are no eazy-notes accounts, no admins and no sharing. The user can do everything in the product. The only Google account the add-on uses is the one Chrome is signed into.

## Core problem
- Saving today means: copy, switch to a Google Doc, find the right Doc, paste, switch back. That's 4–6 steps and a context switch per note.
- Existing clippers (Google Keep, Notion, Evernote, Readwise/Glasp-style highlighters) keep notes in **their own app**. That means another app to open, an account and lock-in.
- They also ask "which topic?" on every save. eazy-notes asks once per reading session.

## Must do (v1)

**Saving text**
- M-01 Save the selected text to the active notebook with one shortcut (default Ctrl+Shift+X / Cmd+Shift+X, changeable) [FR-1].
- M-02 Save the selected text from the right-click menu item "Save to eazy-notes", shown only when text is selected [FR-2].
- M-03 Keep formatting (code, lists, headings, bold/italic, links) on pages where the selection can be read directly. Save plain text everywhere else; there, a right-click save gets Chrome's own copy of the selected text, which can lose line breaks [FR-2, FR-5].
- M-04 Save text selected inside text boxes. Never read password fields [FR-7].
- M-05 Say "Nothing selected" and save nothing when the selection is empty or only spaces [FR-4].
- M-06 Make the shortcut work in Google Docs/Sheets/Slides and drawing-style apps by having the page copy the selection itself. The user still presses one key, and their previous clipboard text is put back afterwards [FR-8].
- M-07 Make the shortcut work in Chrome's PDF viewer and in embedded frames from other sites: the user presses Ctrl+C first, then the shortcut. Chrome doesn't let add-ons see the selection inside the PDF viewer or run code in frames from other sites, so the add-on can't copy for the user there. Right-click works there with no extra step [FR-8].
- M-08 Ask for clipboard access only the first time M-06/M-07 needs it, or when the user turns on "Make the shortcut work in PDFs and Google Docs". Chrome's prompt reads "Read data you copy and paste". If the popup can't open by itself to ask, the toast says "Click the eazy-notes icon to finish setup". Finish the save right after the user allows it [FR-8]. "Not now" only skips that one save: the next time the shortcut needs clipboard access, it asks again. With the switch off, the shortcut never asks and never reads the clipboard; it shows the "Can't read the selection here" message instead.
- M-09 Refuse a save when nothing new was copied (nothing was copied, or, when you had to copy the text yourself, it's the same text as the last copy-fallback save): "Press <copy key> first, or right-click → Save to eazy-notes", where <copy key> is Ctrl+C, or ⌘C on Mac [FR-8].
- M-10 Store each note with its text or image, page title, address, time, notebook and sync status [FR-3].

**Screenshots**
- M-11 Dim the page on a shortcut (default Ctrl+Shift+S), show a crosshair cursor and let the user drag a rectangle. Esc cancels silently (no toast). While the screenshot is in progress the page can't be scrolled, clicked or typed into [FR-9].
- M-12 Save exactly that rectangle, unchanged, as an image note. The dimming layer never shows in the image, and the crop is exact at any display scaling or page zoom [FR-10].
- M-13 Treat a drag smaller than 5×5 px as a silent cancel (no toast, no note). Say "Too fast, try again" when screenshots are taken faster than Chrome allows (about 2 a second) [FR-10, §4.2].
- M-14 Show image notes as thumbnails. Clicking one opens it full size in a new tab [FR-11].

**Notebooks**
- M-15 Always have an **Inbox** notebook. It's the active notebook on first install and can't be renamed or deleted [FR-12, FR-17].
- M-16 Create notebooks from the popup dropdown (entry "New notebook…"), the quick switcher, or Move to… [FR-12].
- M-17 Remember the active notebook across browser restarts [FR-13].
- M-18 Open a **quick switcher** with a shortcut (default Ctrl+Shift+Y) on every page, including Chrome's own pages and PDFs. It has a search box, lists the most recently used notebooks first, works fully by keyboard, offers "Create "<typed text>"", and keeps the page's selection. Toast: "Now saving to <notebook>" [FR-14, D-16].
  - Not Ctrl+Shift+E: that is Google Docs' centre-align shortcut, which the add-on's shortcut would take over. Ctrl+Shift+Y works reliably over Google Docs, Sheets and Slides.
  - It opens top right, just under the eazy-notes toolbar icon when the icon is pinned. If it isn't pinned, Chrome shows it top right under the extensions (puzzle) icon.
  - The search box is focused as soon as it opens. Typing filters the list. The active notebook is highlighted. ↑/↓ move, Enter picks, Esc closes. "Create "<typed text>"" appears when nothing matches.
  - Picking or creating a notebook closes the switcher. The same picker opened from the popup's header dropdown returns to the note list instead.
  - The toast confirms the switch without opening anything. Where the page can't show a toast, a ✓ goes on the toolbar icon instead.
  - If Chrome won't open the switcher: on pages the add-on can run on, an in-page switcher is drawn top right inside the page. Where that's impossible, the toolbar icon gets a "!" and the toast says "Click the eazy-notes icon to switch notebooks".
  - Clicking the toolbar icon still opens the normal full popup.
- M-19 Move a note to another notebook. The note leaves the old Doc and is added at the end of the new Doc. The active notebook doesn't change. Move to… uses the same list and keys as the quick switcher (Esc cancels); the note's current notebook is labelled "current" and can't be picked. Moving in Docs too keeps the Doc and the popup in agreement [FR-16, D-6].
- M-20 Rename a notebook. Its Doc is renamed too [FR-17].
- M-21 Delete a notebook after confirmation. Its notes move to Inbox in the add-on only, and the Doc stays in Drive untouched. Rename and delete are in v1 so a typo in a name is never permanent [FR-17].

**Save notification (toast)**
- M-22 Show a black toast in the bottom-right for ~2 seconds after every save: "Added to <notebook> notes" (never "notes notes": if the name already ends in "notes", it isn't repeated, so a notebook called "React notes" gives "Added to React notes"). While the computer is offline the note can't sync yet, so the toast says "Added to queue, waiting for internet connection for saving to <notebook> notes" (same no-"notes notes" rule). While Google isn't connected (never connected, disconnected, or access lost) and the note therefore can't reach Docs, the toast says "Added to queue, Please connect with google drive for saving to <notebook> notes" (same no-"notes notes" rule); when the user is both not connected and offline, this wording wins over the offline one. Copy-fallback saves also show the first few words of what was saved, so a wrong save is obvious: 'Added to React notes: "useEffect runs after…"' (offline: 'Added to queue, waiting for internet connection for saving to React notes: "useEffect runs after…"'; not connected: 'Added to queue, Please connect with google drive for saving to React notes: "useEffect runs after…"') [FR-18, D-11].
  - The toast then fades out. A new toast replaces the one showing; toasts never stack. The toast never takes focus.
- M-23 Use the same toast for errors. Where a page can't show a toast, put a ✓ or "!" on the toolbar icon for 2 seconds instead [FR-18].

**Popup**
- M-24 List notes newest first: a snippet (the first ~2 lines) or thumbnail, source title, relative time ("5 min ago") and a sync icon. Every sync icon has a text label: "Synced", "Waiting to sync" or "Sync failed: <reason>. Retry" [FR-19].
- M-25 Open a note's original page in a new tab from its source title [FR-20].
- M-26 Delete a note with 5 seconds to undo. Undo can be reached with Tab [FR-21].
- M-27 Search note text, page title and address (case doesn't matter) within the current filter [FR-22].
- M-28 Filter the list by: active notebook (the default), All notebooks, or Didn't sync. Labels: "Showing: <active notebook> ▾", "All notebooks", "Didn't sync" [FR-15].
- M-29 Show the active notebook, Google connection state, and how many notes are waiting or failed, together on one line (e.g. "Offline · 3 waiting · 1 didn't sync") [§4.5]:
  - Not connected: "Not connected · N will sync when you connect", with **Connect**. It always shows, also when no notes are waiting (then just "Not connected").
  - While not connected (also after access is lost) and at least 1 note is waiting, the list also shows a warning banner: "Please connect your Google account. N notes are waiting to be saved to Google Docs." (N = notes waiting), with **Connect**. It can't be dismissed and goes away once Google is connected or nothing is waiting (M-53).
  - Connecting: "Connecting to Google…".
  - Syncing: "Syncing N…".
  - Offline or waiting: "Offline · N waiting", with **Retry now**.
  - Access lost: "Reconnect Google", then the reason when it is known (only the wrong-account text, when a different Google account is signed in; other sign-in failures show no reason), with **Reconnect**.
  - Drive full: "Google Drive is full. Free space, then retry", with **Retry now**.
  - When any note failed, "· N didn't sync" is added. Clicking it selects the Didn't sync filter.
- M-30 Link to "Open <notebook> in Google Docs" and "Open Drive folder" once connected. "Open <notebook> in Google Docs" stays hidden until that notebook has a Doc [§4.5].
- M-31 Show empty states: "No notes yet. Select text and press <your save shortcut>." (the user's actual shortcut) and "No notes match" [§4.5, D-25].
- M-32 Follow the computer's light/dark setting (the toast is always black) [§4.5].
- M-33 Provide Settings: Google connect/disconnect/reconnect, account email and "Open Drive folder"; the notebook list with rename/delete; all 4 shortcuts with their current keys, each with a **Change** button that opens Chrome's shortcut page (Chrome doesn't let add-ons change their own shortcuts); the copy-fallback switch; export and last backup; About (one-way sync line, uninstall warning, support link, privacy policy link, "Copy debug info", version) [FR-23].
  - The shortcut keys are read again every time the popup opens, so they're always current. Text everywhere shows the user's actual keys, because fixed text would be wrong on a Mac and after the user changes a key.
  - The 4th shortcut opens the popup and has no default key; the user can set one.

**Export and backup**
- M-34 Export one notebook or all notebooks as one zip download containing a Markdown file and the images. Notes are grouped by notebook, then by source page, in time order, with each page's title, address and date. The Markdown shows the images by linking to them inside the zip, so they appear once it's unzipped. One zip means one download, with no "Save as" prompt per file even when Chrome's "Ask where to save" is on [FR-24, FR-25, D-10].
- M-35 Settings always shows "Last backup: N days ago" (or "Never") with **Export now**. While Google isn't connected, the note list also shows this reminder as a banner, highlighted after 7 days or when it says "Never". Only an all-notebooks export resets it, so exporting one small notebook doesn't silence the reminder [FR-26, D-8, D-27].

**Google Docs sync**
- M-36 Connect with the Google account Chrome is signed into, asking for access only to files the add-on creates [FR-29].
- M-37 Create one "eazy-notes" folder in Drive, and one Doc per notebook named exactly like the notebook. Connecting creates (or finds) the eazy-notes folder right away, so "Open Drive folder" works straight after connecting. A notebook's Doc is created on its first synced note [FR-30].
- M-38 Reuse the existing eazy-notes folder and Docs after a reinstall or on a new computer [FR-30].
- M-39 Add each note to the end of its Doc as its content only, in its own paragraph with a blank line after it. No heading, date, link or Markdown symbols. Text keeps its line breaks. The source title, link and date live in the popup and the export instead [FR-6, FR-31, D-1, D-13].
- M-40 Add screenshots to the Doc in the same order as the text, scaled down to fit the page where needed [FR-31].
- M-41 Save locally first and sync afterwards. Hold changes while offline or while Google fails, and retry automatically, also after a browser restart [FR-32].
- M-42 Show ✓ synced, ⏳ waiting or ⚠ failed with **Retry** on each note. Retry shows ⏳ right away and adds the note at the end of the Doc [FR-33].
- M-43 Pause syncing and show "Reconnect Google" when access stops working. Nothing is dropped [FR-33].
- M-44 Show clear messages for Drive full, Doc too big and no internet [FR-33].
- M-45 Disconnect: stop syncing and sign out, keeping local notes and Docs. Notes saved while disconnected sync on the next connect, with no confirmation, because sync only adds to Docs [FR-34, D-7].
- M-46 Recreate a Doc or folder the user deleted in Drive, and tell the user once in a banner they can dismiss [FR-35].
- M-53 Alert the user right away when a note becomes ⚠ or when Drive is full. Use a Chrome system notification under the title **eazy-notes** showing the message, put a "!" on the toolbar icon, and add the same message as a second line on the next save's black toast [FR-33a, D-24]. The messages:
  - "N notes didn't sync. Open eazy-notes to retry." (N = how many notes are failed now).
  - "Google Drive is full. Notes are waiting to sync." (once per Drive-full pause, removed when the pause ends).
  - One notification per kind of problem: a newer one replaces the older one.
  - Not connected is a different kind of "!": while Google isn't connected (never connected, disconnected, or access lost) and at least 1 note is waiting, the toolbar icon shows a "!" with no notification. Opening the popup clears the alert "!" above but not this one: it stays until Google is connected or nothing is waiting. If an alert "!" is also showing, opening the popup clears the alert and this one remains.
- M-47 Warn when a Doc is about 80% full: "React Doc is almost full. Create a new notebook (e.g. React 2) soon." [FR-36, D-9].

**First run**
- M-48 Open a welcome page on install with: the 3 shortcuts (and a note when one couldn't be set), how notebooks work, Connect Google, a "pin to toolbar" hint, the copy-fallback switch and the uninstall warning [FR-37, D-17].
  - A "Change shortcuts" link to Chrome's shortcut page is always shown. If a shortcut couldn't be set, the link is also highlighted with a warning.
  - The pin hint shows only while the icon isn't pinned. Pinning matters because the quick switcher appears under the toolbar icon.

**Public release**
- M-49 Publish a privacy policy page covering: what's stored, what goes to Google, that nothing goes anywhere else, how to delete data (uninstall the add-on, then delete the Docs and folder in Drive), and Google's "Limited Use" statement (data from Google is used only to provide the add-on's features, never sold or used for ads) [FR-44]. It also says that a clipboard the add-on restores comes back as plain text, and that a Doc keeps the now-dead address of each temporary screenshot link.
- M-50 Publish a Chrome Web Store listing: name, descriptions, icon, at least 1 screenshot, a reason for every permission, and a data-use form that matches the privacy policy [FR-45].
- M-51 Show a GitHub issues link as the support contact, in the store listing and in Settings. GitHub issues are public, expose no personal inbox, and debug info pastes straight in [FR-46, D-29].
- M-52 Offer "Copy debug info" (versions and recent sync errors, never note content) [NFR-14].

## Key rules & behaviors
- **One user, many notebooks. One notebook = one Doc. Every note belongs to exactly one notebook.**
- **Google Docs is the main place to read notes.** The popup is only for checking saves, fixing mistakes and searching. Features that live only in the add-on and never reach the Doc (for example editing a note) are low priority, because it confuses people when the Doc and the popup disagree. That's why moving a note also moves it in Docs.
- **Notebook names:** 1–60 characters, unique (case doesn't matter), no spaces at the start or end. A duplicate shows "A notebook with this name already exists".
- **Active notebook:** every text and image save goes there. Moving a note never changes it. If the active notebook is deleted, Inbox becomes active.
- **Sync goes one way, from the add-on to Docs.** Only new notes, moves and notebook renames reach Docs. Deleting a note or notebook in the add-on never changes Docs, and edits made in a Doc never come back. Settings says this in one line: "Changes you make in Google Docs stay in Docs; deleting here doesn't delete there" [D-18, P-12].
- **Order:** notes reach each Doc in the order they were saved. A moved or retried note goes to the end [FR-32].
- **A save is never lost:** not because of sync, not when two tabs save at the same moment, and not after a crash or restart [FR-32, NFR-5].
- **Giving up on a note:** a note that keeps failing becomes ⚠ after 8 tries or 24 hours, so it can't block the notes behind it. Time spent offline doesn't count, and retrying resumes as soon as the connection returns [D-22].
- **Drive full:** all syncing pauses with "Google Drive is full. Free space, then retry" and **Retry now**, and the user gets a sync alert (M-53). It's one global pause, not ⚠ on each note, because every note would fail anyway and one message beats many [D-23].
- **Different Google account in Chrome:** syncing pauses and asks the user to reconnect. It never switches accounts silently. Using a different account from Chrome's isn't supported [P-17].
- **Moving a note the user edited or deleted in the old Doc:** the old Doc is left alone, and the note is still added to the new Doc [FR-16].
- **Moving a note that hasn't synced yet:** only the notebook changes, and the note syncs to the new Doc [FR-16].
- **Deleting a note:** if it hasn't synced, it never reaches the Doc. If it has synced, it stays in the Doc ("Deleted here. Still in Google Docs."). If it was syncing at that moment, it may still reach the Doc; the undo bar first says "Deleted." and switches to "Deleted here. Still in Google Docs." once it gets there. An unsynced delete says "Deleted.". The Doc is the permanent record; deleting in the popup only tidies the add-on [FR-21].
- **Deleting a notebook:** notes already in its Doc aren't copied to the Inbox Doc, and unsynced ones sync to the Inbox Doc. A new notebook with the same name continues the old Doc [FR-17].
- **Changes made in Drive:** renaming or moving the eazy-notes folder or its Docs is fine; they're still used. Only putting them in the trash counts as deleting (M-46). A Doc the user makes by hand in the folder is invisible to the add-on, so a second Doc with the same name can appear.
- **Offline:** everything except Google sync works offline [NFR-2].
- **Speed:** a normal save shows its toast in under 0.2 s, and a copy-fallback save in under 0.3 s, because the fallback has to copy and read the clipboard [D-28]. The saved note shows in an open popup within 0.2 s. The popup opens in under 0.3 s with 5,000 text notes and 500 images [NFR-1, NFR-6].
- **Privacy:**
  - Note content leaves the browser only to the user's own Google Drive/Docs, and only when connected. No analytics, no tracking, no eazy-notes servers or accounts [NFR-4, FR-27].
  - The clipboard is read only when the user presses the shortcut on a page that needs the fallback, never in the background [FR-8].
  - A screenshot is viewable by anyone with its unguessable link for a few seconds while it's added to a Doc. It's always deleted afterwards, including after a crash [FR-31, NFR-12].
  - The add-on has no access to any website until the user presses a shortcut or uses right-click there [NFR-3]. That's why sync alerts use a system notification instead of a pop-up on the page.
- **Clipboard restore:** text on the clipboard is put back after the add-on copies. An image on the clipboard is not [FR-8].
- **Uninstalling deletes local notes.** The Docs and exports are the backups. The welcome page and Settings say so [FR-28].
- **Notes survive browser restarts and add-on updates.** Updates convert old data without losing any [FR-28, NFR-13].
- **Pages the add-on can't reach** (Chrome's own pages, the Web Store, other add-ons' pages, local files by default): no toast or screenshot, just a "!" on the icon. The quick switcher still works there [P-2, FR-14].
- **Screenshots** capture only the visible part of the tab [§4.2].
- **Shortcuts taken by another add-on** are left unset. The popup and welcome page say so and link to the place to change them [§6]. The add-on's shortcuts override a website's own Ctrl+Shift+S/X/Y.
- **Accessibility:** the popup and switcher work fully by keyboard with a visible focus outline, the toast is read out by screen readers, and text meets WCAG AA contrast [NFR-7].
- **Doesn't break pages:** the toast and screenshot layer don't change how the page looks, and they're fully removed when closed [NFR-8].
- **Incognito:** off unless the user allows it in Chrome. Once allowed, it works and syncs like a normal window, and the privacy policy says so. This needs no extra work, and a user who allows it wants those saves kept [NFR-15, D-31].
- **No limit** on the number of notebooks or notes. The Doc-almost-full warning covers the practical ceiling [D-26].
- **Sync alerts** are raised only when a note becomes ⚠ or Drive-full pausing starts, never for retries still in progress. They contain counts and fixed text, never note content, because notifications can show on the lock screen [FR-33a].

## Main user journeys
1. **Start a topic:** Ctrl+Shift+Y → type "rea" → Enter → toast "Now saving to React".
2. **Save text:** select text → Ctrl+Shift+X → "Added to React notes" → a few seconds later it's a new paragraph at the end of the React Doc.
3. **Screenshot:** Ctrl+Shift+S → drag a rectangle → "Added to React notes" → the image appears in the React Doc.
4. **Offline:** save 5 notes on a train → each toast says "Added to queue, waiting for internet connection for saving to React notes" and each note shows ⏳ → back online → they sync in order → ✓.
5. **Fix a wrong save:** the toast says "Added to Inbox notes" → open the popup → Move to… on the note → type "rea" → Enter (or "Create "React"") → "Moved to React notes" → it leaves the Inbox Doc and appears at the end of the React Doc.
6. **Read later:** open the eazy-notes Drive folder → one Doc per notebook, containing just the text and images in order.

## Screens
- **Welcome page:** learn the shortcuts, connect Google, pin the icon, turn on the copy fallback.
- **Popup – note list:** opened by clicking the toolbar icon. Check saves, search, filter, open the source, move, delete/undo, retry failed syncs.
- **Popup – notebook picker:** pick or create a notebook. Used as the quick switcher, the header dropdown and the Move to… dialog.
- **Popup – settings:** opened from a ⚙ button; Back returns to the list. Google account, notebooks (rename/delete), shortcuts, copy fallback, export/backup, about.
- **Popup – permission request:** a short explanation and an **Allow** button for clipboard access, and **Not now**. Either one closes the popup.
- **Popup – confirm:** confirm deleting a notebook, with **Delete** and **Cancel**.
- **Image viewer:** see a screenshot full size.
- **Toast** (on the page): confirms a save, a notebook switch or an error.
- **Screenshot layer** (on the page): drag to pick a rectangle.

## Explicitly not doing (v1)
- Two-way sync, or syncing edits and deletes to Docs.
- Editing a note's text.
- Tags, comments or notes added at save time.
- Filtering by site or tag. Automatic notebook rules.
- Real formatting in the Doc (bold, lists, code font). The Doc gets plain text.
- Headings, dates, source links or dividers in the Doc.
- AI cleanup or summaries.
- Automatic copy in Chrome's PDF viewer (it needs a scary permission or a bundled PDF viewer) [D-20].
- eazy-notes accounts, servers, analytics or telemetry.
- Signing in with a Google account other than the one Chrome uses.
- Mobile app. Firefox, Safari, Edge and Brave.
- Flashcards or spaced repetition.
- Sharing or team notebooks.
- Screenshots beyond the visible part of the tab (no full-page or scrolling capture).
- Saving images from the page by right-click.
- Undo for moves or notebook deletes.
- Automatically splitting a full Doc into a new one [D-9].
- Restoring an image that was on the clipboard.
- Importing notes. Reading notes inside the add-on beyond check/search/fix [D-15].
- More than 4 shortcuts (Chrome's limit).
- Changing shortcuts inside eazy-notes itself. Settings sends the user to Chrome's shortcut page.
- Black pop-ups on the page at moments the user didn't trigger. Sync alerts use system notifications instead.
- Alerts for every failed retry. Only final failures and Drive full are alerted.

## Later (not v1)
- AI cleanup (Concept / Why / Example) using the user's own key, off by default. The key is stored locally in the add-on, unencrypted. When it's on, note content also goes to the AI provider the user chose, and the privacy policy must change to say so [FR-38].
- Tag or one-line comment at save time [FR-39].
- Edit a note's text, local only [FR-40].
- Filter by source site or tag [FR-41].
- Automatic notebook rules ("react.dev → React") [FR-42].
- Real formatting in the Doc: bold, lists, code font [FR-43].

## Done means
- A new user installs the add-on, sees the welcome page, saves text from a normal web page with one key, and sees it in the Inbox Doc in Drive without help.
- The user switches notebooks with Ctrl+Shift+Y, saves text and a screenshot, and both appear in that notebook's Doc in save order.
- Saving works with one key in Google Docs and with Ctrl+C + key in a PDF, after a single permission prompt.
- 5 notes saved offline all reach their Docs in order once back online. None are lost or duplicated.
- Moving a note removes it from the old Doc and adds it to the end of the new one.
- Renaming a notebook renames its Doc. Deleting one leaves its Doc untouched.
- Exporting all notebooks produces one zip that opens with readable Markdown and every image.
- The speed targets for saves and the popup are met (see Key rules).
- A screenshot never stays public in Drive.
- After Disconnect (or lost access), a save's toast says to connect Google Drive, the toolbar icon keeps a "!" and the popup shows a **Connect** banner for as long as notes are waiting.
- When a note becomes ⚠ or Drive fills up, the user gets a notification titled "eazy-notes" right away, and the next save's toast repeats it.
- The add-on is live on the Chrome Web Store with a privacy policy, after Google's brand verification is done (so users see no "unverified app" warning) [P-27].

## Open questions
None open. All were settled with the founder on 2026-12-05 and are recorded as D-22 to D-31:
- **Q-1 Retry limit:** 8 tries or 24 h; offline time doesn't count; retries resume when online [D-22].
- **Q-2 Drive full:** pause all syncing, show Retry now, and alert the user [D-23].
- **Q-3 Save speed:** under 0.2 s for normal saves, under 0.3 s for copy-fallback saves [D-28].
- **Q-4 "Didn't sync" filter:** kept [FR-15].
- **Q-5 Shortcut text:** the user's actual shortcut everywhere. Settings lists all 4, each with a Change button to Chrome's page [D-25].
- **Q-6 Limits:** no limit on notebooks or notes [D-26].
- **Q-7 Backup reminder:** only an all-notebooks export resets it [D-27].
- **Q-8 Support:** GitHub issues [D-29].
- **Q-9 "FR-47":** a typo for FR-45, now fixed.
- **Q-10 Prototype fallbacks:** all accepted in advance, except where no fallback exists (screenshots in Docs, and the two clipboard checks): then the founder decides. This PRD is updated after the prototype [D-30].
- **Q-11 Incognito:** Chrome's default; saves are kept and synced when allowed; the privacy policy says so [D-31].
- **Q-12 How sync alerts reach the user:** system notification titled "eazy-notes" showing the message, plus a "!" badge, plus a second line on the next save's black toast [D-24]. (A separate, persistent "!" also shows while Google isn't connected and a note is waiting, M-53.)
- **Q-13 Changing shortcuts:** a Change button opens Chrome's shortcut page [D-25].
- **Q-14 When to alert:** only when a note becomes ⚠ or Drive-full pausing starts, never for retries still in progress [FR-33a].

## Technical notes found in sources
*Not part of the PRD. Set aside for ARCHITECTURE.md.*
- Platform: Chrome extension, Manifest V3. Supports current and previous stable Chrome only.
- Stack: TypeScript (strict), no UI framework, esbuild + `tsc --noEmit`, Vitest + fake-indexeddb, Playwright. One runtime dependency: Turndown + GFM plugin. Node pinned via `.nvmrc`. Separate dev manifest (with `key`) and store manifest.
- Permissions: `storage`, `unlimitedStorage`, `contextMenus`, `activeTab`, `scripting`, `downloads`, `identity` + `oauth2` (`drive.file`), `alarms`, `clipboardWrite`, `offscreen`, `notifications` (install warning "Display notifications"); optional `clipboardRead`. No host permissions (to be confirmed by prototype; fallback is `https://www.googleapis.com/*`).
- Parts: service worker (the only writer), injected page scripts (probe, capture, ui), offscreen document (clipboard, zip), popup, welcome page, viewer page. Messages between pages use BroadcastChannel and checked runtime messages.
- Storage: IndexedDB stores `notebooks`, `notes`, `thumbs`, `images`, `queue`, `pendingDriveFiles`; `chrome.storage.local` and `chrome.storage.session` for settings and state. Note IDs are ULIDs, and a SHA-256 content hash is kept per note.
- Sync: one global ordered queue; backoff 30 s → 2 m → 10 m → 30 m; `Retry-After` honoured on 429; ~1 write/s and ~5 reads/s rate limit; 25 s request timeout; errors grouped into pause / transient / per-note / recreate.
- Google: `identity.getAuthToken`; Drive v3 + Docs v1; named ranges (`en_<noteId>_<seq>`) to find notes again and to detect lost replies; `requiredRevisionId` writes; cached Doc end state; folder found via `appProperties`; token revoked on disconnect; tokens never stored.
- Images: uploaded to `eazy-notes/screenshots`, shared by link, inserted, then deleted. The upload copy is ≤ 2× Doc width and ≤ 25 MP. Doc size limit is ~1.02M characters.
- Screenshot crop uses `captureVisibleTab` and the scale `bitmap.width / innerWidth`; Chrome allows ~2 captures/s.
- Toast and overlay are isolated in Shadow DOM and built without `innerHTML`.
- Export: store-only zip built in the offscreen document, saved to `Downloads/eazy-notes/eazy-notes-<name>-YYYY-MM-DD.zip` with `notes.md` and `images/<note-id>.png`.
- Release setup: Web Store developer account ($5); privacy policy site (e.g. GitHub Pages, verified in Search Console); Google Cloud project with Docs + Drive APIs, consent screen "In production", brand verification, and a Chrome-extension OAuth client tied to the pinned extension ID.
- Prototype items are R-1…R-25 in ARCHITECTURE §18; T-2.2 and T-2.3 run them.
- Sync alerts: `chrome.notifications` (title "eazy-notes"; ids `sync-failed`/`drive-full`), plus `pendingAlerts` read by the next save toast. Chrome has no API for an add-on to change its own shortcuts; Settings opens `chrome://extensions/shortcuts`.
- Module layout, message list and testing plan: ARCHITECTURE §4.1, §7, §15. Build order: IMPLEMENTATION-PLAN milestones.
