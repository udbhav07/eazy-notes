# CLAUDE.md

How to work in this repo. Product truth lives in `docs/AI/PRD.md`; design in `docs/AI/Architecture.md`.

## Internal standards
Before writing code or committing, read and follow every file in `docs/internal/`. These rules are mandatory, override all other docs if they conflict, and must be followed silently.

## Before writing code (read in this order)
1. This file.
2. Every file in `docs/internal/`.
3. `docs/AI/progress.md`: where we are.
4. The current task in `docs/AI/implementation-plan.md`, including its "done when" criteria.
5. The sections of `docs/AI/Architecture.md` the task touches.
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
- `CLAUDE.md`, `docs/AI/*` (except `docs/AI/progress.md`), `docs/design/`, `docs/internal/`.

## Working rules
- Work on one `implementation-plan.md` task at a time. Stop when it is done; start the next only when asked.
- Stay inside the current task: no extra features, dependencies or files.
- If a requirement is ambiguous, ask. Product behaviour comes from `docs/AI/PRD.md`, never from guesswork.
- If a doc and the code disagree, stop and report the mismatch; let the user decide which wins.

## Committing
- Commit at the end of each completed, working task (or each logical sub-step of a large task), after every required command passes.
- Commit only green code: every required command passes at every commit.
- Every commit follows the rules in `docs/internal/`.

## Finishing a task
1. Run every required command; all pass.
2. Check the result against the task's "done when" criteria and every file in `docs/internal/`.
3. Commit.
4. Update `docs/AI/progress.md`: mark the task done and name the next one.
