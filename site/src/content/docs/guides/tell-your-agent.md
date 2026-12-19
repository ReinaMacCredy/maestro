---
title: Tell your agent
description: The three lines that make a coding agent keep a tracker.
---

Maestro loads nothing into a session. An agent uses it because your
instructions say so. Put this in the file your agent reads at the start of a
session (`AGENTS.md`, `CLAUDE.md`), as it is or in your own words:

```markdown
## Work records

- Work that will not finish in this session gets a tracker: `maestro new tracker "<title>" --topic <slug> --goal "<outcome>"`, one `maestro item add "<piece>" --topic <slug>` per piece, and `maestro rule "<text>" --topic <slug>` for every constraint or decision the owner states that the code does not show. Close a piece with `maestro check <n> "<command>" --topic <slug>`, then `maestro item state <n> done --topic <slug>`.
- At the start of a session, run `maestro show`, then `maestro show <topic>` for each tracker it lists, before asking what to do: an open tracker holds the goals, the rules and what is left.
- `maestro help` is the whole reference.
```

This is the text that was measured in
[Why 1.0 and what was measured](/why-1-0/). It adds 246 tokens to every
request in that measurement.

What each line asks for:

- Work that outlasts the session gets a tracker, one item per piece, and a
  rule for every constraint or decision you state that the code does not
  show. A piece is closed with a recorded check, then marked done.
- A new session reads the open trackers before it asks what to do, so the
  goals, the rules and what is left carry over.
- `maestro help` is the whole reference, on one page; nothing else needs to be
  loaded.
