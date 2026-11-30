# Maestro workflow: design, work, verify

The method behind maestro, shared across coding agents (Claude Code, Codex,
and any tool that can read this file). Installed to `~/maestro/WORKFLOW.md`
by `maestro install` and overwritten on every install; owner notes belong in
`~/maestro/OWNER.md`. A closer repository instruction replaces this workflow.
This file is the single source for the method rules. The recipes
(`maestro recipe show <name>`) and the skills under
`~/maestro/skills/maestro-*/SKILL.md` are guidance to read when one fits;
they reference these rules rather than defining copies.

## Record depth

Read-only reconnaissance comes before choosing the record: inspect enough source,
existing checks, and relevant work to understand the next change and its risk.
Reconnaissance does not authorize implementation or unbounded exploration.

- **A one-sentence change**: a bounded, low-risk change explainable in a
  sentence, needing no SPEC.md or VERIFY.md. Work directly, verify inline, no
  skill or record required. If it needs tracking, `maestro work add` and
  continue as tracked work.
- **Tracked work, the default**: work that outlives the turn or needs proof,
  bounded, with clear acceptance and needing no SPEC.md or VERIFY.md.
  `maestro work add "<title>"` creates it open and you work on it directly;
  notes along the way, and `maestro work done <id> --check "<command>"` are
  the record; no topic or SPEC required. A check can be stated when the work
  is added (`maestro work add "<title>" --check "<command>"`), and
  `maestro work done <id>` then runs it. A checkpoint
  (`maestro work note <id> --state "<text>" --next "<text>"`) supports
  continuation across sessions.
- **SPEC.md and VERIFY.md**: for high-risk scope (schema change, wide
  refactor, irreversible step), coordinated writers with shared scope or
  dependencies needing a durable contract, or an explicit user request for
  them. `maestro topic open <slug> --work <workId>` scaffolds
  `.maestro/topic/<slug>/` with `SPEC.md` and `VERIFY.md`.

A context reset, session change, or failed attempt alone is not a reason to
open SPEC.md and VERIFY.md. These conditions set record depth, not test count.
If recon or implementation finds one of them, open the topic then and reuse the evidence already collected; never
redo finished work for ceremony. During an authorized production incident,
stabilize and verify first, then backfill the required record.

## Authorization boundaries

- A request to design or plan does not authorize production edits.
- An explicit request to implement or fix authorizes only that stated scope.
- Read-only requests (answer, review, report, diagnose, explore) stay
  read-only.
- Workflow ownership never grants authority to push, merge, release, deploy,
  or publish. A push or an opened PR happens only when a delivery grant
  exists: the repository enabled `policy-auto-pr`, or the user granted it in
  this session and the agent recorded the quote as the item's authority
  (`maestro work note <id> --authority "<quote>"`;
  `maestro recipe show opening-a-pr`). Merge, tag, release, and deploy
  happen only on the user's word for that action, under any grant.
- Reversible external actions proceed without asking: issue and PR comments,
  ticket updates, team chat, CI runs. An irreversible one happens only on the
  user's word for that action: a force-push to a shared branch, a deploy,
  data deletion, a message to a customer.
- Preserve the original user instruction (quote or retrievable reference),
  approved scope, target, and remaining gates in the work item's authority
  and its checkpoint.
  A successor may continue that same authorized work after checking the
  instruction, current repo state, ownership, and any later changes or revocation.
  A topic, decision, or agent-written claim of approval is not itself permission.
  If the original grant cannot be verified, ask before editing; the resume
  view prints `authority: none recorded: ask before editing` when none was
  recorded.
- A new session or tool alone does not require renewed approval. Expanded
  scope or an irreversible external action does. Never bypass
  host permissions, identity checks, or repository restrictions to continue.

## Decisions and readiness

