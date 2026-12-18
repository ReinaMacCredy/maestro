---
title: Harness integration
description: How install --hooks wires Claude Code and Codex, and how the session brief reaches an agent.
---

## Claude Code and Codex hooks

Hooks are opt-in. `maestro install --hooks` writes hooks for Claude Code and
Codex into the repository and merges only Maestro's own entries into each
harness's settings; a plain `maestro install` writes none, and
`maestro uninstall` removes them.
`SessionStart` and `UserPromptSubmit` record the event. `SessionStart` prints
the current brief; `UserPromptSubmit` prints only an `[update]` line when the
runtime differs from its source, and the Hub line in the Hub's own store. No
hook sends mail or prompts another agent.

The brief is short. It reaches one harness process once, whichever transport
speaks first. It names how to add, resume and close tracked work
(`maestro work add "<title>"`, `maestro work show <id>`, `maestro work done
<id> --check "<command>"` or `--proof "<text>"`), the next step of the open
work items checkpointed most recently, the decisions that wait on the owner,
and where the rules are. Print it yourself with:

```sh
maestro brief --session
```

If a harness hook did not fire, record the start event explicitly and read the
brief from stdout:

```sh
maestro hook record --event SessionStart
```

## Instruction files

Install adds nothing to the repository's `AGENTS.md` or `CLAUDE.md`. The shared
method lives at `~/maestro/WORKFLOW.md`, and the brief points agents there.

## MCP transport

```sh
maestro mcp serve
```

`mcp serve` is a foreground stdio MCP server that delivers the session brief
as its initialize instructions. It offers no tools and is not a daemon.
