# maestro

TypeScript on Bun since v0.108.0 (0.107.x was the Rust line, whose stores are
preserved under `legacy/rust/`). Work happens on `main`; the
`rewrite-maestro-in-typescript` branch and the `.maestro/worktree/rewrite-ts`
worktree are retired.

Layout: `src/kernel/` is mechanism only (store, event log, cli,
loader); `src/plugins/` holds verbs and policies; `src/plugins/recipes/` and
`src/plugins/skills/` are prompt-first markdown; `bin/maestro.ts` is the entry;
`scripts/install.sh` is the curl installer; `site/` is the Starlight docs site
published by `.github/workflows/pages.yml`; `tests/` is `bun:test`.

Method: the recipe for the task (`~/maestro/WORKFLOW.md#routing`,
`maestro recipe show <name>`), `~/maestro/skills/maestro-topic`
for the record-depth rule (a one-sentence diff needing no SPEC.md or
VERIFY.md is done directly with inline verification and no record; work that
outlives the turn or needs proof is a work item; high-risk scope, coordinated
writers or the user's ask get a topic's SPEC.md and VERIFY.md). Topics live in
`.maestro/topic/<slug>/` (SPEC/VERIFY, with DECISIONS.md and NOTES.md
optional); NOTES.md is a free file nobody renders, the resume source is the
checkpoint on the work item (`maestro work show <id>`), and history lives in
the store (`maestro work note`, decisions), never in the file.

Rules:

- Toolchain: bun only (runtime, `bun:sqlite`, `bun:test`). Install from a
  checkout with `bun bin/maestro.ts install`; `maestro update` follows that
  checkout, fast-forward only.
- Kernel stays free of policy vocabulary (CI gate A2); no daemon, scheduler, or
  detached process (A1); no escape-hatch flags such as `lean` or `--lane light`
  (A3). Before pushing, run the suite with `bun scripts/test-shards.ts`, then
  `bunx tsc --noEmit`, `bun scripts/differential.ts` (an intended output change
  is approved in `tests/differential/approved-changes.txt`), and those greps.
- Test-first: red test, minimal change, green; the full suite runs after
  install, from the checkout being installed.
- Never hand-edit the `.claude/` and `.codex/` wiring; the installer owns those
  files.
- Commit per verified step; never push, tag, or release unasked.
- A maestro command that trips an agent is a bug in maestro: fix the seam (accept the reasonable invocation, or refuse it naming the right command), add the test, and note it under CHANGELOG Unreleased. Do not record it as a memory note.
