# maestro

A small CLI that manages artifacts of work done with agents, as plain files:
no database, daemon, hooks, plugins or installer. TypeScript on Bun.

Layout:

- `bin/maestro.ts` is the entry; it only calls `main` in `src/cli.ts`.
- `src/cli.ts`: argument parsing, dispatch, the help page.
- `src/store.ts`: store resolution (git common dir, `--home`), the
  `~/maestro/stores` list, slugs, artifact headers, scanning, Trash moves.
- `src/tracker.ts`: `tracker.log` (append-only, locked) and the rendered
  `tracker.md`.
- `src/new.ts`, `src/items.ts`, `src/end.ts`, `src/read.ts`: the commands
  (`new`; `item`, `rule`, `check`; `done`, `promote`, `refresh`;
  `queue`, `show`, `search`, `sweep`).
- `src/pack.ts`: `pack` and `unpack`, a tracker's items carried to a machine
  without the store and the Return block applied back.
- `src/overview.ts`: `overview`, the page data computed from every store and
  filled into `src/overview.html`, the built page (committed, never edited by
  hand).
- `ui/`: the page source (React, shadcn/ui, Vite) with its own `package.json`
  and `bun.lock`; `sample-data.json` feeds `bun run dev`. After any change in
  `ui/`, rebuild with `cd ui && bun install --frozen-lockfile && bun run build`
  (rewrites `src/overview.html`) and `bun run lint`; the suite fails while the
  committed page is older than the `ui/` sources.
- `tests/` is `bun:test`; every test drives the CLI as a process through
  `tests/helpers.ts`.

Rules:

- Toolchain: bun only (runtime, `bun test`, `bunx tsc --noEmit`). No new
  dependencies: none for the CLI; the page's build toolchain lives in `ui/`
  only. No sqlite.
- Hermetic runs. Never run the CLI with the current directory inside this
  checkout, any worktree of it, or anywhere under `~/Code/maestro`, and never
  with the real HOME: a worktree resolves to the main checkout's store, which
  is the real one, and the Trash path comes from HOME. Every test and every
  hand run sets HOME to a temp directory and runs inside a `git init` fixture
  under the system temp directory. `run`/`spawnArgs` in `tests/helpers.ts`
  are the only places tests start the CLI, and they refuse any other cwd or
  HOME. `bun test` itself runs from the checkout root.
- Test-first: a red test that runs the CLI, the minimal change, green; then
  `bun test` and `bunx tsc --noEmit`.
- Commit per verified step; never push, tag, or release unasked, and do not
  change `version` in package.json.
