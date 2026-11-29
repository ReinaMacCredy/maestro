---
title: Quick start
description: Install Maestro and complete one real work item with a check Maestro runs.
---

## 1. Install Maestro

In the repository you want Maestro to wire and register, run:

```sh
curl -fsSL https://maestro.maccredyreina.me/install.sh | sh
```

## 2. See what is open

```sh
maestro work list
```

Work list prints open work items with the gate that holds each parent, then
one line that counts done and cancelled items. In a new
repository it is empty.

## 3. Add a task

```sh
maestro work add "Document the install path" --acceptance "README links to the installer"
```

The command prints the new work ID and creates the item open. In a
fresh repository the ID is `w1`; use the ID printed in your repository in the
next commands. An open item is worked on directly; there is no start step.

Make the change.

## 4. Close it with a check

```sh
maestro work done w1 --check "rg -n 'install.sh' README.md"
```

Maestro runs the command in the repository root and records its exit code,
duration, commit, and whether the tree was clean. A failing check leaves the
item open and records a failed note, so read the result line it prints. Read
the record back with:

```sh
maestro work show w1
```

`--proof "<text>"` closes the item with plain text instead, when no command
can show it. The `policy-proof` gate, on by default, refuses `work done` with
neither `--check` nor `--proof`.

## 5. Record a decision

```sh
maestro decision add "Link the installer from the README" --rationale "first thing a new reader looks for" --work w1
```

`decision add` records the choice and locks it in one command.
