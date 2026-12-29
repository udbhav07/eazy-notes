# eazy-notes

A Chrome extension that saves what you highlight on any web page to the right Google Doc with one key press.

Saving a useful snippet today means copy, switch to a Google Doc, find the right one, paste and switch back. eazy-notes cuts that to one shortcut. Notes are sorted into topic **notebooks**, and each notebook is copied into its own plain Google Doc in your Google Drive, so you can read your notes anywhere, including on your phone.

## What it does

- **Save text:** select text and press `Ctrl+Shift+X` (`⌘+Shift+X` on Mac), or right-click → *Save to eazy-notes* → pick any notebook. Formatting is kept where the page allows, with the page title and link.
- **Save a screenshot:** press `Ctrl+Shift+S` and drag a box around part of the page.
- **Notebooks:** switch the current notebook with the quick switcher (`Ctrl+Shift+Y`) or the popup's notebook bar, and create one with **+**. Search, filter, move, copy as Markdown and delete notes (with Undo).
- **Google Docs sync (optional):** every notebook is appended to its own Google Doc, in order, with offline catch-up and retry. A switch pauses sync so notes stay on this computer only.
- **Works where pages fight back:** Google Docs, PDFs and embedded frames, through an optional copy fallback. On pages Chrome blocks (its own pages, the Web Store), a notification says why nothing was saved.
- **Downloads:** a local copy (zip of one Markdown file per notebook plus images) or a Google Docs copy (.docx), for one notebook or all.
- **Remove safely:** Settings → Remove extension offers to download all notes first.

## Privacy

- No eazy-notes servers, accounts, analytics or tracking.
- Your notes go only to your own Google Drive, and only once you connect it. The `drive.file` permission lets the extension see only the files it created.
- The extension can't access a website until you press a shortcut or right-click on it.
- The clipboard is read only when you press the shortcut on a page that needs it, and only if you turned the fallback on.

Full policy: [eazy-notes.udbhavsai.com/privacy](https://eazy-notes.udbhavsai.com/privacy) (source in [site/](site/)).

## Status

✅ **Built and in release.** All 9 milestones are done; the Chrome Web Store submission is in progress.

| Milestone | Status |
|---|---|
| 1. Runnable skeleton | ✅ Done |
| 2. Google setup and prototype spikes | ✅ Done |
| 3. Saving text | ✅ Done |
| 4. Popup and notebooks | ✅ Done |
| 5. Screenshots | ✅ Done |
| 6. Copy fallback (Google Docs, PDFs) | ✅ Done |
| 7. Google Docs sync | ✅ Done |
| 8. Export and first run | ✅ Done |
| 9. Hardening and Chrome Web Store release | ⏳ Store review |

After v1 came a full UI redesign (dark theme, Drive sync card, downloads dialog, new welcome page). Live, task-level status, decisions and the to-do list are in [docs/AI/PROGRESS.md](docs/AI/PROGRESS.md).

## Run it locally

You need Node.js (the version in [.nvmrc](.nvmrc)) and Chrome.

```bash
npm ci        # install dependencies
npm run dev   # build into dist/dev/ and rebuild on changes
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `dist/dev/` folder.

| Command | What it does |
|---|---|
| `npm run check` | Type check, lint and formatting check |
| `npm run test` | Unit and integration tests (Vitest) |
| `npm run e2e` | Build, then end-to-end tests in Chrome (Playwright) |
| `npm run build` | Production build; fails if a bundle is too big |
| `npm run release` | Checks, tests and the store build → `dist/store.zip` (needs `.env.local`) |

**Release build.** `npm run release` reads `OAUTH_CLIENT_ID`, `PRIVACY_POLICY_URL` and `SUPPORT_URL` from `.env.local` (git-ignored) and writes `dist/store.zip`, the only file to upload to the Web Store. The dev build in `dist/dev/` carries a `key` and source maps, so never upload it.

**Website.** [site/](site/) is plain HTML (home page and privacy policy), deployed by Cloudflare with [wrangler.jsonc](wrangler.jsonc) on every push to `main`.

## How it's being built: vibe-coding with a Claude Code agent team

I design the product and the process; a team of Claude Code agents writes the code. The work is spec-driven: the agents build only from the docs below, and I review the result at the end of every milestone.

**How the agents work together**
- **Orchestration:** one lead agent reads the plan, picks every task whose dependencies are done, and fans it out to a specialist teammate. Up to 10 teammates run in parallel.
- **Safe parallel work:** every task lists the files it owns, and the lead never runs two tasks that share a file, so parallel agents can't overwrite each other.
- **Communication:** teammates message the lead with results, questions and blockers. The lead is the only agent that talks to me, so questions reach me in one place, with a recommended answer.
- **Quality gate:** a read-only reviewer checks each task against the specs and coding rules, then the lead reruns type checks, lint, unit, end-to-end and build checks before it commits.
- **One writer:** only the lead commits and updates the progress log, so there are no merge conflicts.
- **Spikes in isolation:** risky prototypes run in separate git worktrees on throwaway branches.
- **Docs stay true:** decisions made during the build are logged, then carried into the specs by a dedicated docs-keeper agent.
- **Fan-out for audits:** before building, 10 parallel agents audited 1,200+ requirement points against the specs, and 10 fresh agents independently re-verified the result.

**The agents** ([.claude/agents/](.claude/agents/))

| Agent | Role |
|---|---|
| `team-lead` | Assigns tasks, coordinates teammates, gets work reviewed, runs the checks, commits, and keeps the progress log |
| `backend-dev` | Background service worker, local database, Google sync engine and pure logic |
| `frontend-dev` | Popup, toast, screenshot overlay and other screens, with accessibility built in |
| `fullstack-dev` | Features that span the background worker, page scripts and popup |
| `platform-dev` | Toolchain, build, CI and Chrome platform APIs; runs page-side spikes |
| `release-dev` | Website (home page and privacy policy) and release documents |
| `test-writer` | Writes and fixes tests; runs speed and accessibility checks |
| `reviewer` | Read-only check of every task against the specs and coding rules |
| `docs-keeper` | Carries build decisions into the specs and keeps all docs consistent |

**The docs the agents build from** ([docs/AI/](docs/AI/))

| Doc | What's in it |
|---|---|
| [PRD.md](docs/AI/PRD.md) | What the product does and doesn't do, in plain language |
| [ARCHITECTURE.md](docs/AI/ARCHITECTURE.md) | How it's built: stack, data, flows, errors, risks, and why |
| [IMPLEMENTATION-PLAN.md](docs/AI/IMPLEMENTATION-PLAN.md) | The tasks in 9 milestones, each with its owned files, dependencies and "done when" |
| [PROGRESS.md](docs/AI/PROGRESS.md) | Live task board, decisions, deviations, blockers and spike results |
| [CLAUDE.md](CLAUDE.md) | Working rules every agent follows: commands, code layout, team roles, commits |
