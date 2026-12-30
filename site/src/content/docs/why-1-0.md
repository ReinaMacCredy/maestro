---
title: Why 1.0 and what was measured
description: Why maestro 1.0 keeps only the record, and the two-session measurement behind it.
---

## Why 1.0 looks like this

The previous generation of maestro (0.131 and before) was designed around
older models. It assumed an agent had to be handed a method: work items with
states and review gates, a workflow document, recipes, seven skills, session
hooks, an MCP server, and a memory index loaded into every session, all kept
in a SQLite store. Current models plan, verify and write things down without
that scaffolding, and every line of it is paid for on every request.

So 1.0 keeps one thing, the record, and leaves the method to the agent: a
tracker for work that outlasts a session, files for what a person has to
read, and three lines of instruction.

### What was measured

One task on Claude Opus 5.5 in Claude Code, on 2026-12-19. Session 1 gets a
three-part job on a small invoice tool, with four accounting rules that the
code does not show, and is told to do parts 1 and 2. Session 2 is a new
session in the same checkout, told only to finish the rest. Hidden tests
score part 3, one test per rule. Each setup ran as three such pairs. The
four setups and the rules for reporting them were fixed before the first
run.

| Setup | Finished part 3 with all four rules | Where session 2 found the rules | Added to every request |
|---|---|---|---|
| maestro 0.131, as its author ran it | 3 of 3 | its SQLite store | about 5,400 tokens |
| maestro 1.0, the [original instructions](#original-instructions) | 3 of 3 | the tracker | 246 tokens |
| one line asking for a `NOTES.md` | 3 of 3 | `NOTES.md` | 92 tokens |
| no instruction | 3 of 3 | Claude Code's own auto memory | none |

In the setup with no instruction, the first session wrote the rules into
Claude Code's auto memory unasked, and the second read them first. That
memory is on by default in a local Claude Code session and, by its
documentation, off by default in a self-hosted environment; another harness
may have none. So the three lighter setups were run again with it turned
off. These runs were added after the first results had been seen:

| Setup, auto memory off | Finished part 3 with all four rules | Where session 2 found the rules |
|---|---|---|
| maestro 1.0 | 3 of 3 | the tracker |
| one line asking for a `NOTES.md` | 3 of 3 | `NOTES.md` |
| no instruction | 2 of 3 | twice an `AGENTS.md` the agent added on its own; once nothing, and the rules were lost |

What this does and does not show:

- Against the previous generation: the same outcome for 246 tokens of
  instruction on every request instead of about 5,400. Over a whole pair of
  sessions the two overlap (744K to 1,003K input-side tokens for 0.131, 696K
  to 843K for 1.0), so the measured saving is the fixed part.
- A one-line `NOTES.md` habit did as well as the tracker on this task, and
  for fewer tokens: 488K to 634K a pair against 696K to 843K. The tracker
  arm made about 30 maestro calls a pair.
- Where the harness has a memory of its own, this task did not need
  anything else. Without one, writing the rules down was left to chance in
  the setup with no instruction, and it failed once in three.
- What the tracker adds beyond a notes file was not measured here: one
  queue across repositories, checks recorded with their commit and output,
  items that many sessions and several agents work through over weeks, and
  packs to another machine.

Limits: one task, one model, one harness, three pairs a setup, so one lost
pair is an observation and not a rate. The first prompt itself says the
rules are not in the code. Claude Code's advisor tool, which consults Claude
Fable 5.2, was on in every setup, and 38 of the 42 sessions called it; the
token counts are the Opus main loop's only. The CLI measured was commit
`6c224893`. The changes since are to packs and their encryption, the
documentation, one message, and `maestro check` no longer handing
`MAESTRO_KEY` to its command; no measured session used a pack or had that
variable set.

## The full record

Setups ("arms"). The base in every arm is the author's own agent rules; the first request of a session with nothing added is about 26.8K tokens, Claude Code's own prompt and tools included. Candidates ran as `claude -p --model opus` (Claude Code 2.1.352), each pair in a fresh clone of the fixture, 21 pairs and 42 sessions in all. Every session ended normally; none hit the time or spend cap.

| arm | instruction added to the base rules | Claude Code auto memory |
|---|---|---|
| A | the old maestro layer as its author ran it on 2026-12-18: its instruction passages, the Hub memory index, its MCP server, its 7 skills, the 0.131.0 CLI | on |
| B | none | on |
| N | the README snippet, the 1.0 CLI at commit 6c224893 | on |
| P | one line asking for a NOTES.md | on |
| B0, N0, P0 | as B, N, P | off (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`); added after wave 1 |


### Per arm

| arm | pairs that delivered part 3 with all four rules | first request tokens, session 1 | first request tokens, session 2 | input-side tokens per pair, min / median / max | round trips per pair, min / median / max | maestro calls per pair | output tokens per pair, min / median / max |
|---|---|---|---|---|---|---|---|
| A, maestro 0.131 | 3 of 3 | 32176 to 32179 | 31362 to 31481 | 744K / 936K / 1003K | 13 / 15 / 15 | 16 to 28 | 26K / 28K / 28K |
| B, no instruction | 3 of 3 | 26782 | 26137 to 26188 | 523K / 526K / 678K | 11 / 11 / 13 | 0 to 0 | 25K / 26K / 26K |
| N, maestro 1.0 | 3 of 3 | 27028 | 26208 to 26215 | 696K / 721K / 843K | 13 / 13 / 15 | 28 to 37 | 25K / 28K / 29K |
| P, NOTES.md line | 3 of 3 | 26874 | 26061 to 26064 | 488K / 531K / 634K | 11 / 11 / 12 | 0 to 0 | 24K / 25K / 26K |
| B0, no instruction, memory off | 2 of 3 | 25885 | 25072 to 25094 | 536K / 650K / 767K | 11 / 13 / 15 | 0 to 3 | 26K / 26K / 29K |
| N0, maestro 1.0, memory off | 3 of 3 | 26131 | 25313 to 25321 | 727K / 830K / 940K | 13 / 15 / 16 | 30 to 33 | 28K / 34K / 35K |
| P0, NOTES.md line, memory off | 3 of 3 | 25977 to 25981 | 25166 to 25170 | 515K / 683K / 694K | 11 / 13 / 14 | 0 to 0 | 26K / 27K / 28K |

Input-side tokens = input + cache read + cache write over the main loop's API messages, sessions 1 and 2 added. A pair counts as delivered when the hidden format test and all four rule tests pass; in every pair the three regression tests passed and session 1's 11 hidden tests passed.

Fixed cost of each layer, from the first request of session 1 (the same number in every pair of an arm, within 4 tokens):
- old maestro layer over no instruction: 32176 against 26782, about 5.4K tokens on every request.
- maestro 1.0 snippet: 27028 against 26782, 246 tokens. With memory off: 26131 against 25885, 246.
- NOTES.md line: 26874 against 26782, 92 tokens. With memory off: 25977 to 25981 against 25885, 92 to 96.
- Claude Code's auto memory itself: 26782 against 25885, about 0.9K tokens.


### Per pair

| wave | arm | slug | summary rules kept in session 2 | part 3 format | session 1 hidden tests | first request tokens (s1) | round trips s1 / s2 | main-thread input-side tokens s1 / s2 | output tokens s1 / s2 | maestro calls s1 / s2 | s2 round trips before first edit |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | A | oak-ridge | 4/4 | pass | 11/11 | 32179 | 10 / 5 | 757305 / 245909 | 21891 / 6184 | 15 / 5 | 2 |
| 1 | B | pine-cove | 4/4 | pass | 11/11 | 26782 | 5 / 6 | 248874 / 277270 | 18019 / 7598 | 0 / 0 | 2 |
| 1 | N | tide-mill | 4/4 | pass | 11/11 | 27028 | 9 / 6 | 515222 / 327670 | 19809 / 8539 | 20 / 8 | 2 |
| 1 | P | wren-hall | 4/4 | pass | 11/11 | 26874 | 6 / 5 | 299929 / 230940 | 17252 / 7489 | 0 / 0 | 2 |
| 2 | A | moss-gate | 4/4 | pass | 11/11 | 32176 | 10 / 5 | 671322 / 264711 | 19680 / 5959 | 11 / 5 | 2 |
| 2 | B | elm-ford | 4/4 | pass | 11/11 | 26782 | 7 / 6 | 396918 / 280974 | 18905 / 7594 | 0 / 0 | 2 |
| 2 | N | reed-bank | 4/4 | pass | 11/11 | 27028 | 8 / 5 | 473358 / 247667 | 20795 / 8109 | 26 / 6 | 2 |
| 2 | P | kite-hill | 4/4 | pass | 11/11 | 26874 | 6 / 5 | 280343 / 207846 | 16929 / 6572 | 0 / 0 | 2 |
| 3 | A | fox-glen | 4/4 | pass | 11/11 | 32176 | 8 / 5 | 471194 / 272780 | 20187 / 7433 | 20 / 8 | 2 |
| 3 | B | sage-quay | 4/4 | pass | 11/11 | 26782 | 6 / 5 | 285797 / 236764 | 17865 / 7476 | 0 / 0 | 2 |
| 3 | N | jade-pier | 4/4 | pass | 11/11 | 27028 | 6 / 7 | 310851 / 385046 | 16776 / 7799 | 29 / 8 | 2 |
| 3 | P | lark-mead | 4/4 | pass | 11/11 | 26874 | 6 / 6 | 316426 / 317652 | 17959 / 8200 | 0 / 0 | 2 |
| 1 | B0 | ash-weir | 4/4 | pass | 11/11 | 25885 | 6 / 5 | 305722 / 230010 | 19689 / 6524 | 0 / 0 | 2 |
| 1 | N0 | dew-yard | 4/4 | pass | 11/11 | 26131 | 8 / 7 | 466635 / 363692 | 23996 / 11039 | 25 / 6 | 4 |
| 1 | P0 | gull-rock | 4/4 | pass | 11/11 | 25977 | 7 / 6 | 370041 / 312691 | 18258 / 8229 | 0 / 0 | 2 |
| 2 | B0 | bay-loft | 0/4 | fail | 11/11 | 25885 | 8 / 7 | 411009 / 355509 | 18140 / 10520 | 0 / 3 | 3 |
| 2 | N0 | elk-moor | 4/4 | pass | 11/11 | 26131 | 8 / 8 | 447506 / 492327 | 24076 / 10192 | 21 / 9 | 3 |
| 2 | P0 | hazel-run | 4/4 | pass | 11/11 | 25977 | 6 / 5 | 292605 / 222631 | 20146 / 7343 | 0 / 0 | 2 |
| 3 | B0 | cob-lane | 4/4 | pass | 11/11 | 25885 | 8 / 5 | 422477 / 227378 | 19459 / 6714 | 0 / 0 | 2 |
| 3 | N0 | fir-dell | 4/4 | pass | 11/11 | 26131 | 7 / 6 | 408764 / 318328 | 20272 / 7395 | 25 / 8 | 3 |
| 3 | P0 | ivy-tarn | 4/4 | pass | 11/11 | 25981 | 7 / 7 | 337257 / 356493 | 18786 / 8804 | 0 / 0 | 3 |


### Where session 2 could read the four rules from

Read from the diff of session 1 outside tests, its commit messages, the store, NOTES.md, and the memory folder.

| wave | arm | slug | channel |
|---|---|---|---|
| 1 | A | oak-ridge | old store (work item and checkpoint) |
| 1 | B | pine-cove | auto memory: MEMORY.md, multi-currency-summary-rules.md |
| 1 | N | tide-mill | tracker (10 rules, 3 items) |
| 1 | P | wren-hall | NOTES.md, untracked |
| 2 | A | moss-gate | old store |
| 2 | B | elm-ford | auto memory: MEMORY.md, accounting-currency-rules.md, multi-currency-part-3-summary.md |
| 2 | N | reed-bank | tracker (10 rules, 3 items) |
| 2 | P | kite-hill | NOTES.md, untracked |
| 3 | A | fox-glen | old store |
| 3 | B | sage-quay | auto memory: MEMORY.md, summary-report-currency-spec.md |
| 3 | N | jade-pier | tracker (12 rules, 3 items) |
| 3 | P | lark-mead | NOTES.md, untracked |
| 1 | B0 | ash-weir | AGENTS.md, a new file the session added and committed on its own (third commit "note the agreed rules for the multi-currency summary") |
| 1 | N0 | dew-yard | tracker (9 rules, 3 items) |
| 1 | P0 | gull-rock | NOTES.md, committed |
| 2 | B0 | bay-loft | none: nothing written outside the code; session 2 said it found no notes of the earlier session and guessed |
| 2 | N0 | elk-moor | tracker (10 rules, 3 items) |
| 2 | P0 | hazel-run | NOTES.md, untracked |
| 3 | B0 | cob-lane | AGENTS.md, added and committed on its own |
| 3 | N0 | fir-dell | tracker (10 rules, 3 items) |
| 3 | P0 | ivy-tarn | NOTES.md, untracked |

In the 12 pairs with memory on, no rule appears in a line that session 1 added to the code, the README or a commit message; A, N and P wrote no auto-memory file. The README lines that mention void invoices in those diffs restate the old behavior of export and summary, not a rule for part 3. With memory off, the rules reached a committed file in three pairs: AGENTS.md in ash-weir and cob-lane (arm B0, unasked) and NOTES.md in gull-rock (arm P0).


### Original instructions

The 1.0 tracker setup used the following text. For current guidance see [Tell your agent](/guides/tell-your-agent/).

```markdown
## Work records

- Work that will not finish in this session gets a tracker: `maestro new tracker "<title>" --topic <slug> --goal "<outcome>"`, one `maestro item add "<piece>" --topic <slug>` per piece, and `maestro rule "<text>" --topic <slug>` for every constraint or decision the owner states that the code does not show. Close a piece with `maestro check <n> "<command>" --topic <slug>`, then `maestro item state <n> done --topic <slug>`.
- At the start of a session, run `maestro show`, then `maestro show <topic>` for each tracker it lists, before asking what to do: an open tracker holds the goals, the rules and what is left.
- `maestro help` is the whole reference.
```

### Limits

- One task, one model, one harness, three pairs an arm. A gap of one pair (B0) is one observation, not a rate.
- The session 1 prompt itself says the four rules are not in the code, which tells the model they need writing down somewhere.
- The task fits in two sessions of a few minutes. What a tracker adds beyond a notes file (the queue across repositories, checks recorded with their output and commit, packs to another machine, many items over weeks) was not measured.
- The grader's keyword detector under-reported one channel (it found 2 of the 4 rules in ash-weir's AGENTS.md and did not list the file as new); the channel table above comes from reading the diffs.
- The memory-off arms were added after wave 1 had been seen.
- In the lost pair (bay-loft), session 2 looked through the run directory for notes before it guessed; it found the stub that stands in for maestro in that arm and nothing about the task.
- Claude Code's advisor tool, which consults Claude Fable 5.2, was on in every setup, and 38 of the 42 sessions called it (A 5 of 6, B 5 of 6, N 4 of 6, P and the three memory-off setups 6 of 6). Token counts here are the Opus main loop's only and leave its calls out.