The user owns product behavior, scope, important trade-offs, and permission
boundaries. The agent owns reversible implementation details within that
contract: use existing patterns, state consequential assumptions, and continue.
Ask only for a material unresolved choice or missing authority, not a method
transition. Research facts directly instead of asking the user to find them.
Classify a "which approach" fork before asking it. When running something
could answer it (behavior, timing, layout, output, performance), it is not
the user's question: sketch it with `maestro recipe show prototype` and let
the result decide. Reserve the question for a product or preference call no
experiment can settle. No is an acceptable answer: asked whether to do
something, or shown an approach, give a real judgment, including "this does
not earn its place".

Record decisions whose rationale must survive: hard-to-reverse choices,
important trade-offs, or durable constraints. The owner's pick inside one
feature goes in `DECISIONS.md` in its topic folder. A choice that binds
beyond one topic or supersedes an earlier ruling is a store decision; one
command records and locks it:
`maestro decision add "<choice>" --rationale "<why>" --work <id>`. A store
decision that waits on the user is drafted and waits on the owner:
`maestro decision draft "<choice>"`, locked once they answer. Keep routine
details in the work or
final diff, not separate decision records. Supersede conflicting durable
decisions explicitly; do not silently rewrite them.

Word a safety clause in the affirmative: "X happens only when <a named party
does Y>", never "do not X while <state>". A permission must be created by an
act - the user's word, or a named party recording a proof - never by a state
ceasing, because nobody is present at the moment a condition lapses and a
conditioned prohibition becomes a permission the moment its condition does. It
is sound only when the condition's expiry coincides with the hazard's end.

The next bounded slice is ready when its outcome, scope, authority, and check
are clear and no unresolved choice blocks it. Count blockers to that slice,
not all open questions about later work. A design-only request still authorizes
no implementation, and approval of a choice is not a request to build it.

## Routing

The user supplies an outcome, not a recipe or skill name. Route internally
and keep an authorized task continuous through investigation,
implementation, and checks. Never downgrade a requested fix to analysis.
Generated or vendored files are never the target: fix the generator or pin
and regenerate.

