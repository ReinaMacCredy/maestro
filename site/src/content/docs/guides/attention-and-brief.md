---
title: Attention and brief
description: Where attention signals print in one repository, and how to list the decisions that wait on the owner across every registered repository.
---

Attention signals are printed where they apply: the session brief and
`maestro work done`. `brief` reads every registered repository. Each computes
its answer when it runs; none runs in the background or prompts an agent, and
`brief` changes no work.

## Attention signals

```sh
maestro brief --session
maestro work done <id> --check "<command>"
```

Each signal prints in one place:

| Signal | Where it prints |
| --- | --- |
| A decision waits on the owner | The session brief prints `<id> waits on the owner: <text>` for up to three, then names `maestro decision list --state waiting` for the rest. |
| Open work carries a checkpoint with a next step | The session brief prints `<id> next: <next step>` for up to three such work items, the most recently checkpointed first. A checkpoint without a next step is not printed. |
| Work keeps failing | A failing `maestro work done <id> --check` prints `<id> stays open: check exited N`; from the third failed note on one item it adds `stop and report to the owner before another attempt`. `maestro work note <id> --failed "<text>"` records a failed attempt by hand. |

A failing check names the next command, `maestro work done <id> --proof
"<text>"` when no command can show the result. A correction to maestro itself
is a finding in the session report; the owner decides whether it becomes work
in the maestro repository.

## Brief

```sh
maestro brief
maestro brief --session
```

`maestro brief` reads the registry in `~/maestro/registry`, opens each
repository's store without changing it, and lists the decisions that wait on
the owner. A missing repository is named and skipped. When no decision waits,
the brief says so in one line. `maestro install` registers the
repository it runs in, and `maestro hub forget <path>` removes one.

`maestro brief --session` prints the SessionStart brief, the text
the hooks and `maestro mcp serve` deliver.
