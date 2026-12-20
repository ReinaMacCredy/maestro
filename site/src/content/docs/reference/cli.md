---
title: CLI reference
description: The maestro help page, the environment variables and the files maestro reads.
---

`maestro help` (also `maestro --help`, `maestro -h`, or `maestro` alone) is the
whole reference, on one page. This is its output for an owner named `Ada`;
where it says `Ada`, yours says your owner name.

```text
maestro: artifacts of work done with agents, kept as plain files.

An artifact is a markdown file (or a folder with index.md) whose header says
what it is: id, kind, life, reader, serves, status. Lists are computed by
scanning; nothing else is a source.
  kinds: tracker, ref (living); brief, report, decision, prototype,
         investigation (ephemeral unless --living)
  ephemeral: waiting until its reader has acted, then ended with done.
  living: has an owner and a refreshed date; tracker and ref always are.
A tracker is one initiative: goals, rules, numbered items, a change log.
An artifact whose reader is Ada is ended only on Ada's word.

Store: .maestro/ of the main checkout (worktrees share it); outside a
repository, or with --home, ~/maestro. Topics live in <store>/topic/<slug>/;
scratch/ in a topic is never read. Ended artifacts go to the Trash.

Commands:
  maestro new <kind> "<title>" --topic <slug> [--for <n>] [--living]
      [--reader <who>] [--owner <who>] [--dir] [--from <path>]
                          create an artifact; prints its path
  maestro new tracker "<title>" --topic <slug> [--goal "<text>"]...
  maestro item add "<title>" [--owner <who>] --topic <slug>
  maestro item note <n> "<text>" --topic <slug>
  maestro item state <n> <open|doing|waiting|done|dropped>
      [--statement "<text>"] [--ask "<question>"] [--answer "<text>"]
      --topic <slug>
                          done needs a passing check at HEAD, or --statement;
                          --answer notes the reply to a waiting item's ask
  maestro rule "<text>" --topic <slug>
  maestro check <n> "<command>" --topic <slug>
                          run at checkout root with Bash pipefail if available
  maestro done <id> (--keep <file>... | --nothing) [--said "<their words>"]
                          --said is required when the reader is Ada
  maestro done <topic> --close (--keep <file>... | --nothing)
  maestro promote <id> [--owner <who>]
  maestro refresh <id> "<what changed>"
  maestro queue [--reader <who>]      what waits on Ada (or <who>)
  maestro overview        queue, initiatives, references and storage across
                          stores in ~/maestro/overview.html, opened from a terminal
  maestro show [<id>|<topic>] [--all]    live work by default
  maestro show <topic> <n> | maestro show <topic> --log
  maestro search "<words>" [--limit <n>]
  maestro sweep [<topic>] [--all] [--limit <n>]    largest first, moves nothing
  maestro pack <topic> [--item <n>]... [--artifact <id>]... [--to <name>]...
      [--branch] [--plain]
                          items carried to a machine without the store; --to
                          encrypts them for that machine (.md.enc); --branch
                          commits them to .maestro-pack/, with --to or --plain
  maestro unpack <file> | maestro unpack --branch [<ref>]
                          apply the Return block of a pack that came back
  maestro key [add <name> <public key> | new <name>]   keys and recipients
  maestro open <file.md.enc> | maestro seal <file.open.md>
                          read a sealed pack; encrypt it back for its sender
  maestro migrate [--apply] [--all] [--since YYYY-MM-DD]
                          preview a move from SQLite to files. --apply moves
                          old hooks, skills and runtime to the Trash.

--topic may be left out inside a topic folder. Every command takes --home
and --by <who> (default $MAESTRO_BY, else user@host).
```

## Environment variables

| Variable | Read by | What it does |
|---|---|---|
| `MAESTRO_OWNER` | maestro | The owner's name. Without it, the first non-blank line of `~/maestro/owner`, else the login name. |
| `MAESTRO_BY` | maestro | Who is acting, recorded in the tracker's log. `--by <who>` takes precedence; without either, `user@host`. |
| `MAESTRO_KEY` | maestro | This environment's private key line, made by `maestro key new <name>` on the owner's machine, for an environment that keeps no files. When set, no key file is read or written. |
| `MAESTRO_TRASH` | maestro | A folder that ended artifacts go to instead of the system's Trash. |
| `MAESTRO_REF` | `install.sh`, `install.ps1` | A branch or tag to install instead of the newest release. |
| `MAESTRO_SOURCE_DIR` | `install.sh` | Where the checkout lives. Default `~/.maestro/source`. |
| `MAESTRO_REPO` | `install.sh`, `install.ps1` | The git URL to install from. Default the GitHub repository. |

## Files

| Path | What it holds |
|---|---|
| `.maestro/topic/<slug>/` | A topic of a repository's store, in its main checkout. |
| `.maestro/old/` | Closed trackers and exports from an old SQLite store. |
| `.maestro-pack/` | Packs committed on a branch by `maestro pack --branch`. |
| `~/maestro/` | The home store, used outside a repository or with `--home`. |
| `~/maestro/owner` | The owner's name, on its first non-blank line. |
| `~/maestro/key` | This machine's private key, made on first use. |
| `~/maestro/recipients` | The machines added with `maestro key add` or `maestro key new`, one `<name> <public key>` a line. |
| `~/maestro/overview.html` | The page `maestro overview` writes. |
| `~/.maestro/source` | The checkout `install.sh` keeps. |

## Releases

Releases of 1.0 and later are tagged without a `v` (`1.0.0`). The installers
take the newest such tag. Changes are listed in
[CHANGELOG.md](https://github.com/ReinaMacCredy/maestro/blob/main/CHANGELOG.md).
