---
title: eazy-notes privacy policy
---

# eazy-notes privacy policy

eazy-notes is a Chrome extension. It has no accounts, no servers of its own, no analytics and no tracking. Your notes leave your browser only to your own Google Drive, if you connect Google, or as an export file you download.

## What is stored on your device

Everything below stays in your browser's local storage and is removed when you uninstall the extension.

- Your notes: the text or image you saved, the page title, the page address, the time, the notebook, and the sync status.
- Your notebooks and settings, such as which notebook is active.
- Your Google connection state: the email address and account id of the connected Google account (the email is removed when you disconnect), the ids of your Drive folder and Docs, and a short list of recent sync errors used for "Copy debug info". The error list holds error types and codes, never note content, titles, addresses or tokens. "Copy debug info" copies it only when you press the button, and it goes wherever you paste it.
- Google sign-in tokens are held by Chrome, not by eazy-notes. The extension does not save them.

## What goes to Google, and when

Nothing goes to Google until you press "Connect Google" and approve the `drive.file` permission. That permission lets eazy-notes see and change only the files and folders it created itself. It cannot read the rest of your Drive.

Once you are connected, eazy-notes sends the following to Google Drive and Google Docs, using Google's own APIs:

- The text of each note you save, added to the end of the Google Doc for its notebook. The Doc gets the note's text only, not the page title or address.
- Screenshots (see below).
- Your notebook names, used as Doc names, and the names of the `eazy-notes` folder and its `screenshots` subfolder that it creates in your Drive.
- A request for your Google account email address and account id, used to check which account is connected and to show it in Settings.

When you are offline, or not connected, notes stay on your device and are sent later. Sync is one way: edits you make in a Doc never come back into the extension. eazy-notes does read the text and layout of the Docs it created, to add a note in the right place and to remove a moved note from its old Doc. It does not keep that text.

## Sync alerts

When a note fails to sync or Drive is full, eazy-notes shows a Chrome notification with a count and fixed text, never your note content. The "!" on the toolbar icon shows sync and connection problems.

## Export

You can export notebooks as a zip file of your notes (text, page titles, addresses, dates and images). It is saved to your Downloads folder, in `eazy-notes`. Nothing is uploaded, and the file stays on your device after you uninstall the extension.

## What goes nowhere else

No note content, page address, usage data or personal data is sent to the developer or to any other service. The extension makes no network requests other than to Google's APIs. It contains no analytics, advertising or tracking code.

The extension can read a web page only when you press a shortcut or use the right-click menu on that page. The clipboard is read only when you press the shortcut on a page that needs the copy fallback (for example a PDF or Google Docs), and only after you allow the optional "Read data you copy and paste" permission. It is never read in the background.

## Screenshots and temporary links

To place a screenshot in a Google Doc, eazy-notes uploads it to a folder inside the `eazy-notes` folder in your Drive, makes it viewable by anyone who has its link, inserts it into the Doc, and then deletes the file. The link is hard to guess because it uses Drive's random file id. It is normally live for only a few seconds. If the deletion fails, for example after a crash, it is retried on the next sync and when you disconnect.

The image stays visible in your Doc after the file is deleted. The Doc keeps the now-dead address of that temporary link.

## Clipboard restore

For some pages, eazy-notes copies your selection to read it, then puts your previous clipboard text back. The restored clipboard comes back as plain text. If you had an image on the clipboard, it is not restored.

## Incognito

The extension is off in incognito windows unless you allow it in Chrome's extension settings. Once you allow it, it works and syncs there like a normal window, and notes saved in incognito are kept and sent to your Google Drive.

## How to delete your data

1. Uninstall eazy-notes in Chrome. This removes all notes and settings stored on your device.
2. Delete any export zip files in `Downloads/eazy-notes`.
3. In Google Drive, delete the Google Docs and the `eazy-notes` folder that the extension created.

You can also press "Disconnect" in the extension's Settings, which asks Google to revoke the extension's access to your Google account. You can remove the grant at any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). Disconnecting does not delete your local notes or your Docs.

## Google API Limited Use

eazy-notes's use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy#additional_requirements_for_specific_api_scopes), including the Limited Use requirements. Data from Google APIs is used only to provide the extension's features. It is never sold, never used for advertising, and never shared with anyone else.

## Support

Questions and bug reports: [GitHub issues](https://github.com/udbhav07/eazy-notes/issues). These are public, so do not post private note content.

## Changes

If this policy changes, the new version will be published at this address.
