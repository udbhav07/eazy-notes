# Progress — eazy-notes

Live status log. Read this first. Only the lead edits this file; teammates report to the lead and never write here (see `CLAUDE.md` § Team). The lead updates it after every committed task, blocker and decision, and commits it in batches: at the end of each milestone, or when a blocker or decision needs to be on record. Requirements and design stay in [PRD.md](PRD.md) and [ARCHITECTURE.md](ARCHITECTURE.md); refer to them by ID here.

## Current status
- Milestone: 2 — Setup and prototype spikes (in progress)
- Last updated: 2026-12-06
- Summary: M1 done: T-1.1 and T-1.2 committed, check/test/e2e/build pass locally. Manual load in Chrome confirmed by the user; CI green on GitHub (run 47552272688). T-2.1 store-build question decided (see Decisions).

## Active work
| Task ID | Owner (agent name) | Started | Notes |
|---|---|---|---|
| T-2.2 | spike-page | 2026-12-06 | worktree ../eazy-notes-spike-page, branch spike/page |
| T-2.1 | lead | 2026-12-06 | waiting for the user's `.env.local` values |

## Task board

### M1 — Runnable skeleton
- [x] T-1.1 — Toolchain, build script and CI (commit: 8435d46)
- [x] T-1.2 — Hello extension and e2e harness (commit: aacab84)

### M2 — Setup and prototype spikes
- [~] T-2.1 — Google Cloud, OAuth client and extension ID (human-in-the-loop)
- [~] T-2.2 — Spike: page access, clipboard and latency
- [ ] T-2.3 — Spike: Google APIs from the service worker

### M3 — Contracts and local text save
- [ ] T-3.1 — Shared contracts and message router
- [ ] T-3.2 — IndexedDB schema and data helpers
- [ ] T-3.3 — Pure helpers: names, sanitize, crop, restricted URLs
- [ ] T-3.4 — Manifest permissions, listeners and install
- [ ] T-3.5 — Page scripts: probe, capture, toast
- [ ] T-3.6 — Save-text slice

### M4 — Popup and notebooks (local)
- [ ] T-4.1 — Popup shell and note list
- [ ] T-4.2 — Notebook and note services
- [ ] T-4.3 — Notebook picker and quick switcher
- [ ] T-4.4 — Move and delete in the note list
- [ ] T-4.5 — Settings and confirm views

### M5 — Screenshots
- [ ] T-5.1 — Screenshot capture slice
- [ ] T-5.2 — Thumbnails and image viewer

### M6 — Copy fallback
- [ ] T-6.1 — Offscreen document and clipboard
- [ ] T-6.2 — Fallback save modes A and B
- [ ] T-6.3 — Clipboard permission hand-off

### M7 — Google Docs sync
- [ ] T-7.1 — Google fake and HTTP client
- [ ] T-7.2 — Error classifier
- [ ] T-7.3 — Doc request builders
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
| R-1 | pending | T-2.2 | — |
| R-2 | pending | T-2.2 | — |
| R-3 | pending | T-2.2 | — |
| R-4 | pending | T-2.3 | — |
| R-5 | pending | T-2.3 | — |
| R-6 | pending | T-2.3 | — |
| R-7 | pending | T-2.3 | — |
| R-8 | pending | T-2.2 | — |
| R-9 | pending | T-2.2 | — |
| R-10 | pending | T-2.2 | — |
| R-18 | pending | T-2.2 | — |
| R-20 | pending | T-2.2 | — |
| R-21 | pending | T-2.2 | — |
| R-22 | pending | T-2.3 | — |
| R-23 | pending | T-2.3 | — |
| R-24 | pending | T-2.3 | — |
| R-25 | pending | T-2.3 | — |

## Blockers
| Task ID | What's blocked and why | What's needed |
|---|---|---|
| — | — | — |

## Decisions made during build
"Carried to docs" (in this table and Deviations) says where the docs-keeper put each row (doc and section, with date) or "no change needed". "pending" means not yet carried. In Deviations, "waiting for approval" means the user hasn't approved it yet, so it is not carried.

| Date | Decision | Reason | Doc that needs updating (if any) | Carried to docs |
|---|---|---|---|---|
| 2026-12-05 | `scripts/build.ts` exposes `__BUILD_TARGET__`, `__PRIVACY_POLICY_URL__`, `__SUPPORT_URL__` as esbuild defines (empty strings when unset in dev). The first task to use one adds a `declare const` and, if tests import that code, a matching `define` in `vitest.config.ts` (affects T-4.5, T-8.2). | §12.1's table says the URLs are links in Settings/Welcome and BUILD_TARGET toggles dev logging; no manifest field can carry them. | ARCHITECTURE §12.1 says "injected into the manifests"; could add "and as build-time defines". | ARCHITECTURE §12.1; IMPLEMENTATION-PLAN T-1.1, T-4.5, T-8.2 (2026-12-06) |
| 2026-12-05 | T-2.1 step 1: build the first Web Store draft with placeholder values: `BUILD_TARGET=store OAUTH_CLIENT_ID=placeholder PRIVACY_POLICY_URL=https://example.com SUPPORT_URL=https://example.com npm run build`, then zip `dist/store/`. The draft is never published; it only gets the permanent extension ID. | `npm run build` makes only `dist/dev/`, and the store build fails by design while those values are unset; the OAuth client can't exist before the ID. Decided by the user. | IMPLEMENTATION-PLAN T-2.1 step 1 (says `npm run build`). | IMPLEMENTATION-PLAN T-2.1 step 1 (2026-12-06) |
| 2026-12-05 | T-1.2 left three deliberate stopgaps because their proper files belong to later tasks. T-3.1 adds ErrorCode, replacing the plain-string `AppErrorShape.code` in `shared/messages.ts`, and returns a Reply error instead of silence for unknown or invalid messages. T-3.4 makes `sw/index.ts` call the `sw/messages.ts` handler and deletes the inline sender check. T-4.1 moves "eazy-notes v<version>" from `popup/main.ts` into `shared/copy.ts`. | Files are owned by those later tasks; reviewer flagged them so they aren't lost. | IMPLEMENTATION-PLAN T-3.1, T-3.4, T-4.1 steps | ARCHITECTURE §7.2; IMPLEMENTATION-PLAN T-3.1, T-3.4, T-4.1 (2026-12-06) |

## Deviations from docs
Anything built differently from PRD.md or ARCHITECTURE.md, and why. Each one needs the user's approval. Pre-approved §18 fallbacks go under Spike results, not here; a fallback that changes what a doc says also gets a Decisions row.

| Date | Deviation | Doc and section | Why | Approved? | Carried to docs |
|---|---|---|---|---|---|
| — | — | — | — | — | — |

## Next up
1. T-2.1 — Google Cloud, OAuth client and extension ID (after T-1.2; needs the user)
2. T-2.2 — Spike: page access, clipboard and latency (after T-1.2)
3. T-3.1 — Shared contracts and message router (after T-1.2)
