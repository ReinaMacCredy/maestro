---
title: Artifacts and trackers
description: The model, with kinds, life, readers, trackers, checks and the two signals.
---

An artifact is a markdown file, or a folder with an `index.md`, whose header
says what it is: `id`, `kind`, `life`, `reader`, `serves`, `status`. Lists are
computed by scanning the files; nothing else is a source.

## Kinds and life

| Kind | Life | Read by default by |
|---|---|---|
| `tracker` | living | everyone |
| `ref` | living | everyone |
| `report`, `decision`, `prototype` | ephemeral | you |
| `brief`, `investigation` | ephemeral | the agent |

An **ephemeral** artifact waits until its reader has acted, then it is ended
with `maestro done`; what was not kept goes to the Trash. A **living** one has
an owner and a date it was last refreshed. A tracker and a ref are always
living; any other kind is ephemeral unless it is created with `--living`.

```sh
maestro new <kind> "<title>" --topic <slug> [--for <n>] [--living] \
    [--reader <who>] [--owner <who>] [--dir] [--from <path>]
```

`new` prints the path of the file it made. `--for <n>` names the tracker item
the artifact serves (its header then says `serves: <topic>#<n>`), `--dir`
makes a folder with an `index.md`, and `--from` turns a file or folder already
in the topic into an artifact.

## Readers and the queue

An artifact whose reader is the owner (you) is ended only on the owner's word.
`maestro queue` lists what waits on you, across every store, and
`maestro queue --reader <who>` what waits on someone else. The owner is
`MAESTRO_OWNER`, else the first line of `~/maestro/owner`, else the login
name.

`maestro overview` writes the same, and more, as one page: the queue,
initiatives, reference pages and storage of every store, in
`~/maestro/overview.html`. Run from a terminal, it opens the page.

## Ending and keeping

```sh
maestro done <id> (--keep <file>... | --nothing)
maestro done <topic> --close (--keep <file>... | --nothing)
maestro promote <id> [--owner <who>]
maestro refresh <id> "<what changed>"
```

`done` ends an ephemeral artifact and asks what to keep from it.
`done <topic> --close` ends a whole topic. `promote` makes an ephemeral
artifact living, and `refresh` records what changed in a living one.
`maestro sweep` lists what could go and moves nothing.

## Where the files are

Artifacts live in `.maestro/topic/<slug>/` of a repository's main checkout,
shared by its worktrees and normally git-ignored. Outside a repository, or
with `--home`, the store is `~/maestro`. `scratch/` inside a topic is never
read. `--topic` may be left out inside a topic folder.

Ended artifacts go to the system's own Trash: `~/.Trash` on macOS, the XDG
home trash on Linux, the Recycle Bin on Windows. `MAESTRO_TRASH` names a
folder to use instead.

## Trackers

A tracker is one initiative: goals, rules, numbered items and a change log.
The log is kept in an append-only `tracker.log`, rendered to `tracker.md`.

```sh
maestro new tracker "<title>" --topic <slug> [--goal "<text>"]...
maestro rule "<text>" --topic <slug>
maestro item add "<title>" [--owner <who>] --topic <slug>
maestro item note <n> "<text>" --topic <slug>
maestro item state <n> <open|doing|waiting|done|dropped> \
    [--statement "<text>"] [--ask "<question>"] [--answer "<text>"] --topic <slug>
maestro check <n> "<command>" --topic <slug>
```

An item that waits on an answer is set to `waiting` with `--ask`, and
`--answer` notes the reply when it leaves that state.

## Checks

`maestro check` runs a command at the checkout root and records its exit
code, the commit and the end of its output. An item is set to `done` only with
a check that passed at the current commit (HEAD), or with
`--statement "<what shows it is done>"`.

## Two signals

Under an item, the tracker also says when the check was never seen failing,
and when it failed and then passed at the same commit with nothing changed in
the tree. Both are worth a second look before you trust the green.

A check that passed on its first run:

```text
#1 done    tokenizer (owner Ada)
    check: exit 0 at d12ccd135, 0.0 s: bun test tests/tokenizer.test.ts
    signal: closed on a check never seen failing
```

A check that failed, then passed with nothing changed (here `false`, then
`true`):

```text
#2 done    parser (owner Ada)
    check: exit 0 at 595f6db45, 0.0 s: true
    signal: failed, then passed at 595f6db45 with nothing changed in the tree
```

## Finding things

```sh
maestro show [<id>|<topic>]
maestro search "<words>" [--limit <n>]
maestro sweep [<topic>] [--all]
```

`show` with no argument lists the topics of the store; with a topic it prints
the tracker. `search` looks across stores and prints where each hit lives.
