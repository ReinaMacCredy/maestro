# maestro

Maestro keeps the artifacts of work done with coding agents as plain files:
trackers, reports, decisions, prototypes, reference pages. An artifact is a
markdown file, or a folder with an `index.md`, whose header says what it is
and who has to read it. There is no database, daemon, hook or plugin; every
list is computed by scanning the files.

It is a command line tool written in TypeScript. It runs on
[Bun](https://bun.sh) and has no dependencies.

## Install and update

```sh
curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
```

The script needs `git` and Bun 1.4 or newer. It puts a checkout of the newest
release in `~/.maestro/source` and a `maestro` command in `~/.local/bin`.
Run the same line again to update. `MAESTRO_SOURCE_DIR` changes the
directory and `MAESTRO_REF` installs a branch or tag of your choice.

Then tell maestro who you are; without this it uses your login name:

```sh
mkdir -p ~/maestro && echo "Ada" > ~/maestro/owner
```

## Coming from maestro 0.131 or earlier

This maestro replaces the SQLite one. `work`, `decision`, `topic`, the
session hooks, the skills and the recipes are gone. The old `maestro update`
does not bring you here: you stay on 0.131 until you run the install line
above.

When you do, the old version stays available as `maestro-legacy` and nothing
of yours is changed. Moving is a separate command, and it shows what it would
do before it does anything:

```sh
maestro migrate --all            # every registered repository, then ~/maestro
maestro migrate --all --apply
```

For each store it writes the old work items and decisions to read-only
markdown under `.maestro/old/`, carries the open items of the last 30 days
into a tracker named `common`, and removes what the old install wired in:
its hook files and hook entries in `.claude/settings.json` and
`.codex/hooks.json`, and its block in `AGENTS.md` and `CLAUDE.md`. The run for
`~/maestro` also moves the old skills and their links, the old method files,
the runtime copy and `maestro-legacy` to the Trash. The SQLite files
themselves (`store.db`, `maestro.db`) are never touched. Without `--all`,
`maestro migrate` handles the repository you are in, and `--home` handles
`~/maestro`.

## The model

| Kind | Life | Read by default by |
|---|---|---|
| `tracker` | living | everyone |
| `ref` | living | everyone |
| `report`, `decision`, `prototype` | ephemeral | you |
| `brief`, `investigation` | ephemeral | the agent |

An ephemeral artifact waits until its reader has acted, then it is ended with
`maestro done`; what was not kept goes to the Trash. A living one has an
owner and a date it was last refreshed. A tracker is one initiative: goals,
rules, numbered items and a change log, and an item is closed only with a
check that passed at the current commit or with a statement.

Artifacts live in `.maestro/topic/<slug>/` of a repository's main checkout,
shared by its worktrees and normally git-ignored. Outside a repository, or
with `--home`, the store is `~/maestro`.

```sh
maestro new tracker "Parser rewrite" --topic parser --goal "streaming input"
maestro item add "tokenizer" --topic parser
maestro check 1 "bun test tests/tokenizer.test.ts" --topic parser
maestro item state 1 done --topic parser
maestro new report "Tokenizer benchmark" --topic parser
maestro queue                    # what waits on you, across every store
maestro overview                 # the same, and more, as one page
```

`maestro help` is the whole reference, on one page.

## Contributing, security, and license

Contributions follow the toolchain, layout, and checks in
[`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md). Report a
suspected vulnerability through the private channel in
[`SECURITY.md`](SECURITY.md), never a public issue. Maestro is released under
the MIT license; see [`LICENSE`](LICENSE).
