---
title: Coming from 0.131
description: Move from the SQLite maestro (0.131 and before) to 1.0 with maestro migrate.
---

This maestro replaces the SQLite one. `work`, `decision`, `topic`, the
session hooks, the skills and the recipes are gone. The old `maestro update`
does not bring you here: you stay on 0.131 until you run the
[install line](/getting-started/install/).

When you do, the old version stays available as `maestro-legacy` and nothing
of yours is changed. Moving is a separate command, and it shows what it would
do before it does anything:

```sh
maestro migrate --all            # every registered repository, then ~/maestro
maestro migrate --all --apply
```

## What it does

For each store it:

- writes the old work items and decisions to read-only markdown under
  `.maestro/old/`;
- carries the open items of the last 30 days into a tracker named `common`;
- removes what the old install wired in: its hook files and hook entries in
  `.claude/settings.json` and `.codex/hooks.json`, and its block in
  `AGENTS.md` and `CLAUDE.md`.

The run for `~/maestro` also moves the old skills and their links, the old
method files, the runtime copy and `maestro-legacy` to the Trash. The SQLite
files themselves (`store.db`, `maestro.db`) are never touched.

## Options

```sh
maestro migrate [--apply] [--all] [--since YYYY-MM-DD]
```

- Without `--apply`, it prints what it would do and writes nothing.
- Without `--all`, it handles the repository you are in; `--home` handles
  `~/maestro`.
- `--since YYYY-MM-DD` carries the open items updated on or after that date
  instead of those of the last 30 days.

A dry run in a repository that never had the old store:

```text
$ maestro migrate
dry run on .../invoice; add --apply to write
no old store at .../invoice/.maestro/store.db; nothing to export
items exported 0, items carried 0, decisions exported 0, facts turned into refs 0, facts with a missing source 0, source directories registered 0, topic rows written 0, moved to Trash 0, hook handlers removed 0, blocks removed 0, 0.0 s
```

If migrate refuses a store, [Troubleshooting](/troubleshooting/#migrate) has
the two refusals it can give and what to do.
