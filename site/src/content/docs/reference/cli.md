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
maestro work add "<title>" [--parent <id>] [--acceptance "<condition>"] [--authority "<text>"] [--check "<command>"]
maestro work note <id> "<text>" [--file <path>]
maestro work note <id> --state "<text>" --next "<text>" [--avoid "<text>"]
maestro work note <id> --failed "<text>"
maestro work note <id> --authority "<text>"
maestro work done <id>
maestro work done <id> --check "<command>" [--check "<command>"]... [--proof "<text>"]
maestro work done <id> --proof "<text>"
maestro work show <id> [--notes <n>|all]
maestro work list [--all] [--parent <id>]
maestro work cancel <id> --reason "<why>"
maestro work verdict <id> pass|fail|partial "<evidence>"
maestro work review [<base>..<head>]
```

- `add` creates an open work item, worked on directly; work has no kind and
  no start step. `--authority` records what the owner allows on the item and is
  also written as an authority note. `--check` runs the command once in the
  repository root and stores it with its exit code as the item's stated check;
  a command that cannot run (exit 126 or 127) is not stored.
- `note` appends a note without changing state; `--file` reads the body from a
  file.
- `note` takes one form per call. `--state` with `--next`, and `--avoid` when
  something must not be repeated, records a checkpoint, the resume source
  `work show` prints; `--failed` records an attempt that did not work and why;
  `--authority` sets the item's authority.
- `done` completes an open item. `--check` runs the
  command in the repository root and records its exit code, duration, commit
  and whether the tree was clean; a failing check leaves the item open, records
  a failed note and prints `<id> stays open: check exited N`, and from the
  third failed note on one item adds `stop and report to the owner before
  another attempt`. `--check` can be given several times: the checks run in
  order, the first that fails stops the close and counts as one failed
  attempt, and when all pass each is recorded. `--proof` records text when
  no command can show it; after a failed check it is stamped `text after a
  failed check`. Beside `--check` it is recorded as the closer's statement,
  apart from the checks, and the label stays the checks' grade.
  With neither flag, `done` runs the check stated at add. With
  `policy-proof` on, a check, a text or a stated check is required.
- `show` prints one item with its acceptance, authority (`none recorded: ask
  before editing` when none is recorded), proof, checkpoint, children, failed
  checks, the last five notes, and how to close it. A close with checks prints
  them under `checks (run by maestro):` and the closer's text under
  `statement (the closer's own words):`; in JSON they are `checks` and
  `statement`.
- `list` prints open items with the gate that holds each parent, then one line
  counting done and cancelled items. `--all` lists every item;
  `--parent <id>` lists one item's children in every state. JSON:
  `{ works: [...], counts: { open, done, cancelled } }`.
- `cancel` closes open work and its open descendants with
  a recorded reason.
- `verdict` records a reviewer's verdict on a closed item, with its evidence;
  the newest replaces the last and the item stays done. A closed child that
  carries FAIL (a fail verdict, or a failed check with no pass verdict) holds
  its parent open while `policy-breakdown` is on.
- `review` lists the closed items of a range that need a verdict, with their
  grade and acceptance and never the closer's proof; items closed by a passing
  check, unless it is not the stated one, are counted, and with a range the
  ones that already carry a verdict are named. With a range, items closed at
  the merge-base go on a base-commit line, and items closed since the earlier
  of the base commit and the range's first commit, at a commit no branch holds
  now, go on a cannot-place line; an item closed before the range's first
  commit on a branch rebased since is not listed, and neither is an item of a
  branch squashed, reset and recommitted, or rebased with reset author dates
  onto a base that moved after the close. With no range it lists what
  HEAD reaches that has no verdict. It writes nothing.
- Blockers are retired; order work with `--parent` or with the next line of a
  checkpoint. Every open child holds its parent while `policy-breakdown` is on.

### `decision`

```sh
maestro decision add "<text>" [--rationale "<why>"] [--work <id>] [--supersedes <id>] [--parent <id>] [--dissent "<view>"]
maestro decision draft "<text>" [--rationale "<why>"] [--work <id>] [--supersedes <id>] [--parent <id>] [--dissent "<view>"]
maestro decision draft <id> "<replacement text>"
maestro decision lock <id> [--dissent "<view>"]
maestro decision withdraw <id> [--reason "<why>"]
maestro decision show <id> [--wide]
maestro decision list [--all] [--state <state>] [--work <id>]
```

- `add` records a decision and locks it in one command.
- `draft` creates or edits a decision that waits on the owner; the session
  brief and `maestro brief` list it. `lock` locks it; `withdraw` drops a
  waiting decision that will not be locked.
- `--supersedes` replaces a locked decision. Supersession takes effect when the
  replacement is locked.
- `list` prints the 20 most recently updated decisions, newest first, with the
  total. `--all` lists every decision in id order; `--state` lists every
  decision in one state (`waiting`, `locked`, `superseded` or `withdrawn`);
  `--work` lists the ones linked to one item.

### `topic`

```sh
maestro topic path <slug>
maestro topic open <slug> [--work <work-id>]...
maestro topic check <slug> [--final]
maestro topic close <slug>
maestro topic show <slug>
maestro topic list [--open]
```

`path` creates `.maestro/topic/<slug>` and prints its absolute path, the place
for files an agent makes while discussing or researching a topic (demos,
reports, notes, captures). The folder is outside Git. `list` prints one line
per topic with its file count.

- `open` scaffolds `SPEC.md` and `VERIFY.md` under
  `.maestro/topic/<slug>`, never over a file, records the topic as open and
  links the named work items. It is for high-risk scope, coordinated writers
  or the user's ask.
- `check` fails only when a SPEC unit has no VERIFY row; `--final` also fails
  when a row has no result.
- A topic closes itself when `work done` closes the last open item linked
  to it; VERIFY rows with no result are reported, not blocking. `close`
  snapshots `SPEC.md`, `VERIFY.md`, `NOTES.md` and `DECISIONS.md` into the
  store and closes the topic by hand; the folder stays.
- `show` prints `SPEC.md`, `VERIFY.md` and `DECISIONS.md`, the topic's other
  files, linked work and decisions.
- `list` prints every topic in slug order with its file count, and the state
  and work of each recorded topic; `--open` lists only the open ones.
- `NOTES.md` in a topic folder is a free file nobody renders. The resume
  source is the checkpoint on the work item, written with
  `maestro work note <id> --state "<text>" --next "<text>"` and read with
  `maestro work show <id>`.

### Corrections to maestro

A correction to maestro itself, to a recipe, rule, template or skill, is a
finding in the session report; the owner decides whether it becomes work in
the maestro repository.

### `search`

```sh
maestro search "<query>" [--limit <n>] [--local]
```

Searches work (title, acceptance and proof), work notes, decisions and active
memory facts in the project store, then
the Hub at `~/maestro`; Hub hits carry `store: hub` (`[hub]` in text).
`--limit` bounds the combined list, project hits first. A Hub that exists
but cannot be read fails the search with `HUB_UNAVAILABLE`; `--local` skips
the Hub and searches this store only.

### Glossary

The glossary is retired; define a word where it is used. `maestro search`
finds a word in the work, notes and decisions that use it.

### `memory`

Global memory lives in the Hub store at `~/maestro`. Every memory verb works
from any cwd: `list` and `show` read the Hub store directly, and `ingest`,
`retract` and `render` run through the Hub's own CLI when the current store is
not the Hub (`--from` and `--out` paths resolve against your cwd). A missing Hub
store fails with `HUB_UNAVAILABLE`. `maestro doctor` counts buffer facts the
next ingest would promote.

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

## Observation

### Attention signals

Attention signals are printed where they apply: the session brief prints
`<id> waits on the owner: <text>` for a waiting decision, and a failing
`maestro work done <id> --check` prints `<id> stays open: check exited N`,
adding `stop and report to the owner before another attempt` from the third
failed note on one item. Nothing runs a watcher.

### `brief`

`maestro brief` lists the decisions that wait on the owner in every
registered repository without changing their stores.
`maestro brief --session` prints the SessionStart brief, the
text the hooks and `maestro mcp serve` deliver.

### Older store file

Imported legacy records stay in the older store file `.maestro/maestro.db`.
This build keeps its store in `.maestro/store.db` and never writes the older
file.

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

- `maestro install` installs the runtime, sets up the current repository's
  store, and creates or refreshes the Hub. `--hooks` also wires the
  `SessionStart` and `UserPromptSubmit` hooks into that repository, and
  `--skills` also links the skills into `~/.claude/skills` and
  `~/.codex/skills`. Without a flag nothing loads into a session.
- `maestro update` fast-forwards the recorded source and resynchronizes the
  runtime.
- `maestro uninstall` removes the hook wiring from the current repository.
  The store, `.maestro/config`, the `.maestro/.gitignore` block, the Hub and
  the repository's registry line stay.

### `hub`

`maestro hub forget <path>` removes one repository from the Hub registry
without uninstalling it. `hub mark` is run by the installer only.

### `doctor`, `version`, and `hook`

- `maestro doctor` checks runtime and repository wiring read-only. A
  repository without hooks is healthy and reads `hooks: off`.
- `maestro version` prints the package and source identity.
- `maestro hook record --event <name>` records a harness event and prints the
  brief. It ignores `--harness` and `--source`, which hook files written by
  older installs still pass.
