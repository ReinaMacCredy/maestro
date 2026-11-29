---
title: Three layers
description: How Maestro separates mechanism, removable policy, and prompt-first method.
---

Maestro separates durable mechanism from workflow policy and working method.
That boundary keeps the kernel small while allowing repositories to choose
their gates and agents to load deeper guidance only when needed.

## Kernel

The mechanism kernel owns the SQLite store, event log, command routing,
and plugin loading. It contains mechanism only: work and decision records,
events, and plugin lifecycle. It does not encode a particular
workflow policy.

## Policies and verb plugins

Plugins add verbs and optional gates. Every plugin is built in; repository
entries in `.maestro/config` turn one on or off without changing the kernel.
The default configuration enables the proof and breakdown gates and leaves
the work budget and the delivery grant off.

## Recipes and skills

Recipes and skills are prompt-first Markdown methods. Recipes are read on
demand:

```sh
maestro recipe list
maestro recipe show bug-fix
```

Most recipes give the steps for one kind of task, and
`~/maestro/WORKFLOW.md` names the recipe that fits each kind of task. The
seven installed skills cover how much to record for a piece of work, design,
the delegation contract, verification, councils, and the read-only coach and
questionnaire engagements. They add working depth without moving policy
vocabulary into the kernel.
