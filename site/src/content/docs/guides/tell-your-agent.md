---
title: Tell your agent
description: Give a coding agent project context and use tracking when work spans sessions.
---

Maestro adds no automatic instructions to a session. If you want to give an
agent a starting point, adapt this excerpt for your AGENTS.md or CLAUDE.md.

```markdown
- When a change depends on a project decision, follow the relevant source, Git history or `maestro why <file>`.
- Preserve decisions and evidence that another session could not reconstruct. Include the reason, scope and what remains unverified.
- Use a tracker for work that spans sessions. Resume with `maestro show <topic>`.
```

For example, before moving retry handling into a mobile client, look up the
service rule with `maestro why src/payment.ts`. Review the original decision
and check which platforms and revisions the evidence covers. A passing web
test leaves the mobile question open.

When a decision needs recording, preview it with `maestro record`. Keep
private material out of files intended for Git. Use a local topic for
unfinished work and an explicit `--topic` when reading its checks.

[Project commands and evidence formats](/reference/cli/#knowledge-and-verification)
· [Original 1.0 measurement](/why-1-0/#original-instructions)
