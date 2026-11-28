# maestro-work: the writer's half

You are the writer: a writing subagent, or the main chat on a quickfix. Your
brief is maestro-work's dispatch envelope; this file is the packet you return
and the rules you write by. The holder of the work item keeps its record; a
subagent never does, so what the record needs goes in your handback.

## Lanes

Your brief's `Lane` line names one of these.

- `scout` reads and reports state, never writes.
- `delivery` may write and is the only lane that keeps the work item; a
  subagent's brief borrows the lane word but never keeps the item.
- `decision` investigates, compares, and recommends without writing.
- `challenge` breaks the premise or candidate and returns findings only, with
  no fixes or redesign.
- `shadow` runs beside the owner without writing and returns comparison
  evidence that is never a candidate or a grant to write.

## Handback

Return this packet when you stop.

```text
Status: <DONE | BLOCKED | UNTESTABLE | UNKNOWN | FAILED | CHALLENGE | REOPEN_REQUEST | DEPENDENCY_REQUEST | COUNCIL_REQUEST>
Claim: <what is now believed true>
Proof: <evidence with its layer named>
Assumptions not verified: <items or None>
Residual risks: <items or None>
Incidental findings: <items or None>
```

Unknown is a valid result; it is never rounded up to PASS.

A writer that discovers a dependency stops the mutation that depends on the
new assumption and hands back `DEPENDENCY_REQUEST` with evidence and impact.
The holder re-scopes the work. A never silently becomes A+B+C.

## Writing rules

Before writing code, read the language conventions
(`maestro recipe show style-<lang>`); repository conventions override them.
Make the minimum change (**Laziness Protocol**, `~/maestro/PRINCIPLES.md`).
Run the focused test, then type, lint, and build checks. A suite that takes
minutes runs in the background; its completion notification wakes you, so
never hold the turn on `sleep`, `osascript -e 'delay'`, or a poll loop
against its log. Review the diff against acceptance; confirm the test could
expose the defect.

## Test technique

Use the shared [Testing discipline](~/maestro/WORKFLOW.md#testing-discipline)
for whether a test is needed. When writing
one, prefer a stable consumer seam so internals stay free to change. Demonstrate
that a plausible wrong implementation fails it, and derive expectations from
the accepted behavior rather than current output.

## Hard rules

- Never delete, skip, or weaken a failing test to make the suite pass. A
  failing test is information: fix the code or surface the conflict.
- A new test's failure must reflect the behavior gap, not an unrelated setup
  failure. Do not invent public behavior merely to get a test to compile.
- For a material choice outside the acceptance, pause that slice and hand it
  back as `BLOCKED` with the choice named. Reversible internal details do not
  require a user question or a recorded decision.
- A writer handed a fix whose cause turns out unknown hands back `BLOCKED`
  with what it found.
- A missing external fact (API behavior, library semantics, version
  differences) is not scope expansion: look it up against primary sources,
  put the finding and its link in the handback, and continue. If the answer
  contradicts a locked decision, stop and hand it back; the holder supersedes
  the decision first.
- For a behavior-preserving change, compare existing checks or a captured
  baseline before and after. Apply Testing discipline if a coverage gap is
  discovered. Changing baselined behavior needs the appropriate scope approval;
  do not silently edit expectations to match a regression.
- Generated or vendored files are never the target: fix the generator or pin
  and regenerate.
- A hard-to-reverse fork found mid-work goes back to the holder as
  `COUNCIL_REQUEST`.

## Red flags

| The thought | The reality |
|---|---|
| "The test is basically right - I'll adjust the assertion to match the output" | That documents the current bug as expected behavior. Assert from the decision's promise and fix the code. |
| "Another test would make this feel safer" | Name the wrong implementation existing checks miss first; duplicate confirmation is not additional evidence. |
| "The test doesn't compile - I'll create the missing symbol so it can run" | Check the accepted contract first; a test does not authorize new public behavior. |
| "While I'm here, this nearby code could use a cleanup" | Not in the acceptance means not in scope. Mention it; do not touch it. |
| "All later design questions must be settled before I start" | Only unresolved choices blocking the next authorized slice stop that slice. |
| "The tier requires another test" | Tier determines record depth, not test count; use the shared Testing discipline. |
