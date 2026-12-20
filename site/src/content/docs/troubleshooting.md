---
title: Troubleshooting
description: The refusals maestro and its installers print, and what to do about each.
---

When maestro refuses, it writes one line to stderr in the form
`maestro: <what went wrong>; <what to run or do>` and exits non-zero: 2 for a
command typed wrong, 1 for the others. The second half is the fix. The
outputs below are real; paths are shortened to `...`.

## Commands

### Too many arguments

Quote each title, note or command as one argument. For example, use
`maestro check 1 "cargo test" --topic parser`. Without quotes maestro
exits 2 before it runs the check.

### A command needs --topic

```text
$ maestro new report "Notes"
maestro: new needs --topic; maestro new report "Notes" --topic <slug>
```

Add `--topic <slug>`, or run the command inside the topic's folder, where
`--topic` may be left out.

### The topic has no tracker

```text
$ maestro item state 1 done --topic nope
maestro: topic nope has no tracker; maestro new tracker "<title>" --topic nope
```

Items, rules and checks belong to a tracker. Check the slug with
`maestro show`, or create the tracker.

### An item will not close

```text
$ maestro item state 1 done --topic parser
maestro: item 1 has no passing check at HEAD 87fbd901e; maestro check 1 "<command>" --topic parser, or maestro item state 1 done --statement "<what shows it is done>" --topic parser
```

Run a check that passes at the current commit, then set the state again. A
check recorded at an earlier commit does not count once HEAD has moved. When
no command shows the work is done, close it with `--statement`.

### A pipeline failed

Bash `pipefail` reports a failing stage even if the final stage succeeded.
A reader like `head` or `grep -q` can close the pipe early. Run the check
without that reader and inspect the tail with `maestro show <topic> <n>`.

### done asks what to keep

```text
$ maestro done a261218-kb7v
maestro: say what to keep from a261218-kb7v; maestro done a261218-kb7v --keep <file>... or maestro done a261218-kb7v --nothing
```

Name the files to keep with `--keep`, or end it with `--nothing`.

If the owner is the reader, ask first and include `--said "<their words>"`.
An empty reply leaves the artifact in place.

### A topic will not close

Run `maestro show <topic>` to find unfinished items and live artifacts.
Set each unfinished item to `done` with a passing check or `--statement`,
or to `dropped` for abandoned work. End or promote every ephemeral
artifact, even one marked `ready`. Then retry `done <topic> --close`
with `--keep` or `--nothing`.

### maestro update

```text
$ maestro update
maestro: maestro does not update itself; run the install line again: curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
```

Updates come from running the install line again.

### The tracker is locked

A command that changes a tracker waits up to 30 seconds for another one to
finish, then refuses with `the tracker is locked by <path>`. If no maestro is
running, remove that folder and retry, as the message says.

### The Recycle Bin refuses a file (Windows)

When moving an ended artifact to the Recycle Bin fails, maestro says
`could not move <path> to the Recycle Bin` and suggests setting
`MAESTRO_TRASH` to a folder that takes it instead, or moving the file by hand.

## Packs and keys

### pack --branch refuses a readable pack

```text
$ maestro pack parser --branch
maestro: pack --branch would commit the pack readable; add --to <name> to encrypt it for that machine (maestro key lists them), or --plain to commit it as plain text
```

Add `--to <name>` to encrypt it for that machine, or `--plain` if a readable
pack in the branch's history is acceptable.

### No recipient by that name

```text
$ maestro pack parser --to cloud
maestro: no recipient named cloud; maestro key add cloud <public key>, or maestro key new cloud for a machine that cannot keep a key; maestro key lists the known ones
```

`maestro key` lists the known recipients. Add the other machine's public key
with `maestro key add`, or make a line for an environment that keeps no files
with `maestro key new`. See [Work on another machine](/guides/another-machine/).

### A key is mistyped or cut short

```text
$ maestro key add laptop maestro-pub-abc
maestro: that key is mistyped or cut short: its checksum does not match; give the public key that maestro key prints on the other machine: maestro key add laptop maestro-pub-...
```

Every key carries a checksum. Copy the whole line that `maestro key` prints on
the other machine.

### open takes only a sealed pack

```text
$ maestro open x.md
maestro: x.md is not a sealed pack; maestro open takes the .md.enc file that maestro pack --to wrote
```

`open` reads the `.md.enc` file, and `seal` the `.open.md` file that `open`
wrote. If the `.open.md` is already there, `open` refuses because it may hold
your edits: seal it, or move it away and open again.

### This machine has no key

In an environment where `MAESTRO_KEY` is not set and `~/maestro/key` does not
exist, `open` refuses:

```text
$ maestro open fake.md.enc
maestro: this machine has no maestro key: MAESTRO_KEY is not set and .../maestro/key does not exist; the owner runs `maestro key new <name>` on their machine, stores the line it prints as the secret MAESTRO_KEY of this environment, and packs again with --to <name>
```

The fix is on the owner's machine: run `maestro key new <name>`, store the
line it prints as the secret `MAESTRO_KEY` of the environment, and pack again
with `--to <name>`.

### MAESTRO_KEY does not name an owner

A line copied from `~/maestro/key` holds a key but not its owner's, so `open`
and `seal` refuse with `MAESTRO_KEY holds this environment's key but not its
owner's`. Use the whole line that `maestro key new` printed.

## Migrate

Two refusals stop `maestro migrate` on a store:

- `<dir> has only maestro.db, so its store predates store.db`: run the old
  CLI's own `maestro migrate` there first (the old CLI stays installed as
  `maestro-legacy`), then this again.
- `<old> has ... but not the rest`: an export stopped part way. Migrate never
  overwrites, so move that folder away and run it again.

## Installer

`install.sh` stops with a line that starts `maestro install:`:

| Message | What to do |
|---|---|
| `git is required.` | Install git. |
| `bun is required: curl -fsSL https://bun.sh/install \| bash` | Install Bun with that line. |
| `bun <version> is too old; maestro needs bun >= 1.4.0` | Update Bun, then run the install line again. |
| `<dir> exists and is not a git checkout; set MAESTRO_SOURCE_DIR.` | Point `MAESTRO_SOURCE_DIR` at another folder. |
| `the checkout at <dir> has changes of its own and cannot move to <ref>` | Resolve the changes in that checkout, or set `MAESTRO_SOURCE_DIR`. |
| `<repo> has no branch or tag named <ref>.` | Fix `MAESTRO_REF`. |

`install.ps1` names the problem and the fix in one line, as in
`maestro install: bun is not on PATH; install Bun 1.4 or newer from https://bun.sh, then run this again`.
