# CLAUDE.md

How to work in this repo. Product truth lives in `docs/AI/PRD.md`; design in `docs/AI/ARCHITECTURE.md`.

## Internal standards
Before writing code or committing, read and follow every file in `docs/internal/`. These rules are mandatory, override all other docs if they conflict, and must be followed silently.

## Before writing code (read in this order)
1. This file.
2. Every file in `docs/internal/`.
3. `docs/AI/PROGRESS.md`: where we are.
4. The current task in `docs/AI/IMPLEMENTATION-PLAN.md`, including its "done when" criteria.
5. The sections of `docs/AI/ARCHITECTURE.md` the task touches.
6. `docs/AI/PRD.md`, only when product behaviour is unclear.

## Commands
- Install: `npm ci` (Node version from `.nvmrc`)
- Dev build (watch, load `dist/dev/` unpacked): `npm run dev`
- **Required:** `npm run check` (tsc + ESLint + Prettier)
- **Required:** `npm run test` (Vitest unit + integration)
- **Required when the task touches UI, page scripts or a user flow:** `npm run e2e` (Playwright)
- **Required:** `npm run build` (fails if bundle budgets are exceeded)
- Fix formatting: `npx prettier --write <files>`
- Release package: `npm run release` (only when asked)

## Where code goes
- New file: place it per the tree in Architecture §4.1; name it per §4.4.
- Pick the layer from the table in §4.2; obey the import rules in §4.3 (ESLint enforces them).
- Tests mirror `src/` under `test/unit/`; integration in `test/integration/`; e2e in `test/e2e/<flow>.spec.ts`. What must always have tests: §15.5.
- User-facing strings go in `src/shared/copy.ts`; constants in `src/shared/constants.ts`.

## Never touch
- `dist/` and any other build output or generated file.
- `package-lock.json`, except as the result of installing a dependency the task requires.
- `.env*`, keys, tokens, any secret.
- `CLAUDE.md`, `docs/AI/*`, `docs/internal/`. Exceptions: the lead edits `docs/AI/PROGRESS.md`; the `docs-keeper` edits `PRD.md`, `ARCHITECTURE.md` and `IMPLEMENTATION-PLAN.md` when the lead assigns it.

## Team
The build runs as an agent team: one **lead** and at most 10 **teammates** at a time (prefer 3–5). Agent definitions live in `.claude/agents/`; start the lead with `claude --agent team-lead`.
- **Lead:** picks tasks, assigns them, gets each one reviewed, runs the checks, commits, owns `docs/AI/PROGRESS.md`, handles human-in-the-loop tasks and is the only agent that asks the user questions. Writes no feature code. The only agent that commits or edits `PROGRESS.md`.

- **Teammates:** `backend-dev`, `frontend-dev`, `fullstack-dev`, `platform-dev`, `release-dev`, `test-writer`, a read-only `reviewer`, and the `docs-keeper`, which carries decisions and deviations from `PROGRESS.md` into the other `docs/AI` files and keeps them consistent with each other. Each does one assigned task in the shared working folder, editing only that task's "Files owned", then reports to the lead. Teammates never commit and never switch branches.
- Spikes run in a separate worktree the lead creates on a `spike/*` branch, with nothing committed.
- The lead assigns any task whose **Depends on** list is done, within the current milestone (M2 spikes run alongside M3–M6), and never two running tasks that share a file. At the end of each milestone the lead stops for the user's review before starting the next.

## Working rules
- Each agent works on one `IMPLEMENTATION-PLAN.md` task at a time and stops when it is done.
- Stay inside the current task: no extra features, dependencies or files.
- Product behaviour comes from `docs/AI/PRD.md`, never from guesswork.
- If a requirement is ambiguous or a doc and the code disagree: a teammate stops that task and reports to the lead. The lead logs it under Blockers in `PROGRESS.md`, answers it if the docs already settle it, and otherwise asks the user, who decides.
- Spike results: a fallback listed in Architecture §18 is pre-approved; the lead records it under "Spike results". A failure of R-5, R-20 or R-21 (they have no fallback) or any fallback not in §18 is a blocker for the user.

## Committing
- Only the lead commits. Commit only green code: every required command passes at every commit.
- Commit only major changes: one commit per completed task (two at most for a large one), staging that task's "Files owned". Small tasks or follow-up fixes that belong together may share one commit, but never bundle a whole milestone into one commit.
- No commits of their own for review fixes, follow-ups, the docs-keeper's edits or `PROGRESS.md` updates: fold them into the next task commit (the milestone-close `PROGRESS.md` update goes into the milestone's last task commit).
- Every commit follows the rules in `docs/internal/`.

## Finishing a task
1. Teammate: run every required command; all pass. Report to the lead: what changed, files touched, check results, anything unclear.
2. Lead: have the reviewer check the task against its "done when" criteria, PRD.md, ARCHITECTURE.md and every file in `docs/internal/`; have fixes made if needed.
3. Lead: rerun every required command; all pass.
4. Lead: commit.
5. Lead: in `docs/AI/PROGRESS.md`, mark the task `[x]` with its commit hash, and update Active work and Next up.
