---
title: Work, decisions, and evidence
description: The records Maestro keeps for each task, each settled choice, and the proof behind them.
---

Maestro keeps three kinds of durable record in the repository store: work
items, decisions, and the proof a work item was closed with. Conversation
stays in the chat; only what must survive goes in the store.

## Work items

A work item is one bounded task with an id such as `w1`. It is `open` when
created and worked on directly, and `done` or `cancelled` at the end.

```sh
maestro work add "<title>"
maestro work note <id> "<what changed or what you learned>"
maestro work done <id> --check "<command>"
```

- `work add` creates an open work item; there is no start step.
  `--authority "<text>"` at add, or `work note <id> --authority "<text>"`
  later, records what the owner allows on it; `work show` prints
  `none recorded: ask before editing` when nothing is recorded.
- `--check "<command>"` at add states the check that proves the item: Maestro
  runs it once and stores its exit code, and `work done <id>` with neither
  flag runs it again.
- `--parent <id>` places a work item under another one. Blockers are retired:
  order work with `--parent` or with the next line of a checkpoint.
- `work note <id> --state "<text>" --next "<text>" [--avoid "<text>"]` records
  a checkpoint, the source a later reader resumes from with `work show <id>`.
  `work note <id> --failed "<text>"` records an attempt that did not work.
- `work cancel <id> --reason "<why>"` closes a work item and its open children
  without finishing them.
- `work list` prints open work items with the gate that holds each parent,
  then counts the done and cancelled ones. `work show <id>` prints one
  work item with its acceptance, authority, proof, checkpoint, children, failed
  checks, and last notes.

With `policy-breakdown` on, every open child holds its parent; the parent
closes when every child is done or cancelled and no closed child carries FAIL.

## Proof

`work done` records what the work item was closed with. The `policy-proof`
gate, on by default, requires one of two forms; `work done <id>` with neither
runs the check stated at add:

| Form | What is recorded |
| --- | --- |
| `--check "<command>"` | Maestro runs the command in the repository root and records its exit code, duration, commit, and whether the tree was clean. |
| `--proof "<text>"` | The text as given, when no command can show it. |

A failing check leaves the work item open and records a failed note; from the
third failed note on one item, `work done` says to stop and report to the
owner before another attempt. `--proof` given after a failed check is stamped
`text after a failed check`. Read the result line `work done` prints, or the
`proof:` line in `work show`, before you call the work finished.

`work list` and `work show` print, in brackets, how each closed item was
closed:

| Printed | Facts |
| --- | --- |
| `done, check: red then green` | stated at add with a non-zero exit, the same command exits 0 at close |
| `done, check: green before` | stated at add with exit 0, the same command exits 0 at close |
| `done, check` | no stated check, the close command exits 0 |
| `done, check: not the stated one` | stated at add, closed by a different command that exits 0 |
| `done, check failed: exit N` | the recorded close command has a non-zero exit |
| `done, text` | closed with `--proof`, no check stated |
| `done, text: the stated check was not run` | stated at add, closed with `--proof` |
| `done, text after a failed check` | closed with `--proof` after a failed check |
| `done, no proof` | closed with neither a check nor a text |

`work verdict <id> pass|fail|partial "<evidence>"` records a reviewer's verdict
on a closed item; the newest replaces the last, the item stays done, and the
label gains `; reviewed PASS`, `; reviewed FAIL` or `; reviewed PARTIAL`. A
closed child carries FAIL when its verdict is fail, or when its recorded check
failed and it has no pass verdict. `work review <base>..<head>` lists the closed
items of a range that need a verdict, without the closer's proof, for a
reviewer that did not do the work.

## Evidence layers

Name the narrowest layer a claim was proven at:

| Layer | What it proves |
| --- | --- |
| `source` | source inspection, test, lint or type check |
| `artifact` | the built or packaged output was read back |
| `installed` | the installed bytes or stamp match the artifact |
| `live` | the running process matches the installed layer |
| `journey` | the real user path reaches the intended result |

Do not claim a higher layer from a lower one. A passing source test does not by
itself prove the installed runtime or the user journey.

## Decisions

A decision records a settled choice and the reason for it:

```sh
maestro decision add "<choice>" --rationale "<why>" --work <id>
```

`decision add` records and locks the choice in one command. A locked decision
does not change. To change course, record a new one with
`--supersedes <decision-id>`; the old record stays so a later reader can see
what changed and why.

A choice that must wait for the owner starts as a draft, which waits on the
owner:

```sh
maestro decision draft "<choice>" --work <id>
maestro decision lock <decision-id>
```

The session brief and `maestro brief` list a waiting decision until it is
locked or withdrawn with `decision withdraw <id> --reason "<why>"`.
`decision list` prints the 20 most recent decisions and the total; `--all`
lists every one, `--state waiting` lists the ones that wait on the owner, and
`--work <id>` lists the ones linked to one work item.

## Topics

Work that outlives the turn or needs proof is tracked with `maestro work add`;
a one-sentence change needs no record. A topic's `SPEC.md` and `VERIFY.md`
carry high-risk scope, coordinated writers, or work the user asks for; a
session change alone does not earn them. They sit in a folder under
`.maestro/topic/<slug>`: `SPEC.md` (what to build, in units) and `VERIFY.md`
(one row per unit with its check and result). A `NOTES.md` there is a free
file nobody renders; the resume source is the checkpoint on the work item.

```sh
maestro topic open <slug> --work <work-id>
maestro topic check <slug>
```

`topic check` fails when a SPEC unit has no VERIFY row; `--final` also fails
when a row has no result. When `work done` closes the last open work item
linked to an open topic, the topic closes itself and reports any VERIFY row
that has no result. `topic close <slug>` closes a topic by hand and snapshots
`SPEC.md`, `VERIFY.md`, `NOTES.md` and `DECISIONS.md` into the store; the folder stays. `topic list` prints every topic
with its file count, state, and linked work; `--open` lists only the open
ones.

## Corrections to maestro

A correction to maestro itself is a finding in the session report; the owner
decides whether it becomes work in the maestro repository.

## Store ownership

Each repository keeps its work, notes, decisions, and topics in
`<git-common-root>/.maestro/store.db`, shared by linked worktrees; an older
`.maestro/maestro.db` is never written and stays as the archive. The Hub at
`~/maestro` keeps the global memory. Never edit a store by hand; use
Maestro commands so the state and its activity line change in the same
transaction.
