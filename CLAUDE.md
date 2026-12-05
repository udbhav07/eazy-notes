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
- `CLAUDE.md`, `docs/AI/*` (except `docs/AI/PROGRESS.md`, which only the lead edits), `docs/design/`, `docs/internal/`.

## Team
The build runs as one **lead** agent and up to 5 **teammates** at a time.
- **Lead:** picks tasks, assigns them, merges finished work into `main`, owns `docs/AI/PROGRESS.md` (the only agent that edits it), handles human-in-the-loop tasks and is the only agent that asks the user questions.
- **Teammate:** does one assigned task on its own branch in its own git worktree, then reports to the lead. Never edits `docs/AI/PROGRESS.md` and never commits to `main`.
- The lead assigns any task whose **Depends on** list is done, within the current milestone (M2 spikes run alongside M3–M6). At the end of each milestone the lead stops for the user's review before starting the next.

## Working rules
- Each agent works on one `IMPLEMENTATION-PLAN.md` task at a time and stops when it is done.
- Stay inside the current task: no extra features, dependencies or files.
- Product behaviour comes from `docs/AI/PRD.md`, never from guesswork.
- If a requirement is ambiguous or a doc and the code disagree: a teammate stops that task and reports to the lead. The lead logs it under Blockers in `PROGRESS.md`, answers it if the docs already settle it, and otherwise asks the user, who decides.
- Spike results: a fallback listed in Architecture §18 is pre-approved; the lead records it under "Spike results". An R-5 failure or any fallback not in §18 is a blocker for the user.

## Committing
- Commit only green code: every required command passes at every commit.
- A teammate commits its task on its own branch (1–3 commits per task). The lead reruns the required commands, then merges into `main`.
- The lead commits `PROGRESS.md` in batches: at the end of each milestone, or when a blocker or decision needs to be on record.
- Every commit follows the rules in `docs/internal/`.

## Finishing a task
1. Teammate: run every required command; all pass.
2. Teammate: check the result against the task's "done when" criteria and every file in `docs/internal/`.
3. Teammate: commit on the task branch and report to the lead.
4. Lead: rerun the required commands on the branch, merge into `main`.
5. Lead: in `docs/AI/PROGRESS.md`, mark the task `[x]` with its hash on `main`, and update Active work and Next up.
