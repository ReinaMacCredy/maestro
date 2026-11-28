---
title: CLI reference
description: Every Maestro verb, its subverbs and flags.
---

The live binary is the final source of flag details:

```sh
maestro help
maestro help <verb>
maestro <verb> --help
```

`maestro help` lists every verb the running binary registers. A trailing `*`
marks a verb that runs under `MAESTRO_READ_ONLY=1`; on a root verb it means at
least one subverb does. Every verb accepts `--json`, which prints one compact
JSON success envelope; a failure prints the JSON error envelope on stderr.

## Work

### `work`

```sh
maestro work add "<title>" [--start] [--kind <kind>] [--parent <id>] [--blocked-by <id>]... [--acceptance "<condition>"]
maestro work start <id>
maestro work note <id> "<text>" [--file <path>]
maestro work done <id> --check "<command>"
maestro work done <id> --evidence "<text>"
maestro work done <id> --claim "<claim>" --proof "<proof>" [--candidate <commit>]
maestro work show <id> [--notes <n>|all]
maestro work list [--all] [--parent <id>]
maestro work cancel <id> --reason "<why>"
maestro work block <id> --by <work-id>
maestro work unblock <id> --by <work-id>
maestro work release <id> [--force]
maestro work reclaim <id> --reason "<why>"
```

- `add` creates an open work item (a card). `--start` also claims it for the
  calling session, as `work start` does. `--kind` is one of `feature`, `task`
  (the default), `bug`, `chore`, `implement`, `idea`, or `research`.
- `start` claims the item's lease for the calling session.
- `note` appends a note without changing state; `--file` reads the body from a
  file.
- `done` completes the item, taking an unheld lease. `--check` runs the
  command in the repository root and records its exit code, duration, commit
  and whether the tree was clean (`proof kind: check`); a failing check is
  recorded and the item still closes. `--evidence` records text
  (`proof kind: text`). `--claim` and `--proof` are repeatable and paired.
  With `policy-proof` on, one of the three forms is required.
- `show` prints one item with its gates, blockers, evidence, children, and the
  last five notes.
- `list` prints open and active items with holder (`held by <session>
  (live|dead)`), blockers and gates, then one line counting done and
  cancelled items. `--all` lists every item; `--parent <id>` lists one item's
  children in every state. JSON: `{ works: [...], counts: { open, active,
  done, cancelled } }`, each active item with `holder: { id, harness, live,
  lastSeen }`.
- `cancel` closes open or held work and its open or active descendants with a
  recorded reason.
- `block` and `unblock` add or remove a blocker after creation under the same
  checks as `work add --blocked-by`.
- `release` gives up the calling session's lease; `--force` drops another
  session's lease even while it is alive, and the event records who forced
  it. `reclaim` takes an existing lease with a recorded reason.

### `decision`

```sh
maestro decision add "<text>" [--rationale "<why>"] [--work <id>] [--supersedes <id>] [--parent <id>] [--dissent "<view>"]
maestro decision draft "<text>" [--needs-owner] [--rationale "<why>"] [--work <id>] [--supersedes <id>] [--parent <id>] [--dissent "<view>"]
maestro decision draft <id> "<replacement text>"
maestro decision lock <id> [--dissent "<view>"]
maestro decision withdraw <id> [--reason "<why>"]
maestro decision show <id> [--wide]
maestro decision list [--all] [--work <id>]
```

- `add` records a decision and locks it in one command.
- `draft` creates or edits a draft that waits on the owner; `--needs-owner`
  makes `maestro attention` report it. `lock` locks it; `withdraw` drops a
  draft that will not be locked.
- `--supersedes` replaces a locked decision. Supersession takes effect when the
  replacement is locked.
- `list` prints the 20 most recently updated decisions, newest first, with the
  total. `--all` lists every decision in id order; `--work` lists the ones
  linked to one item.

### `bundle` and `handoff`

```sh
maestro bundle open <id> [--work <work-id>]...
maestro bundle check <id> [--final]
maestro bundle close <id>
maestro bundle show <id>
maestro bundle list [--all]
maestro handoff <bundle-id>
```

- `open` scaffolds `SPEC.md`, `NOTES.md`, and `VERIFY.md` under
  `.maestro/bundle/<id>` and links the named work items.
- `check` fails only when a SPEC unit has no VERIFY row; `--final` also fails
  when a row has no result.
- A bundle archives itself when `work done` closes the last open item linked
  to it; VERIFY rows with no result are reported, not blocking. `close`
  snapshots the three files into the store and archives the bundle by hand.
