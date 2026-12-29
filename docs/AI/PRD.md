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
- M-02 Save the selected text from the right-click menu item "Save to eazy-notes", shown only when text is selected. With 2 or more notebooks it is a submenu: the active notebook (labelled "(current)") and every other notebook, Inbox first, then by name. Picking one saves there without changing the active notebook [FR-2].
- M-03 Keep formatting (code, lists, headings, bold/italic, links) on pages where the selection can be read directly. Save plain text everywhere else; there, a right-click save gets Chrome's own copy of the selected text, which can lose line breaks [FR-2, FR-5].
- M-04 Save text selected inside text boxes. Never read password fields [FR-7].
- M-05 Say "Nothing selected. Highlight some text first, then press the shortcut." and save nothing when the selection is empty or only spaces [FR-4].
- M-06 Make the shortcut work in Google Docs/Sheets/Slides and drawing-style apps by having the page copy the selection itself. The user still presses one key, and their previous clipboard text is put back afterwards [FR-8].
- M-07 Make the shortcut work in Chrome's PDF viewer and in embedded frames from other sites: the user presses Ctrl+C first, then the shortcut. Chrome doesn't let add-ons see the selection inside the PDF viewer or run code in frames from other sites, so the add-on can't copy for the user there. Right-click works there with no extra step [FR-8].
- M-08 Ask for clipboard access only the first time M-06/M-07 needs it, or when the user turns on "Make the shortcut work in PDFs and Google Docs". Chrome's prompt reads "Read data you copy and paste". If the popup can't open by itself to ask, the toast says "Click the eazy-notes icon to finish setup". Finish the save right after the user allows it [FR-8]. "Not now" only skips that one save: the next time the shortcut needs clipboard access, it asks again. With the switch off, the shortcut never asks and never reads the clipboard; it shows the "Can't read the selection here" message instead.
- M-09 Refuse a save when nothing new was copied (nothing was copied, or, when you had to copy the text yourself, it's the same text as the last copy-fallback save): "This page hides selected text from extensions. To save it, press <copy key> to copy it, then press the save shortcut again. Or right-click → Save to eazy-notes.", where <copy key> is Ctrl+C, or ⌘C on Mac [FR-8].
- M-10 Store each note with its text or image, page title, address, time, notebook and sync status [FR-3].

**Screenshots**
- M-11 Dim the page on a shortcut (default Ctrl+Shift+S), show a crosshair cursor and let the user drag a rectangle. Esc cancels silently (no toast). While the screenshot is in progress the page can't be scrolled, clicked or typed into [FR-9].
- M-12 Save exactly that rectangle, unchanged, as an image note. The dimming layer never shows in the image, and the crop is exact at any display scaling or page zoom [FR-10].
- M-13 Treat a drag smaller than 5×5 px as a silent cancel (no toast, no note). Say "Chrome allows about 2 screenshots a second. Wait a moment and try again." when screenshots are taken faster than Chrome allows [FR-10, §4.2].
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
- M-22 Show a black toast in the bottom-right for about 4 seconds after every save (error toasts stay about 5 seconds): "Added to <notebook> notes" (never "notes notes": if the name already ends in "notes", it isn't repeated, so a notebook called "React notes" gives "Added to React notes"). When the note can't reach Docs yet, a second sentence says why: Google Drive sync off → "Google Drive sync is off, so it's saved on this computer."; Google not connected (never connected, disconnected, or access lost) → "Saving to Google Docs is queued up. Please connect your Google account."; offline → "Saving to Google Docs is queued up. Please connect to the Internet." The first that applies, in that order, wins. Copy-fallback saves also show the first few words of what was saved, so a wrong save is obvious: 'Added to React notes: "useEffect runs after…"', followed by the same second sentence when one applies [FR-18, D-11].
  - The toast then fades out. A new toast replaces the one showing; toasts never stack. The toast never takes focus.
- M-23 Use the same toast for errors. Where a page can't show a toast, put a ✓ or "!" on the toolbar icon for 2 seconds instead [FR-18]. With "!", the reason the toast would have shown also appears as a Chrome notification and as the icon's tooltip on that tab, e.g. on Chrome's own pages: "eazy-notes can't save on this page. Chrome blocks extensions on its own pages, the Chrome Web Store and extension pages. Open a website and try again."

**Popup**
- M-24 List notes newest first, each as a card: a snippet (the first ~2 lines) or thumbnail, source title, the site's name (e.g. "react.dev"), relative time ("5 min ago") and a sync icon. Every sync icon has a text label: "Synced", "Waiting to sync" or "Sync failed: <reason>. Retry". Text notes have a **Copy** button that copies the note as Markdown; "Copy shown notes as Markdown" copies every note the current filter and search show [FR-19].
- M-25 Open a note's original page in a new tab from its source title [FR-20].
- M-26 Delete a note with 5 seconds to undo. Undo can be reached with Tab [FR-21].
- M-27 Search note text, page title and address (case doesn't matter) within the current filter [FR-22].
- M-28 Under a **History** heading with the shown note count, filter the list with one flat dropdown: "All notebooks", "Not synced" (waiting or failed), then every notebook (Inbox first, then by name), each with its note count. The active notebook is the default [FR-15].
- M-29 The top of the popup shows, in this order [§4.5]:
  - "Current notebook" with a large dropdown naming the active notebook (opens the notebook picker), a **+** button that opens an inline "New notebook name" field with **Create** and **Cancel** (the new notebook becomes active), and a larger Settings gear.
  - A **Google Drive sync** card with an on/off switch (M-54) and a status line with a dot: "Connected · all notes synced", "Saving N notes to Google Docs…", "Not connected", "Not connected · N notes waiting", "Offline · N notes waiting", "Connecting to Google…", "Paused · Google Drive is full", or with the switch off "Paused · notes are saved on this computer only". When any note failed, "· N didn't sync" is added; clicking it selects the Not synced filter.
  - Not connected with nothing waiting: **Connect** sits in the card.
  - When saving is held up, an orange warning bar under the card says why, with its button: not connected and notes waiting → "Saving to Google Docs is queued up. Please connect your Google account." with **Connect**; offline with notes waiting → "Saving to Google Docs is queued up. Please connect to the Internet." with **Retry now**; access lost → "Reconnect Google" plus the wrong-account text when known, with **Reconnect**; Drive full → "Google Drive is full. Free space, then retry", with **Retry now**. The bar can't be dismissed and goes away when the cause is gone (M-53).
- M-30 Show two large buttons, "Open <notebook> notebook in Google Docs" (wrapping onto several lines for long names) and "Open Drive folder". Each stays in place, greyed out, while it can't be used: Google not connected, Drive sync off, or (Docs button) that notebook has no Doc yet [§4.5].
- M-31 Show empty states: "No notes yet. Select text and press <your save shortcut>." (the user's actual shortcut) and "No notes match" [§4.5, D-25].
- M-32 Use one dark theme with blue accents in the popup and the welcome page, whatever the computer's light/dark setting (the toast is always black). The popup scrolls as one page, and its footer reads "Eazy Notes developed by Udbhav Sai K", the name linking to https://udbhavsai.com [§4.5].
- M-33 Provide Settings: Google connect/disconnect/reconnect, account email and "Open Drive folder"; the notebook list with rename/delete; all 4 shortcuts with their current keys, each with a **Change** button that opens Chrome's shortcut page (Chrome doesn't let add-ons change their own shortcuts); the copy-fallback switch with an explanation of where it applies (Docs/Sheets/Slides copy automatically; PDFs and some embedded frames need the copy key first); **Downloads** (M-34); About (version, one-way sync line, uninstall warning, support link, privacy policy link, "Copy debug info"); **Remove extension** (M-55). Each section is a card, and shortcuts show as key caps [FR-23].
  - The shortcut keys are read again every time the popup opens, so they're always current. Text everywhere shows the user's actual keys, because fixed text would be wrong on a Mac and after the user changes a key.
  - The 4th shortcut opens the popup and has no default key; the user can set one.

**Downloads and backup**
- M-34 Download one notebook or all notebooks. The list has "Download <notebook> notebook" (shown while a notebook is picked in the filter) and "Download all notebooks"; Settings → Downloads has a notebook menu and **Download…**. Each asks for a format: "Local copy (.md + images)" is one zip with one Markdown file per notebook, named after it (`<notebook>.md`), plus an `images/` folder; notes are grouped by source page, in time order, with each page's title, address and date, and images are linked inside the zip. "Google Docs copy (.docx)" downloads the notebook's Google Doc as .docx (several notebooks → one zip), including edits made in Docs; it is greyed out, with the reason, while Google isn't connected, Drive sync is off, or the notebook has no Doc. One zip means one download, with no "Save as" prompt per file even when Chrome's "Ask where to save" is on [FR-24, FR-25, D-10].
- M-35 (Removed 2026-12-29 at the user's request.) There is no "Last backup" line or backup banner. While Google is connected the Google Docs are the backup; while it isn't, the not-connected warning (M-29) asks the user to connect, and the download buttons (M-34) make a local copy on demand [FR-26].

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
- M-54 A **Google Drive sync** switch on the popup's Drive card (on by default). Off pauses syncing: notes are kept on this computer, nothing is sent to Google, the toolbar "!" for not connected is not shown, and the Docs/Drive buttons and the Google Docs download are greyed out. Turning it back on syncs everything that waited [FR-32].
- M-55 Settings → **Remove extension** opens a dialog that warns how many notes on this computer will be deleted (the Google Docs are not touched), with "Download all notes, then remove" (downloads the local copy of all notebooks, then asks Chrome to remove the add-on), "Remove without downloading" and Cancel. Chrome asks the user to confirm the removal either way [FR-28].
- M-53 Alert the user right away when a note becomes ⚠ or when Drive is full. Use a Chrome system notification under the title **eazy-notes** showing the message, put a "!" on the toolbar icon, and add the same message as a second line on the next save's black toast [FR-33a, D-24]. The messages:
  - "N notes didn't sync. Open eazy-notes to retry." (N = how many notes are failed now).
  - "Google Drive is full. Notes are waiting to sync." (once per Drive-full pause, removed when the pause ends).
  - One notification per kind of problem: a newer one replaces the older one.
  - Not connected is a different kind of "!": while Google isn't connected (never connected, disconnected, or access lost) and at least 1 note is waiting, the toolbar icon shows a "!" with no notification. Opening the popup clears the alert "!" above but not this one: it stays until Google is connected or nothing is waiting. If an alert "!" is also showing, opening the popup clears the alert and this one remains.
- M-47 Warn when a Doc is about 80% full: "React Doc is almost full. Create a new notebook (e.g. React 2) soon." [FR-36, D-9].

**First run**
- M-48 Open a welcome page on install. A header ("Welcome to eazy-notes", one line on what it does, "Installed and ready"), then three numbered steps: **Pin it to your toolbar** (a small picture of Chrome's toolbar and the pin hint, or "Done" when already pinned), **Save your first note** (the save shortcut as large key caps, plus the right-click option), **Connect Google** (marked Optional, with Connect and "Skip for now: your notes are kept on this computer…"). Below: all 3 shortcuts (with a note when one couldn't be set and **Change shortcuts**), how notebooks work, the copy-fallback switch with its explanation, and "Keep a backup" with the uninstall warning [FR-37, D-17].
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
- **Uninstalling deletes local notes.** The Docs and downloads are the backups. The welcome page, Settings → About and the Remove extension dialog (M-55) say so [FR-28].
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
4. **Offline:** save 5 notes on a train → each toast says "Added to React notes. Saving to Google Docs is queued up. Please connect to the Internet." and each note shows ⏳ → back online → they sync in order → ✓.
5. **Fix a wrong save:** the toast says "Added to Inbox notes" → open the popup → Move to… on the note → type "rea" → Enter (or "Create "React"") → "Moved to React notes" → it leaves the Inbox Doc and appears at the end of the React Doc.
6. **Read later:** open the eazy-notes Drive folder → one Doc per notebook, containing just the text and images in order.

## Screens
- **Welcome page:** learn the shortcuts, connect Google, pin the icon, turn on the copy fallback.
- **Popup – note list:** opened by clicking the toolbar icon. Check saves, search, filter, open the source, copy as Markdown, move, delete/undo, retry failed syncs, download, turn Google Drive sync on or off, create a notebook.
- **Popup – notebook picker:** pick or create a notebook. Used as the quick switcher, the header dropdown and the Move to… dialog.
- **Popup – settings:** opened from a ⚙ button; Back returns to the list. Google account, notebooks (rename/delete), shortcuts, copy fallback, downloads, about, remove extension.
- **Popup – permission request:** a short explanation and an **Allow** button for clipboard access, and **Not now**. Either one closes the popup.
- **Popup – confirm:** confirm deleting a notebook, with **Delete** and **Cancel**.
- **Popup – dialogs:** pick a download format (local copy or Google Docs copy); confirm removing the add-on (M-55).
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
- **Q-4 "Didn't sync" filter:** kept, as "Not synced" (waiting or failed) in the flat filter (M-28) [FR-15].
- **Q-5 Shortcut text:** the user's actual shortcut everywhere. Settings lists all 4, each with a Change button to Chrome's page [D-25].
- **Q-6 Limits:** no limit on notebooks or notes [D-26].
- **Q-7 Backup reminder:** removed (M-35, 2026-12-29) [D-27].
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
- Release setup: Web Store developer account ($5); privacy policy site (Cloudflare on the developer's domain, verified in Search Console); Google Cloud project with Docs + Drive APIs, consent screen "In production", brand verification, and a Chrome-extension OAuth client tied to the pinned extension ID.
- Prototype items are R-1…R-25 in ARCHITECTURE §18; T-2.2 and T-2.3 run them.
- Sync alerts: `chrome.notifications` (title "eazy-notes"; ids `sync-failed`/`drive-full`), plus `pendingAlerts` read by the next save toast. Chrome has no API for an add-on to change its own shortcuts; Settings opens `chrome://extensions/shortcuts`.
- Module layout, message list and testing plan: ARCHITECTURE §4.1, §7, §15. Build order: IMPLEMENTATION-PLAN milestones.
