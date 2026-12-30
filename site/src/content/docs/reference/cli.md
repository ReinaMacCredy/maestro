---
title: CLI reference
description: The maestro help page, the environment variables and the files maestro reads.
---

`maestro help` (also `maestro --help`, `maestro -h`, or `maestro` alone) is the
command summary for an owner named `Ada`.

```text
maestro: artifacts of work done with agents, kept as plain files.

An artifact is a Markdown file or a folder with index.md.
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
  maestro why <text> [--at <ref> | --topic <slug>] [--json | --html | --draft]
  maestro verify <text> [--platform <name>] [--require <id> --policy <blob> --stdin]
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

Store commands accept --home and --by <who>. Inside a topic, omit --topic.
```

## Knowledge and verification

Start in a Git checkout. No tracker or initialization is required.

```sh
maestro why "retry"
maestro why src/items.ts --at HEAD~1 --json
maestro why "retry" --html > review.html
maestro why "retry" --draft > proposal.md
maestro verify "retry" --topic payments
```

Both commands show sources and verification, with the requested section first.
They read the committed tree at HEAD by default. Local edits and untracked
files stay out of the Git results. Pass a commit, branch or tag with `--at`.
A path is relative to the repository root. For a supported file you get its
opening excerpt, changes to that path and literal references to it. Other
queries match literal text and commit messages. A reference is a lead. Read
the cited source to distinguish a proposal, permission and obligation.

The search covers common documentation, code and test extensions. It skips
binary content and files over 1 MB, limits history to ten matching commits
and returns at most 100 excerpts of up to 2,000 characters each. A negative
result cannot establish that no rule exists. Use `--json` for structured
output or `--html` for an offline page with expandable sources. `why --draft`
prints a Markdown proposal with source locations. Shell redirection creates
or replaces the output file. Use a fresh private path and review before sharing.

### Reading an existing topic

Add `--topic payments` instead of `--at` to include the current local topic
from the main checkout. This adds the first matching excerpt from each
top-level Markdown file or folder index, matching titles and notes, all
tracker goals and rules, and checks for matching items. Use the topic slug
as the query to see every check. Check commands and output tails stay out
of this view. Other excerpts may still contain private text.

The log is read in place. Scratch, the generated tracker page, archived
topics and HOME stores stay outside the query. A damaged record produces
a warning. Earlier failures remain visible after an item is done. Old
checks, including remote returns, never decide a requirement. The two
project commands reject `--home` and `--by` and never update the registry.

### Checking a requirement

For a machine-readable assessment, a trusted caller supplies a policy
and observed runs separately. Keep the policy in Git, for example in
`checks/retry.json` on a reviewed base commit.

```json
{"id":"duplicate","target":"retry","platform":"web","runner":"mac","cases":["repeat"]}
```

The caller pins the Git blob from the trusted base and selects the **full**
commit that was actually tested. The policy must be present in the local
Git object database. A run file looks like this with the two IDs filled in.

```json
{"runs":[{"id":"duplicate","target":"retry","platform":"web","runner":"mac","policy":"FULL_POLICY_BLOB_ID","commit":"FULL_TESTED_COMMIT_ID","test":"repeat","count":1,"outcome":"pass","source":"CI/42"}]}
```

```sh
policy=$(git rev-parse "$TRUSTED_BASE:checks/retry.json")
maestro verify retry --at "$TESTED_COMMIT" --platform web \
  --require duplicate --policy "$policy" --stdin --json < runs.json
```

Keep the policy selection, the CLI itself and the evidence producer under
independent control. A candidate change must not supply these inputs to a
merge gate. Maestro compares the data it receives. It does not authenticate
the sender, inspect a CI service, execute tests, or approve a merge. A
definition embedded in the run file has no authority. Use a runner label
that identifies the required environment and configuration. Each observation
needs a named source, a positive integer test count and a `pass` or `fail`.
Use `setup_error` for a runner failure. Mismatches are listed separately
with their zero-based input index. The platform defaults to `all` and must
match exactly. It never narrows the source search.

| Exit | Meaning |
| --- | --- |
| 0 | A read completed, or every required case passed with `--require` |
| 1 | A source or revision could not be read |
| 2 | Invalid invocation or malformed input packet |
| 3 | Missing definition, missing applicable evidence or unresolved conflict |
| 4 | At least one required case definitively failed |

Conflicting outcomes for the same case stay unresolved. A definite failure
in a different case still returns 4. Review `assessment.cases` and
`assessment.excluded` for details. A plain read never certifies a change.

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