- `show` prints the three files, linked work and decisions.
- `list` prints active bundles, most recently updated first, then a count of
  archived ones; `--all` lists those too.
- `handoff` fills untouched sections of a bundle's `NOTES.md` from the store
  and Git.

### `lesson`

```sh
maestro lesson file "<what happened>" --target "<doctrine>" --expected "<what should have happened>" --why "<why>" --evidence <id> [--project <name>]
maestro lesson list [--all] [--project <name>]
maestro lesson show <id>
maestro lesson process <id> --commit <commit>
maestro lesson process <id> --answer "<why no edit>"
```

A lesson records a correction to a recipe, rule, template or skill. `file`
requires `--target`, `--expected`, `--why`, and at least one `--evidence` work
or decision id. `process` marks a lesson answered by the commit that carries
the edit, or by the reason no edit was made. Nothing deletes a lesson.

### `search`

```sh
maestro search "<query>" [--limit <n>] [--local]
```

Searches work, decisions, notes, terms, bundles, memory facts, recorded
prompts, event history and imported legacy records in the project store, then
the Hub room at `~/maestro`; Hub hits carry `store: hub` (`[hub]` in text).
`--limit` bounds the combined list, project hits first. A Hub room that exists
but cannot be read fails the search with `HUB_UNAVAILABLE`; `--local` skips
the Hub and searches this store only.

### `term`

```sh
maestro term list
maestro term show <name>
```

Reads the glossary kept in the store. `maestro search` finds terms next to the
work and decisions that use them.

### `memory`

Global memory lives in the Hub store at `~/maestro`. Every memory verb works
from any cwd: `list` and `show` read the Hub store directly, and `ingest`,
`retract` and `render` run through the Hub's own CLI when the current store is
not the Hub (`--from` and `--out` paths resolve against your cwd). A missing Hub
store fails with `HUB_UNAVAILABLE`. The SessionStart brief counts buffer facts
the next ingest would promote.

- `ingest [--dry-run] [--from <dir>]` promotes buffer facts (Claude
  auto-memory, Codex memories) through supersession, dedup and evidence gates.
  A fact whose slug is shaped like a generated fact id (`m1`, `m12`) is refused,
  so a slug never shadows another fact's id.
- `list [--all]` and `show <id-or-slug>` read facts; `--all` includes
  superseded and retracted ones.
- `retract <id-or-slug> --reason <why>` retires a fact so the buffers can never
  promote it again.
- `render [--check] [--force] [--out <path>]` writes `~/maestro/MEMORY.md`
  from the store and refuses to overwrite a hand edit.

### `topic`

```sh
maestro topic path <slug>
maestro topic list
```

`path` creates `.maestro/topic/<slug>` and prints its absolute path, the place
for files an agent makes while discussing or researching a topic (demos,
reports, notes, captures). The folder is outside Git. `list` lists the topics
and their files.

## Observation

### `attention`

`maestro attention` scans the store when called and prints three kinds of
finding: `HUMAN_DECISION_REQUIRED` (a draft marked `--needs-owner` on
unfinished work), `LESSONS_PENDING`, and `REPEATED_FAILURE`. It changes no
work and runs no watcher.

### `brief`

`maestro brief` summarizes registered repositories without changing their
stores. `maestro brief --session` prints this session's SessionStart brief, the
text the hooks and `maestro mcp serve` deliver.

### `legacy`

`maestro legacy show <id> [--file <path>]` reads a card imported from the
Rust line, with its files.

## Methods and plugins

### `recipe`

`recipe list` lists shipped recipes; `recipe show <name>` prints one.

### `plugin`

`plugin list` lists the built-in plugins and their state. `plugin enable
<name>` and `plugin disable <name>` turn one on or off for this repository and
let it set up or undo its effects.

### `mcp`

`maestro mcp serve` starts a foreground stdio MCP server that delivers the
session brief as its initialize instructions. It offers no tools.

## Runtime and harness

### `install`, `update`, and `uninstall`

- `maestro install` installs the runtime, wires the current repository, and
  creates or refreshes the Hub room.
- `maestro update` fast-forwards the recorded source and resynchronizes the
  runtime.
- `maestro uninstall` removes managed repository wiring without deleting its
  data or the Hub room.

### `room`

`maestro room forget <path>` removes one repository from the Hub registry
without uninstalling it. `room mark` is run by the installer only.

### `doctor`, `version`, and `hook`

- `maestro doctor` checks runtime and repository wiring read-only.
- `maestro version` prints the package and source identity.
- `maestro hook record --event <name> [--harness <name>] [--source <why>]`
  records a harness event and prints the brief.
