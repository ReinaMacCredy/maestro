---
title: Troubleshooting
description: Read JSON failures and resolve update and lease problems.
---

## Start with doctor

```sh
maestro doctor
```

Doctor is read-only. It checks the installed shim and stamp, recorded source,
repository wiring, permissions, and store access. A mechanical failure names
the next repair command.

## JSON error envelope

Failed commands write one compact JSON object to stderr and exit nonzero:

```json
{
  "ok": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "actionable description",
    "detail": "error-specific fields may follow"
  }
}
```

Use `error.code` for automation and read `error.message` before retrying. Blank
required arguments are rejected instead of becoming identities or targets.

## `UPDATE_SOURCE_DIRTY`

The recorded source checkout has tracked local changes. Commit or stash those
changes, then run `maestro update`. Untracked installer wiring is ignored by
the dirty check; tracked changes are not.

## `UPDATE_SOURCE_UNPUBLISHED`

The recorded source checkout has a remote but sits on a branch no remote has
published, so an update would install code nobody else can see. Development branches
inside the same checkout the runtime is installed from, so this is the ordinary
way an unreviewed branch becomes the runtime. Check out the branch the runtime
follows, then run `maestro update`; to install the current branch on purpose,
run `maestro install` from that checkout. A checkout with no remote at all is
not affected: a branch there has nothing to be unpublished against.

The drift line names two different quantities, so the branch and the size of
the gap are both visible before the update rather than after it:

```
[update] runtime 24002076 is 1 commit behind source 8cc27daa on main; separately, the source holds 2 commits no remote has; run maestro update
```

The first number is the drift: how far the installed runtime is behind the
source head. If the installed commit is not an ancestor of that head the line
says so instead (`has diverged from ... 1 commit behind and 2 ahead`), and if
the range cannot be measured at all it falls back to `differs from` with no
number rather than an invented one.

The second number is a different quantity, which is why it sits in its own
clause: every commit reachable from `HEAD` that no remote-tracking ref holds.
A tracking branch that is only ahead of its upstream still updates, so on that
path the count is the only signal that the runtime would be built from
unpublished commits.

## `LEASE_REQUIRED`

The verb acts on a lease that does not exist. `maestro work release` raises it
when no session holds the item, and `maestro work reclaim` raises it in the
same case, naming the exact `maestro work start <id>` command; reclaiming a
lease another session holds is that verb's normal path.

Completion does not raise this. `maestro work done` takes an unheld lease
itself and says so when a previous holder lost one, naming that holder and the
PID or TTL liveness reason. `work start`, `work done`, and `work release`
refuse a lease another live session holds with `LEASE_HELD`.

## `LEASE_HELD`

Another live session holds the item: `work start`, `work done`, and `work
release` refuse it and name the holder. Read the holder first:

```sh
maestro work list
maestro work show <work-id>
```

`work list` prints each active item as `held by <session> (live|dead)`. A dead
holder's lease is taken over with `maestro work reclaim <id> --reason
"<why>"`; a live one keeps the lease until it finishes. `maestro work release
<id> --force` drops a live session's lease and records who forced it.
