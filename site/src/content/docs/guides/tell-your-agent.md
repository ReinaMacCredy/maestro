---
title: Tell your agent
description: Give a coding agent project context and use tracking when work spans sessions.
---

The installers add a short guide to `~/.codex/AGENTS.md` and
`~/.claude/CLAUDE.md` when the corresponding configuration directory exists.
They leave repository files alone. Start a new session to pick up the guide.
No hook runs and no project records are loaded automatically.

Set `MAESTRO_AGENT_GUIDE=0` to skip this step. For manual setup, add the
following block to the instructions your agent reads.

```markdown
<!-- maestro:guide -->
Code shows what was built, not what was decided, tried or rejected, and a code search misses it. `maestro why <file or topic>` finds it, looks and behavior included. `maestro verify <topic>` shows what the evidence covers. Check sources and scope. Preview missing decisions with `maestro record`. Save only authorized, shareable material. See `maestro help`.
<!-- /maestro:guide -->
```

### Update or remove the guide

On builds with `maestro guide` in help, run these commands first to preview
the affected paths. Repeat with `--apply` to make the changes.

| Command | Action |
| --- | --- |
| `maestro guide` | Add or update the guide, including for an agent installed later. |
| `maestro guide --remove` | Remove the guide and keep Maestro installed. |
| `maestro uninstall` | Remove the guide and the recognized installation. Keep project records and stores. |

Use the same `CODEX_HOME` and `CLAUDE_CONFIG_DIR` as at install time.
Edited blocks, incomplete markers and linked files are left for manual review.
When `CLAUDE.md` loads the guide from another file through `@path`, Maestro adds
no second copy. It prints that file's path so you can update or remove the guide there.
Deleting the executable or running `bun remove -g maestro` directly bypasses
guide cleanup. Keep `MAESTRO_AGENT_GUIDE=0` set to skip future automatic additions.

For example, before moving retry handling into a mobile client, look up the
service rule with `maestro why src/payment.ts`. Review the original decision
and check which platforms and revisions the evidence covers. A passing web
test leaves the mobile question open.

When a decision needs recording, preview it with `maestro record`. Keep
private material out of files intended for Git. Use a local topic for
unfinished work and an explicit `--topic` when reading its checks.

[Project commands and evidence formats](/reference/cli/#knowledge-and-verification)
· [Original 1.0 measurement](/why-1-0/#original-instructions)
