# maestro

Maestro is a TypeScript CLI on Bun for project knowledge, verification and
optional work tracking. It uses plain files and Git. No daemon, session hooks
or installer inside the CLI.

Layout:

- `bin/maestro.ts` is the entry; it only calls `main` in `src/cli.ts`.
- `src/cli.ts`: argument parsing, dispatch, the help page.
- `src/project.ts` resolves project queries. `src/domain.ts` handles scope,
  history comparisons and handoff. `src/records.ts` reads and writes project
  Markdown. `src/evidence.ts` assesses supplied observations.
  `src/explorer.ts` renders the offline project view. `src/notes.ts` finds
  passages in local topics for `why`.
- `src/lifecycle.ts`: agent guide updates and uninstall. Preview by default,
  preserve user edits and stores, and apply only with `--apply`.
- `src/store.ts`: store resolution (git common dir, `--home`), the
  `~/maestro/stores` list, the owner's name (`MAESTRO_OWNER`, then
  `~/maestro/owner`, then the login name), slugs, artifact headers, scanning,
  and the move to each system's Trash (`~/.Trash`, the XDG home trash, the
  Recycle Bin, or the folder `MAESTRO_TRASH` names).
- `src/tracker.ts`: `tracker.log` (append-only, locked) and the rendered
  `tracker.md`.
- `src/new.ts`, `src/items.ts`, `src/end.ts`, `src/read.ts`: the commands
  (`new`; `item`, `rule`, `check`; `done`, `promote`, `refresh`;
  `queue`, `show`, `search`, `sweep`).
- `src/pack.ts`: `pack` and `unpack`, a tracker's items carried to a machine
  without the store and the Return block applied back.
- `src/seal.ts`: sealed packs (`pack --to`, `key`, `open`, `seal`): the
  envelope, built from `node:crypto` only. The comment at its top is the
  specification; change the two together.
- `src/overview.ts`: `overview`, the page data computed from every store and
  filled into `src/overview.html`, the built page (committed, never edited by
  hand).
- `src/migrate.ts`: `migrate`, the move out of an old (0.131 and before)
  SQLite store and the removal of what that install left behind. The only
  file that imports `bun:sqlite`; `cli.ts` loads it with a dynamic import, so
  no other command does.
- `scripts/install.sh`: the whole install and update path on macOS and
  Linux, shell only: a checkout at the newest release and a shim in
  `~/.local/bin`. `scripts/install.ps1` is the Windows one: `bun add -g` at
  the newest release. Both installers add the same short guide once to
  existing agent config directories unless MAESTRO_AGENT_GUIDE=0. Keep
  the guide in sync with the README and test with a temporary HOME.
  The CLI ships only
  what is in the checkout, so nothing a user needs may live outside `bin/`
  and `src/`. Releases of this line are tagged `1.2.3`, without a `v`: the
  old maestro's updater follows `v*` tags, and its users move only when they
  run the script.
- `ui/`: the page source (React, shadcn/ui, Vite) with its own `package.json`
  and `bun.lock`; `sample-data.json` feeds `bun run dev`. After any change in
  `ui/`, rebuild with `cd ui && bun install --frozen-lockfile && bun run build`
  (rewrites `src/overview.html`) and `bun run lint`; the suite fails while the
  committed page is older than the `ui/` sources.
- `tests/` is `bun:test`; every test drives the CLI as a process through
  `tests/helpers.ts`. `.github/workflows/ci.yml` runs the suite on Linux,
  macOS and Windows, so a test may not assume a path separator, a shell, or
  where the Trash is: `trashOf(home)` in the helpers names it.

Rules:

- Toolchain: bun only (runtime, `bun test`, `bunx tsc --noEmit`). No new
  dependencies: none for the CLI; the page's build toolchain lives in `ui/`
  only. No sqlite outside `src/migrate.ts`.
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
