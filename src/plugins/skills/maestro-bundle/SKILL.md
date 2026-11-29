---
name: maestro-bundle
description: Choose how much maestro records for a piece of work and drive the topic lifecycle (SPEC.md and VERIFY.md) - open, resume, close, recall.
review-date: 2027-02-28
---
<!-- maestro-skill-version: dev -->

# maestro-bundle

Use [WORKFLOW.md](~/maestro/WORKFLOW.md) for method rules and routing.
This skill owns record creation, resume, and handoff procedures.

## Record depth

Apply [Record depth](~/maestro/WORKFLOW.md#record-depth) after bounded reconnaissance.
For tracked work use `maestro work add|note|done`. When SPEC.md and
VERIFY.md are called for, open the topic in the store whose checkout will change, even when design
runs in the Hub. List Hub decisions as `hub:<id>`; `maestro topic show`
renders them. Note the topic on the Hub map and the map on its work item.

```
maestro topic open <slug> --work <workId>   # scaffold SPEC.md and VERIFY.md, link work
```

`maestro work done` on the last open work item linked to the topic snapshots
SPEC.md, VERIFY.md, NOTES.md and DECISIONS.md and closes the topic itself;
an unfilled VERIFY table does not stop it and is reported. `maestro topic close` stays the manual path.

## The topic contract

Follow [Topic contract](~/maestro/WORKFLOW.md#topic-contract).
NOTES.md is a free file nobody renders; the resume source is the checkpoint
on the work item (`maestro work note <id> --state "<text>" --next "<text>"
--avoid "<text>"`), read with `maestro work show <id>`. The item's authority
(`--authority` at `maestro work add`, or `maestro work note <id> --authority "<text>"`)
names what it transfers and what stays retained, and a later authority
restates both, because only the newest is the item's authority. The owner's
picks inside the feature go in DECISIONS.md.
Use `maestro topic show <slug>` to read the contract and linked decisions.
Never create root `SPEC-*`, `NOTES-*`, or `VERIFY-*` files.

## Verbs

```
maestro topic open <slug> [--work <id>]  # scaffold + open row
maestro topic close <slug>               # snapshot SPEC.md, VERIFY.md, NOTES.md, DECISIONS.md into the store, close
maestro topic list [--open]              # topics with file counts; --open lists only open topics
maestro topic show <slug>                # SPEC.md, VERIFY.md, DECISIONS.md + linked work + decisions
maestro search "<term>"                  # recall: hits labeled (work, note, decision, memory)
```

## Authorization boundaries

Follow [Authorization boundaries](~/maestro/WORKFLOW.md#authorization-boundaries).
Put the original user instruction or retrievable reference on the work item
so the successor can verify the grant, rather than relying on an agent's summary.

## Routing

Use [Routing](~/maestro/WORKFLOW.md#routing); a skill transition is internal,
not another user approval gate.

## Resume protocol

Follow [Resume](~/maestro/WORKFLOW.md#resume). Without a topic, read the work and
checkpoint with `maestro work show <id>`. With a topic, locate and read it
(`maestro topic show <slug>`), then reconcile it with the checkout before continuing.

## Concurrency and git

Follow [Concurrency and git](~/maestro/WORKFLOW.md#concurrency-and-git).
Record the work owner and task-owned paths in the checkpoint, not just the branch.

## Compact or hand off

Hand off instead of compacting when:

- the owner changes
- a dependency becomes its own branch
- the role changes
- the context is full of false starts

Compact only when ownership, scope, and role stay stable and the history still
helps the same writer continue. Compaction gives no warning turn in either
harness, so the checkpoint must already exist: keep a checkpoint
(`maestro work note <id> --state "<text>" --next "<text>" --avoid "<text>"`,
latest wins) on each open item, rewritten at every
meaningful change of state or next action; the SessionStart brief prints its `next:` line back after
the compaction. Nothing summarized is trusted over it.

Use break-before-make when the writer on a moving scope changes: refresh the
checkpoint before the new session starts. The
checkpoint must preserve the base and where the work stands (`--state`), the
next action (`--next`) and what not to repeat (`--avoid`); authority
transferred and retained is the item's authority, and failed approaches are
`--failed` notes.

## Hand-off

Write the checkpoint on the work item first: `maestro work show <id>` reads it back to the next session.
Then decide which of three cases this is; the destination differs:

1. **Continuation with a topic.** A future session, in any tool, continues
   this topic in this workspace. The handoff IS the checkpoint on its linked
   work item, with the authority and failed notes beside it. The topic stays open;
   the next session's resume protocol must find it.
2. **Transfer.** The work leaves this workspace, to a person, another repo,
   or an agent that will not resume the topic. Write the standalone document
   below, then close the topic per `maestro-verify`'s close order, citing
   the handoff target.
3. **No topic.** For tracked work, save the continuation packet as a
   checkpoint (`--state`, `--next`, `--avoid`), with original authorization
   and retained gates as the item's authority (`--authority`).
   If an untracked one-sentence change needs continuation, track it with `maestro work add`.
   For a transfer outside this workspace, provide a standalone document in
   the folder `maestro topic path <slug>` prints, report its path, and transfer it to the recipient;
   a local path alone is not accessible from another machine.

The standalone document (cases 2 and 3) names the suggested skills for the
next agent, references specs, decisions, commits, and diffs by path or id
instead of duplicating them, and redacts secrets and personal data.

Design lane -> use the `maestro-design` skill. Implementation -> the matched recipe (`maestro recipe show <name>`).
Verification and close -> `maestro-verify`.