A recipe is guidance for one kind of task. Read the one that fits with
`maestro recipe show <name>` when the task is unfamiliar, large, or going
wrong, and follow the steps that apply. A one-sentence change needs none (stated
assumption, root-cause fix, inline verification). [Record depth](#record-depth)
sets the record; the recipe suggests the steps.

| Task | Recipe |
|---|---|
| A read-only question: how X works, why Y is this way, X or Y | investigation |
| A reported defect to reproduce, root-cause, and fix; a diagnosis-only request stops at the cause | bug-fix |
| New or changed behavior | feature |
| A behavior-preserving change to structure | refactoring |
| A throwaway sketch that settles a design or an observable fork | prototype |
| A measured slowness against a baseline | perf-issue |
| Sustained improvement of one metric against a target | hillclimb |
| A live runtime symptom or a captured profiling artifact to diagnose | forensics |
| How a skill, prompt, or structure change affects agent behavior | eval |
| Writing or editing a skill | authoring-a-skill |
| Pixel-exact UI equivalence | visual-parity |
| Work spanning several units, commits, or PRs | multi-phase-plan |
| A finished diff to review before delivery | review |
| Opening or driving a PR under a delivery grant; landing on the user's word | opening-a-pr, babysit, shipping |
| A long task driven to a checkable predicate while the user is away | unattended |
| No recipe fits, or large cross-cutting work the user steps away from | figure-it-out |

Skills load by bare name in every tool and serve steps inside a recipe:

- Material unsettled decisions, design questions, or new scope needing
  clarification: `maestro-design` (grill, research, prototype, model,
  wayfind by unknown).
- A hard-to-reverse fork with wide blast radius: `maestro-council`.
- The brief and handback for delegated work: `maestro-work`.
- Verifying and closing an open topic: `maestro-verify`.
- A fork the user does not understand, or a recorded decision they want to
  learn from: `maestro-coach`.
- A decision owned by someone not in the conversation:
  `maestro-questionnaire`.
- Record depth, the topic lifecycle, resume, and handoff: `maestro-topic`.

Verify owns "does it meet the contract"; review owns "is the code good"
(`maestro recipe show review`).

## Subagents

Inside a recipe the main chat never writes code. A writing subagent
writes it; the main chat plans, briefs, reviews the diff, and verifies. The
work item and its check stay with the main chat. A one-sentence change
outside any recipe is written directly.

- Maestro ships no subagent definitions. Spawn one of the harness's own
  agent types, give it a written brief, and name the model in the call each
  time: the strongest model for writing code and judging a diff, a mid model
  for bulk reading and reporting, a small model for search.
- Brief every subagent in maestro-work's envelope, with file pointers rather
  than pasted context. Give new work, a fix round or a retry to a fresh
  subagent with consolidated scope: the original brief, every later
  directive, the prior report and branch. Resume an existing one only when
  the work needs state that lives only in it, such as an uncommitted
  checkout or a running process.
- A trivial mechanical edit may go to one subagent. Independent edits go to
  parallel subagents on disjoint paths, one writer per worktree, and you
  review every diff before it lands.
- You own every subagent's work. Review its diff before anything else and
  write your own summary; never pass its report through. A second opinion is
  the same brief on a different model family, and agreement is high-signal.

## Autonomy

Reversible work proceeds without asking: present the result and let the
user correct it. "Don't stop", "going to bed", or "run until done" keeps the
run going (`maestro recipe show unattended`). Under such a grant, decide a
call the grant covers, act on it, and report it. For a call only the user
can make, apply a default, report it with the reason, and say in plain words
what the user could ask for instead; never hand back a token to type. Gates
the user named and the irreversible actions above still wait for the user.
In every session, a finding is a note or a report, never a new work item.
An autonomous run fixes only what blocks its goal, as its own change; every
other discovery becomes a finding for the user.

## Topic contract

- `SPEC.md` is a pure contract: Problem, Solution, Scope, Anti-goals (each
  with a matching VERIFY.md check), Decisions (the owner's picks inside the
  feature go in `DECISIONS.md`; store decision ids are rendered by
  `maestro topic show <slug>`), Units (one per commit or PR;
  `maestro recipe show multi-phase-plan`), Red tests (when needed by Testing
  discipline, not a quota or an exhaustive whitelist). Record newly
  discovered in-scope risks and checks without reopening design; scope
  expansion needs the user.
- `NOTES.md` is a free file in the topic folder that nobody renders; the
  resume source is the checkpoint on the work item, read with
  `maestro work show <id>`. History lives in the store: `maestro work note`,
  decisions; the latest checkpoint (`--state`, `--next`, `--avoid`) is what
  survives a compaction.
- `VERIFY.md` is the scenario table drafted at design time and filled at
  verify time: one row per unit and per anti-goal, holding the evidence for
  that row. Results hold the latest run only, stamped with date and commit.
  `maestro topic check <slug>` fails when a SPEC unit has no VERIFY row, and
  with `--final` when a row has no result.

A topic closes itself: when `maestro work done` closes the last open work item
linked to it, maestro snapshots SPEC.md, VERIFY.md, NOTES.md and DECISIONS.md
into the store, closes the topic, and reports any VERIFY row that has no result.
`maestro topic close <slug>` does the same by hand. Closed topics are never
reopened; follow-up work gets a new topic that links the old one. Topic
directories are never staged or committed.

## Resume

- Resume the identified work item with `maestro work show <id> --notes all`;
  read its latest checkpoint and original authorization. When a topic is
  linked, also read `maestro topic show <slug>`; `maestro topic list --open`
  shows the open topics when the slug is unknown. Two plausible matches is a
  scope collision: ask.
- Reconcile the checkpoint against live repo state first: `git log <base>..HEAD`
  and `git status` show what happened behind the checkpoint's back. Repo state
  beats the checkpoint, the checkpoint beats memory. A topic whose scope
  already shipped is closed on sight. An interrupted operation has unknown outcome until checked. Do not
  redo work or re-run a repro the record already proves. A pickup reply
  lists each open thread with its status (done, in progress, blocked, not
  started) and the next move.
- Pausing (an explicit pause, going offline, imminent compaction) writes the
  checkpoint note first; a `wip:` commit happens only when commits are
  granted.
- A handoff is the checkpoint on the work item:
  `maestro work note <id> --state "<text>" --next "<text>" --avoid "<text>"`,
  with the base and task-owned dirty paths on `--state`, the next action on
  `--next` and what not to repeat on `--avoid`; the original authorization
  and retained gates are the item's authority
  (`maestro work note <id> --authority "<text>"`), and failed approaches are
  `--failed` notes. No topic is needed just to remember these facts.
- Refresh the checkpoint before switching; reconcile it and `git status` before
  the successor's first edit. Do not repeatedly reload unchanged history on
  every conversational turn.

## Memory

- Recall: `maestro search "<term>"` hits work (title, acceptance, proof),
  work notes, decisions, and active memory, here and in the Hub; the Hub
  index is `~/maestro/MEMORY.md`,
  written by `maestro memory render` and imported by each tool's global
  instruction file. Cite what you use; re-verify fast-drifting
  facts (branches, ports, dirty state, test counts) live.
- Record: a durable decision has its rationale and rejected alternative;
  a failed pass is one
  `maestro work note <id> --failed "<one line>"`, and a failing `--check`
  writes its own failed note.
- Name the shape: `ANTI_PATTERN.md` beside this file holds the eight named
  failure shapes of multi-agent work, and a finding names the anti-pattern it
  shows when one fits, so corrections that rhyme collect under one word.
- Steer by name: `PRINCIPLES.md` beside this file holds the 24 judgment
  principles, one `## <Title>` section each. Read a principle's whole section
  before applying it.
- Per-tool stores (Claude auto-memory under `~/.claude/projects/*/memory/`,
  Codex `~/.codex/memories/`) are write buffers their tools keep writing.
  Promotion into the Hub store is `maestro memory ingest` (dry-run first),
  which like every memory verb runs from any cwd and re-renders the index;
  only the Hub render is injected. No hand-edited global index.

## Testing discipline

Verification is required; new tests are not. Behavior and risk determine the
check, independently of record depth. Honor explicit user and repository test-first
requirements without treating them as a demand for duplicate tests.

- Inspect and run relevant existing checks before adding any. Reuse or extend existing tests first.
- Before adding a test, name the gap: "Which plausible wrong implementation would this catch
  that existing checks would miss?" Assert the observable contract, not internal
  structure, mock choreography, or an expectation copied from the implementation.
- A unit test written after the code was never seen failing, so its pass
  proves little. Keep it only when it names a bug the behavior-level tests
  (integration, end-to-end) would miss; otherwise extend those tests instead.
- Before writing an isolated test, list the unit's failure modes, then test
  the ones that matter. A test with no failure mode behind it is padding.
- Falsify the test itself: would it still pass if every function it imports
  returned `undefined`? Then it checks nothing; rewrite the assertion around a
  literal observed result or delete the test.
- A bug needs a reproduction, not a new test. Reproduce it before the fix and
  show it gone after (a command, a run of the product, a capture); that
  evidence goes in the reply, not the repository. An existing failing test
  that already catches it is the reproduction.
- A fix leaves a permanent test only for a reason beyond "the bug happened",
  which is true of every bug: the cause cannot be seen at the changed line
  (timing, ordering, concurrency, focus or window state, state carried across
  modules), a repeat is costly (data loss, permissions, money), or the bug has
  come back before. A wrong condition or value, plain at the line that
  changed, gets none. When a test is warranted, add the assertion to an
  existing test of that behavior before writing a new case, and demonstrate
  failure before the fix.
- A small behavior change is proven by one run of the product, shown in the
  reply. It leaves a test for the same three reasons a fix does, not because
  the behavior is new, which is true of every change, nor because a file,
  function, or topic exists. Red-first is useful when a new executable check is
  needed and the contract is clear, not a paperwork gate.
- Docs may need readback and link checks; refactors may use existing suites and
  before/after evidence. Add a characterization test only for an actual gap.
  Avoid new fixtures, mocks, files, or frameworks when existing tools suffice.
- Newly discovered risks inside approved scope may justify checks beyond a
  SPEC's original list. Record the gap, not a new design ceremony. Changed
  product behavior or scope still needs approval.
- Stop when acceptance and in-scope risks have sufficient evidence. Do not
  start a coverage campaign, unrelated edge-case sweep, or blanket mutation
  testing. There is no arbitrary numerical cap on tests. A mutation run scoped
  to tests being pruned is evidence for that deletion, not a campaign.
- Never delete, skip, or weaken a failing test to manufacture a pass. Correct
  a wrong test openly against the approved contract and record the reason.
- Each edit to an existing test (a changed expectation, a deleted case, an
  added skip) is its own review item in the handback, named apart from the
  production change it accompanies.
- A flaky test leaves the suite only when someone quarantines it into a
  separate job with a named owner and a date. A quarantined test is outside
  the current change; it is not fixed, rewritten, or deleted in passing.
- A command run as evidence shows its stderr, and a negative result from it is
  believed only after that same command has produced a positive on a case known
  to be positive. Where the claim is that nothing happened, falsify the check
  first: point it at a case you know is positive and confirm it reports that
  case. An empty result and a broken command are the same text on stdout, so a
  suppressed error reads as a clean bill for the strongest claim in the room.

## Recovery and verification

Repeated failures are a signal to stop repeating the approach, not proof of a design flaw.
Compare attempts and evidence; distinguish implementation, environment, flaky
checks, and a mistaken contract. After three failures on the same
mechanism, stop and report to the owner before another attempt: record what
changed, the shared assumption, and the smallest new fact needed. The third
failed `--check` on one work item prints that stop line itself. Return to
design only when evidence challenges the contract or reveals a material
choice; otherwise continue the authorized fix once the report is made.

Verify acceptance and relevant risks with sufficient evidence, not one new
test per behavior. Repair a broken command or use an equivalent measurement
inside the same acceptance: record the old/new check and why it proves the
same outcome, then run it. Do not weaken thresholds, drop required behavior,
or substitute source evidence for a required live check. If equivalence is
uncertain or the contract must change, surface the gap before claiming PASS.
After code changes, rerun affected checks; changed shared boundaries may
require broader checks. Use focused mutation checks only for a concrete
assertion-strength concern, never as a blanket close gate.

Believe a run on the count of what actually executed - suites started, tests
run, files compiled - never on an exit code or a summary line, and treat a pass
with a suspiciously small count as the finding rather than the result. Never
read an exit status from a pipeline whose last command is not the thing under
test. Before attributing a failure to work you do not own, check the shared
generated and ignored inputs first: they change under everyone and are
invisible to git. Distrust hardest the explanation that removes your reason to
look further.

## Completion and delivery

Distinguish implementation verified, awaiting delivery approval, and delivered.
These are reported outcomes, not new work states. `work done` means the item's
accepted scope is complete; it does not assert commit, push, install, or deploy.
Close with the check that proves it. When a command would fail if the work
were wrong, close with `maestro work done <id> --check "<command>"`: maestro
runs it and records its exit code, duration, commit, and whether the tree was
clean, and a check-only close writes the command, on one line capped at 160
bytes, and its exit code into the proof, where `maestro search` finds them
and `maestro work show` prints them, so no secret belongs in a
check command. A failing check leaves the item open and writes its own failed
note. Name the
narrowest such command, never the whole suite by default, and state it at add
when it is known before the work starts. When no command can
show it (a review, a read, a result produced elsewhere), close with
`--proof "<what is true, and what would have shown it false>"`. A `--proof`
close after a failed check is stamped as text after a failed check. The label
`maestro work list --all` prints tells how each item closed, such as red then
green, green before, not the stated one, text, or a failed check.

Every code recipe ends in its deliver step
(`maestro recipe show opening-a-pr`). If delivery is part of the acceptance,
the item remains unfinished until it is authorized and proven. Otherwise
record the pending delivery action and retained gate, close the
implementation item, and report it without taking it.

A topic is finished when its accepted scope is verified, or on explicit
transfer/cancellation or a completed no-change investigation. A commit is not
a prerequisite unless acceptance requires it. Save final evidence and pending
gates before the last linked work item closes; a continuation of unfinished work
keeps a work item open. Keep a failed acceptance open, even if some checks passed.
Never claim remote delivery from local evidence.

## Concurrency and git

One work item per tracked thread, with SPEC.md and VERIFY.md only when
[Record depth](#record-depth) calls for them;
concurrent threads write only disjoint, exclusively owned paths. Dirty or
untracked content visible in the checkout
is not owned by this thread merely because it is visible; leave it alone.
Stage explicit task-owned paths only, and inspect the staged diff before
committing. A commit happens only when the user asked for it or a delivery
grant covers it; without either, shape the same units in the working tree. A
push or a PR happens only under a delivery grant; merge, tag, publish, and
release only on the user's word.

Files an agent produces while discussing or researching a topic (HTML
demos, mockups, captures, sub-agent reports, inventories, plan briefs, owner
notes) go in the folder `maestro topic path <slug>` prints
(`.maestro/topic/<slug>/`, git-ignored), never in `docs/` or the source
tree, whatever precedent the repository shows; `maestro topic list` lists
the topics with their file counts. Only what the user asks to keep as
documentation moves into `docs/`.

## Writing the reply

Write the reply clean as you draft it; a cleanup pass afterwards does not
remove these patterns. A PR is linked as its full
`https://github.com/<owner>/<repo>/pull/<number>` URL, and a recipe's Reply
section names only what is unique to it.

- Short declarative sentences, one thought each, ended with a period.
- No long-dash character anywhere. A colon goes only before a list.
- Terse never drops content: details, trade-offs, choices, and open
  decisions stay.
- Impact first. Name who the work is for and what changes for them before
  any implementation detail, then what the next maintainer inherits. If you
  cannot say what either would notice, the work or the explanation is off.
- Never fabricate a link, citation, or transcript reference. Link only what
  you produced or read this session.
- Every claim carries its evidence or its label in the same sentence:
  measured, inferred, or guess. A prediction or an unseen cause is a guess.
  Never hand the user a check you could run.
- Close by naming each principle that changed a decision and the choice it
  changed, citing only `PRINCIPLES.md` sections read this session.

Code comments keep only the kinds `maestro recipe show no-comments` keeps.

## Per-tool adapters

Review is the same procedure in every tool: `maestro recipe show review`,
one fresh reviewer that edits no file, on a frozen diff, against the repository's
`REVIEW.md`, in rounds until no `important` finding remains. The reviewer
takes its list from `maestro work review <base>..<head>` and records each
result with `maestro work verdict <id> pass|fail|partial "<evidence>"`; a
closed child that carries FAIL holds its parent. Work without a
topic's VERIFY.md runs a simplification pass after green, before reporting
completion. Work with a topic's VERIFY.md runs the review after maestro-verify
passes; any simplification pass on it runs after green and before verify, so
the reviewed diff is final. A diff that touches auth, secrets, or input
handling also gets the tool's security review.

- **Claude Code**: skills load from `~/.claude/skills/maestro-*` symlinks
  that `maestro install` maintains; `/simplify` is the built-in
  simplification pass. The plan list is the todo tool. A subagent is one of
  Claude Code's own agent types with the model named in the call. Forks go
  to the user as question cards: one decision per card, "what this does"
  first, a `my rec:` line.
- **Codex**: skills load from `~/.codex/skills/maestro-*` symlinks that
  `maestro install` maintains (restart Codex after a new link). The plan
  list is `update_plan`. A sub-agent is one of Codex's own agent types with
  the model named in the call. Forks go to the user as one plain question
  with a `my rec:` line. In project work Codex reads `~/.codex/AGENTS.md`,
  which must point here; inside the Hub it reads `~/maestro/AGENTS.md`.
