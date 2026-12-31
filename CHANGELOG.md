# Changelog

All notable changes to Maestro are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased history

The 0.107.x series was the Rust implementation. Version 0.108.0 begins the
TypeScript-on-Bun line and continues the existing version sequence.

## [Unreleased]

## [1.1.1] - 2026-12-31

Removed, because agents did not use them or can do the work without them:

- `pack`, `unpack`, `key`, `open` and `seal`. A sealed `.md.enc` file opens only
  with 1.1.0, which `MAESTRO_REF=1.1.0` installs. Keep `~/maestro/key` while you
  still have such files.
- `impact`. Use `git diff` with `project --at` on each revision.
- `sweep`. `show` says how many loose files a topic has and where they are.
- `why --draft` and `project --share`. The `--html` page still edits drafts and
  previews the handoff of one accepted record.

Added and changed:

- `why` shows matching decisions and notes from every local topic, open or
  closed, with pages named as decisions first. When no note has every word,
  it shows the closest ones. Pages and pinned revisions leave local notes out.
- `why` and `verify` find project records by their words. Before, a record had to
  hold the whole query as written.
- `record` says which field is wrong and what it accepts.
- The agent guide says what a code search cannot find, and `why` prints no
  empty sections.
- `guide` and `uninstall` find a guide that `CLAUDE.md` links to or imports.
  They print its path, leave the file alone and add no second copy.
- Install and refresh a short Codex and Claude Code guide. Preview changes with
  `maestro guide`, `maestro guide --remove` or `maestro uninstall` before applying them.
- Preserve edited instructions and project stores during uninstall. Set
  `MAESTRO_AGENT_GUIDE=0` to skip automatic setup on install and update.
- Report unresolved project links once across platform scopes.

## [1.1.0] - 2026-12-30

- Explore domains, decisions, rules, architecture, plans, experiments and sources
  through `project`, `why` and the offline Explorer. Tracking is optional.
- Preview and save Git-backed Markdown with `record`, compare revisions with
  `impact` and export one scoped excerpt from a reviewed snapshot.
- Map checks to behavior, compare timings, retain counterexamples and revisit lessons.
- Stop appends to incomplete tracker logs. Existing stores stay in place.
- Compare observed cases against an independently pinned policy with `verify`.
  See missing evidence, conflicting results and failures separately.
- Include an existing local topic on request. Preserve its log, goals and rules,
  including checks on completed items. No store migration is needed.
- Reject extra arguments before writing. Checks use Bash pipefail when
  available and warn about pipelines on other shells.
- Require the owner's words with `--said` for artifacts they read. Block
  topic closure while unfinished items or ephemeral artifacts remain.
- Keep all live ephemeral artifacts in the queue. Confirm item notes and
  state changes with one line.
- Show active work by default. Use `show --all`, `show <topic> <n>` and
  `show <topic> --log` for detail. Generated tracker pages omit the log.
- Find topic names and superseded notes in search. Show loose entries
  and list the largest topics or entries first with `sweep --limit <n>`.

## [1.0.0] - 2026-12-19

A different tool under the same name. The SQLite maestro (0.131 and before)
was built for agents that needed a method handed to them: work items, a
review gate, session hooks, skills, recipes. This one keeps only the record:
artifacts of work as plain files, and a tracker for work that spans
sessions. There is no database, daemon, hook, skill or plugin. The README
gives the measurement behind the change.

Releases of this line are tagged without a `v` (`1.0.0`). The old
`maestro update` follows `v*` tags and never crosses over; moving is the
install line in the README, then `maestro migrate`.

### Added

- Artifacts: a markdown file, or a folder with `index.md`, whose header says
  what it is (`tracker`, `ref`, `brief`, `report`, `decision`,
  `prototype`, `investigation`), who reads it and what it serves.
  `maestro new` creates one; `done`, `promote` and `refresh` end it or
  keep it alive; `queue`, `show`, `search` and `sweep` are computed by
  scanning the files.
- Trackers: goals, rules, numbered items and a change log in an append-only
  `tracker.log`, rendered to `tracker.md`. `maestro check` runs a command at
  the checkout root and records its exit, commit and output; an item closes
  with a check that passed at the current commit, or with a statement.
- Two signals under an item: its check was never seen failing, or it failed
  and then passed at the same commit with nothing changed in the tree.
- `maestro overview`: one page of every store, built from the files.
- `maestro pack` and `unpack`: a tracker's items carried to a machine that
  does not have the store, and the answers applied back. `pack --to <name>`
  encrypts for a machine's key; `maestro key`, `open` and `seal` are the
  other half. `key new <name>` makes the one line a cloud environment needs.
- `maestro migrate`: an old store written out as read-only markdown under
  `.maestro/old/`, its open items of the last 30 days carried into a tracker,
  and what the old install wired in moved to the Trash. It prints what it
  would do unless `--apply`; the SQLite files are never touched.
- The owner's name: `MAESTRO_OWNER`, then one line in `~/maestro/owner`, then
  the login name.
- Windows and Linux: `scripts/install.ps1`, the suite on all three systems
  in CI, and ended artifacts in each system's own Trash (`~/.Trash`, the XDG
  home trash, the Recycle Bin; `MAESTRO_TRASH` names a folder instead).

### Changed

- `scripts/install.sh` is rewritten and is the whole install and update
  path: a checkout of the newest release in `~/.maestro/source` and a
  `maestro` command in `~/.local/bin`. An old install found there stays
  available as `maestro-legacy`.
- A checkout that still follows `main` with the old updater gets a notice
  and the install line instead of the old commands.

### Removed

- Everything of the SQLite maestro: `work`, `decision`, `topic`, `memory`,
  `hub`, `install`, `update`, `doctor`, the session hooks, the MCP server,
  the skills, the recipes, the plugin host. The changes made to it on
  `main` after 0.131.0 were never released and are not part of any version.

## [0.131.1] - 2026-12-19

The last release of the old line, on the branch `legacy-0.131`.

### Changed

- `maestro update` ends with a notice that maestro 1.0 exists and how to
  move to it. Nothing else changes, and nothing moves unless you run the
  install line yourself.

## [0.131.0] - 2026-12-01

A proof-grades release. A closed work item is labelled by what its close
recorded, a check can be stated when the work is added, and a reviewer
records a verdict per item. A label is derived from the stored facts (the
stated and the run command, their exit codes, the verdict), never from the
flag that was typed (d931).

### Added

- `maestro work add "<title>" --check "<command>"` runs the command once in
  the repository root and stores it with its exit code as the stated check.
  `maestro work done <id>` with neither `--check` nor `--proof` runs it
  again and closes the item when it exits 0. A stated check refuses nothing:
  one that already passes is stored, one that cannot run (exit 126 or 127)
  is dropped, and the item is added either way. A close by another check or
  by text stays allowed and is labelled as such.
- `maestro work verdict <id> pass|fail|partial "<evidence>"` records a
  reviewer's verdict on closed work. The item never reopens. A closed child
  that carries FAIL holds its parent open: a fail verdict until a newer
  verdict replaces it, a failed check until a pass verdict.
- `maestro work review [<base>..<head>]` lists the closed work that needs a
  verdict, with its acceptance and without the closer's proof text, and
  counts the work a check already graded. Without a range it prints at most
  the 20 newest items. The recipe `review` gives the reviewer this list and
  has it record one verdict per item.

### Changed

- `maestro work list --all`, `work show` and `topic show` label a closed
  item by how it closed. `[done]` becomes one of `[done, check: red then
  green]`, `[done, check: green before]`, `[done, check]`, `[done, check:
  not the stated one]`, `[done, check failed: exit N]`, `[done, text]`,
  `[done, text: the stated check was not run]`, `[done, text after a failed
  check]` or `[done, no proof]`, followed by `; reviewed PASS|FAIL|PARTIAL`
  when a verdict is recorded. Closes recorded by an earlier release get
  their label from the event log.
- The count line of `maestro work list` names how the hidden work closed:
  `N done not shown` becomes `N done (A by check, B with a failed check, C
  by text, D with no proof; E reviewed FAIL) not shown`, with empty buckets
  left out. A script that matches the older line needs the new shape.
- `maestro work show` of a parent prints `closes when every child is done or
  cancelled and no closed child carries FAIL`.
- The first line of the session brief names the flag:
  `maestro work add "<title>" [--check "<command>"]`. The brief gains no
  line.
- WORKFLOW.md, the recipe `review`, the skill `maestro-work`, README and the
  site name the stated check, `work verdict` and `work review`.

### Upgrade notes

- The `work` table gains eight nullable columns. They are added once, by the
  first command of this release that writes to a store, and filled from the
  event log; no row is removed and the store keeps its generation. Run
  `maestro update` so every session uses this release.
- An older maestro still reads and writes such a store, but a close it
  records carries none of the new facts: its label falls back to the proof
  kind, and `maestro work review` does not list it.
- `maestro work review <base>..<head>` ties a close to the range by the
  commit recorded at the close. When an amend or a rebase replaced that
  commit, the list reports the close as one it cannot place. It does not
  list an item closed before the range's first commit on a branch rebased
  since, nor an item of a branch that was squashed, reset and recommitted,
  or rebased with reset author dates onto a base that moved after the
  close; the holder names such an item to the reviewer.

## [0.130.0] - 2026-11-30

### Removed

- The desktop app under `apps/desktop`. It was a demo; the repository now
  ships the CLI and the site only. CI drops the `desktop` and `desktop-rust`
  jobs and runs `verify` and `site`.

### Changed

- `maestro topic show` of a closed topic that has no stored DECISIONS.md
  prints the DECISIONS.md in the topic folder when one is there. A topic
  closed before 0.129.0 was rebuilt without that snapshot, and its file was
  only listed by name.

## [0.129.0] - 2026-11-30

A domain-model release. Maestro keeps four records, work, decision, topic and
memory, each with its state in one column, and one word per thing: work item,
recipe, the Hub. Records that served removed layers are retired and their
verbs answer RETIRED with what replaces them. The store is rebuilt into a new
file by `maestro update` alone; the older file is left as the archive and is
never written again (d925, d926, d927, d928, d929, d930).

### Removed

- Lessons, the glossary, imported legacy records, the attention scan, prompt
  recording and work blockers. `maestro lesson`, `term list|show`,
  `legacy show`, `attention`, `work block|unblock` and
  `work add --blocked-by` answer RETIRED; their rows stay in the older store
  file.
- The start step and the active state. `maestro work start` and
  `work add --start` answer RETIRED: an open item is worked on directly.
- Work kinds (`work add --kind`), `work done --evidence`, `--claim` and
  `--candidate`, and `decision draft --needs-owner`.
- The bundle record and `maestro handoff`. `maestro bundle` answers RETIRED
  and names the `topic` verb that replaces each subverb. NOTES.md is a free
  file in the topic folder that nothing renders.
- `maestro room`; `maestro hub forget <path>` replaces `room forget`.
- The event-log surface of `search`.

### Added

- `maestro topic open|check|close|show`. SPEC.md and VERIFY.md live in the
  topic folder `.maestro/topic/<slug>`. Closing a topic, or closing its last
  linked work item, stores SPEC.md, VERIFY.md, NOTES.md and DECISIONS.md in
  the store, and `topic show` of a closed topic prints the stored text.
- `maestro work note <id> --state "<text>" --next "<text>" [--avoid "<text>"]`
  writes a checkpoint as separate inputs, `--failed` records an attempt that
  did not work, and `--authority` (also on `work add`) records what the
  owner allows. `work show` prints acceptance, authority, checkpoint and the
  two close forms.
- `maestro work done <id> --proof "<text>"` closes with text when no command
  can show the result.
- `maestro decision list --state <state>`, and `decision show hub:<id>` and
  `work show hub:<id>` to read a Hub record from a repository.
- `maestro doctor` reports an archive that changed after the rebuild,
  registered repositories whose store is not rebuilt, and instruction files
  that still name a retired verb.

### Changed

- The store file is `.maestro/store.db`. A command that opens a store
  written by an older release refuses with STORE_NEEDS_UPDATE and names
  `maestro update`. `version`, help, `uninstall`, the hooks and
  `mcp serve` still answer there, and the SessionStart hook prints the fix.
  `maestro install` installs the runtime, then refuses. `maestro update`
  rebuilds the store of the current repository and of the Hub.
- A check that exits non-zero leaves the work open and records a failed
  note; the third failed note on one item adds "stop and report to the owner
  before another attempt". A text close after a failed check is stamped in
  `work show` and `work list`. This reverses the observe mode of d883 (d926).
- Work has the states open, done and cancelled. A decision is waiting,
  locked, superseded or withdrawn; `decision draft` creates a waiting one.
- The session brief names the whole lifecycle (add, show, done with
  `--check` or `--proof`), prints the next step of up to three open work
  items whose checkpoint has one, newest first, and up to three decisions
  that wait on the owner. `maestro brief` lists the waiting decisions of
  every registered repository.
- `search` covers work, work notes, decisions and active memory. A memory
  fact carries its project, and a retracted fact stays in the store.
- The plugin `policy-card-budget` is `policy-work-budget`; a configuration
  that names the old plugin keeps working.
- The skill `maestro-bundle` is `maestro-topic`. Install and update remove
  the old installed skill.
- WORKFLOW.md, the recipes, the skills, README and the site teach this
  model. No rule, section or recipe was removed; record depth replaces the
  tier names, and the review order keys on a topic's VERIFY.md.
- The desktop pill and panel read the new work and decision JSON.

### Upgrade notes

- Run `maestro update` in each repository. It rebuilds that repository's
  store and the Hub's; a registered repository that is not rebuilt yet is
  named by `maestro doctor`. A rebuilt Hub store keeps the permission bits
  of the older file.
- The older file `.maestro/maestro.db` keeps every table and row. To go
  back, move `store.db` away and reinstall the older release. An older
  binary can still write the older file; those writes are not in the rebuilt
  store, and `maestro doctor` reports them.
- Not carried into the rebuilt store: lessons, terms, legacy records,
  attention rows, prompts, blockers, work kinds, the needs-owner flag,
  review dates, rulings the removed slp plugin stored, and event-log rows
  outside the work, decision, bundle and memory families.
- A decision left as a plain draft becomes waiting and appears in the brief
  until it is locked or withdrawn.
- A checkpoint written as one line before the rebuild has no next step, so
  the brief does not print it; `work show` still does.
- A consumer of `work show --json`, `work list --json`,
  `decision show --json` or `brief --json` reads the new envelopes: no
  `kind`, `blockers`, `evidence`, `reviewAt` or `needsOwner`; `proof`,
  `proofKind`, `authority` and `checkpoint` on work.

## [0.128.0] - 2026-11-29

A context-density release. The memory index every session loads carries user,
feedback and reference facts only; the team layer and the session and lease
mechanism are removed; and `work start`, `topic list` and `handoff` return
what an agent needs next instead of everything they know. Stored data stays
readable: no table is dropped and no row is removed (d921, d922, d923, d924).

### Removed

- The `slp` plugin with its Herdr runtime, seat files and the `slp` recipe.
  `maestro team`, `slp`, `decide`, `status` and `work take|return|accept`
  answer UNKNOWN_VERB. A ruling the plugin stored stays readable through
  `decision show` and `search`, and new ids stay above the old ones (d922).
- Sessions and the work lease. No command needs or prints a session id, the
  event log records no actor, and `maestro work release` and `work reclaim`
  are gone. Nothing in the store keeps two agents off one card (d922, d923).
- The bundle resume gate: `maestro bundle open <id>` on an existing bundle
  answers DUPLICATE and names `maestro bundle show <id>`.
- The Supervisor text, `shellrc` and `SLP.md` in the Hub scaffold.

### Added

- `maestro memory kind <fact> <kind>` changes a fact's kind and re-renders the
  index. A kind set this way survives a later ingest of the same fact.
- `maestro memory list --stale` lists active facts that name, in a code span,
  a `maestro` verb this binary does not register. It is an audit list: it
  withholds nothing and writes nothing (d924).
- `references/writer.md` in the `maestro-work` skill: the lanes, the handback
  packet, the writing rules and the red flags a writing sub-agent needs, in a
  file half the size of the skill.

### Changed

- The rendered index (`~/maestro/MEMORY.md`) lists user, feedback and
  reference facts in lines of at most 140 characters and counts project facts
  in one closing line. Project facts stay reachable through `memory show` and
  `search`, and the session brief names the current repository's eight newest
  ones. `memory ingest` and `memory render` print the index size and one
  advisory line past 14,336 bytes; nothing is refused (d921).
- `maestro work start <id>` marks a card active with no holder and prints its
  acceptance, its three newest locked decisions with a count of the rest, its
  open children, the latest checkpoint's `next:` and the close command, in at
  most 1,200 bytes for any script. A second start on an active card writes
  nothing. `work done` closes an open or an active card, and `work list`
  prints each active card's last-event age (d923).
- A check-only close (`work done <id> --check "<command>"`) writes the command
  on one line, capped at 160 bytes, and its exit code into the evidence, so
  `search` and `handoff` show it. The command line is copied into NOTES.md by
  `handoff`, so it must hold no secret.
- `maestro topic list` prints one line per topic with its file count; the
  JSON form carries `fileCount` in place of the `files` array.
- `maestro handoff` refreshes the sections it rendered on every run and keeps
  a section a person edited. Authority is filled from the newest `grant:`
  note. To hand a section back, replace its body with the placeholder.
- The session brief, the hook output and the MCP instructions print no held
  work, no peers, no LESSONS_PENDING packet and no buffer-fact count. They
  name the `next:` of the three most recently checkpointed active cards.
  `maestro doctor` prints the lesson and buffer lines, also when it exits
  with issues.
- One rule, one place. The delegation rules and the commit grant live in
  `~/maestro/WORKFLOW.md` and the five-runs measurement rule in
  `PRINCIPLES.md`; the recipes cite them. The brief, WORKFLOW.md, the skills,
  README and the site agree that a session change alone earns no bundle, that
  a finding is never a new card, that three failures is the stop threshold,
  and that a checkpoint note with `state:`, `next:` and `avoid:` lines is
  what `handoff` renders.
- Testing discipline in `~/maestro/WORKFLOW.md`: a fix is proven by its
  reproduction before and after, and a small behavior change by one run of the
  product; either leaves a permanent test only for a stated reason.
- Search snippets and the `work start` lines are capped in UTF-8 bytes at a
  code-point boundary.
- Every shipped skill was reviewed against the tree; the next review is due
  2027-02-28.

### Fixed

- `search` printed the session id an older release stored with a prompt.
- The read-only help footer and the `policy-card-budget` description named
  sessions and leases the binary no longer has.

### Upgrade notes

- `maestro install`, `update` and `uninstall` remove the seat directories,
  the seat token and the slp files an earlier release wrote under
  `~/.maestro` and the Hub room, and print what they left for the owner. They
  refuse to delete inside a symlinked seat root or room.
- A repository wired by 0.127 keeps working: its hook file runs against this
  binary. Re-run `maestro install` there to get the shorter hook.
- A store written by 0.127 keeps its `sessions` rows and its `held_by` and
  `reclaim_*` columns untouched. A store this release creates has no
  `sessions` table, so 0.127 run with `MAESTRO_READ_ONLY=1` cannot read it; a
  writable 0.127 command recreates the table.
- A consumer of `maestro topic list --json` reads `fileCount`, not `files`.

## [0.127.0] - 2026-11-25

A debloat release. The command line loses the features the usage data showed
nobody called, and stored data stays readable: no table is dropped and no row
is removed (d876). A new store no longer creates the tables of a removed
feature.

### Removed

- The graph engine: `maestro graph`, the shipped graphs and the
  `maestro-graph` skill (d886).
- `maestro dispatch` and `maestro handback`, `policy-dispatch` and council
  sealing (d885). `work show` no longer lists the dispatches stored for a card.
- `maestro import rust`; imported cards stay readable through
  `maestro legacy show` and `maestro search` (d887).
- External plugins: `maestro plugin new|add|remove|trust|untrust`.
  `plugin list|enable|disable` remain for the built-in plugins (d888).
- `maestro bundle import|pause|resume|save`, `maestro prompt list`,
  `maestro trace`, `maestro term add` (d889, d909, d910).
- `maestro lesson render` and the lesson improver pipeline. The lesson ledger
  stays: `lesson file|list|show|process` (d890).
- `maestro ready` and `maestro status` in the core; `maestro work list` is the
  orientation verb (d896).
- `--atomic-reason` on `work add|start|done` and the parentless-start check.
  A parent with open write-like children still cannot be started or closed
  (d880).
- `--review-at` on decisions and the attention flags `--stale`,
  `--decision-stale`, `--dispatch-stale`. Attention raises three kinds:
  `HUMAN_DECISION_REQUIRED`, `LESSONS_PENDING`, `REPEATED_FAILURE`
  (d882, d892).
- The MCP tools `maestro_run` and `maestro_find`; `maestro mcp serve` delivers
  the session brief only (d891).
- The policies `policy-tdd`, `policy-layer`, `policy-witness`, `policy-qa`,
  `policy-research` and `policy-lifecycle` (d902). A config that still names
  one loads quietly.
- The recipes `architect`, `arena`, `audit`, `benchmark-checklist`,
  `conflict-handoff`, `design`, `fan-out`, `how`, `learning`, `ship`,
  `technical-writing`, `unslop` and `why` (d916), and the `maestro-improve`
  skill (d917).
- Every sub-agent profile. `maestro install` removes the `maestro-*` agent
  files an earlier install wrote into `~/.claude/agents` and `~/.codex/agents`;
  a hand-written file is left alone. Delegation uses the harness's own agent
  types with a written brief and the model named in the call (d906).
- In the team layer (SLP): the Team Supervisor seat, the supervised shape and
  its stop grants, `--lead-only`, `--supervisor-model`, `--profile` and
  `--peer-profile`; provisional rulings, `maestro decision confirm` and
  `maestro owner`; the orphan auto-stop and `maestro slp event`; the Observer
  seat, the dialog and repeat stall kinds, and the compatibility code for
  retired verbs and pack version 2 (d897, d898, d899).

### Added

- `maestro work add "<title>" --start` creates a card and claims it for the
  calling session in one command (d919).
- `maestro work done <id> --check "<command>"` runs the command and records it
  with its exit code, duration, commit and whether the tree was clean. It
  starts in observe mode: a failing check is recorded and the card still
  closes. A close with `--evidence` text alone is recorded as text (d883).
- `maestro decision add "<text>" --rationale "<why>" --work <id>` records and
  locks a decision in one command. `decision draft` and `decision lock` remain
  for a draft that waits on the owner (d884).
- The `review` recipe and a root `REVIEW.md`: one reviewer over a frozen diff,
  in rounds, with a reliability checklist (d904, d918).
- For contributors: `bun scripts/test-shards.ts` runs the suite in parallel
  file shards (d877); `bun scripts/differential.ts` compares the tree with the
  previous release over a command corpus and re-reads stores built by it,
  with every accepted difference listed in
  `tests/differential/approved-changes.txt` (d913-d915); property tests over
  random two-session command sequences (d905); `bun scripts/usage-count.ts`
  counts verb, recipe and skill calls in local transcripts (d912).

### Changed

- The team layer (`team`, `slp`, `decide`, `status`, `work take|return|accept`,
  `work add --to`) is a built-in plugin named `slp` that is off by default:
  `maestro plugin enable slp`. With it off those verbs are refused with the
  enable command, `maestro install` links no Herdr plugin, writes no seat
  files and removes the Herdr link and the seat launch files an earlier
  install wrote, and a new store gets no SLP tables. A stored SLP ruling stays readable through `decision show`.
  `maestro team start` enables the plugin in the project it starts a team for
  (d878, d879).
- A team has one shape: the Hub reviews one Lead, and the Lead hands work to
  Peers. Wakes about a Lead go to the Hub (d898).
- `maestro work list` prints open and active cards with their holder, blockers
  and gates, then one count line for done and cancelled cards; `--all` and
  `--parent <id>` reach the rest. `maestro decision list` prints the twenty
  most recent and the total; `--all` and `--work <id>` reach the rest
  (d893, d896).
- `maestro bundle list` prints active bundles, most recently updated first. A
  bundle archives itself when `work done` closes the last open card linked to
  it, and reports VERIFY rows that have no result (d895).
- `maestro bundle check` fails only when a SPEC unit has no VERIFY row, and
  with `--final` when a row has no result (d903).
- Card and decision ids come from one counter per prefix, shared by the plain
  ledgers and the SLP ledgers (d894).
- The session brief is short and reaches one harness process once, whether the
  hook or the MCP transport speaks first. `~/maestro/WORKFLOW.md` is rewritten:
  playbooks are guidance to read when one fits, and the order to copy a
  playbook's steps into the plan list is gone (d911).
- `maestro-council` is a short procedure run by hand with ordinary sub-agents
  (d917).
- Testing discipline in `~/maestro/WORKFLOW.md` adds rules for a unit test
  written after the code, for listing failure modes before an isolated test,
  for edits to existing tests as their own review item, and for quarantining
  a flaky test.
- The desktop pill reads `work list` instead of the removed `status` and
  `ready`.

### Fixed

- The search index was rebuilt on every invocation; rows are now indexed when
  they are written.
- A session whose process id had been reused by another process kept showing
  as live.
- `--help` after a verb's arguments printed the top-level help.
- `maestro install` printed `herdr plugin:` twice when Herdr was not
  running.

## [0.126.0] - 2026-10-17

### Added

- pstack's task-type playbooks are maestro's main workflow (d857, d858):
  `~/maestro/WORKFLOW.md` Routing is a table from task type to a recipe
  (investigation, bug-fix, feature, refactoring, prototype, perf-issue,
  hillclimb, forensics, eval, authoring-a-skill, visual-parity,
  multi-phase-plan, opening-a-pr, babysit, shipping, unattended,
  figure-it-out), and the agent copies the matched steps into its plan list
  with `skip: <reason>` for a step it drops (d862). Method recipes the
  playbooks call: how, why, architect, arena, fan-out, unslop,
  technical-writing, benchmark-checklist, no-comments.
- `~/maestro/PRINCIPLES.md`: pstack's 24 principles beside ANTI_PATTERN.md;
  a reply closes by naming the principles that changed a decision (d867).
- Subagent profiles `delegate`, `comment-sicko`, `explorer`, `explainer`,
  `investigator`, `arena-runner`, `arena-judge`, `fan-out-worker`,
  `reviewer-structure` and `reviewer-correctness-codex` (d868).
- `policy-auto-pr`, disabled by default: enabling it is the repository's
  delivery grant, so the deliver step commits, pushes the branch and opens
  a PR; merge, tag and release stay the owner's (d859).
- `maestro bundle check <id> [--final]` lints SPEC `## Units` and the
  per-unit VERIFY rows (d866).
- THIRD_PARTY.md carries pstack's MIT notice (Lauren Tan).
- `maestro topic path <slug>` and `maestro topic list`: files an agent
  produces while discussing a topic (demos, reports, notes, captures) go in a
  git-ignored `.maestro/topic/<slug>`.

- Recipe `verification-skill`, adopted from pstack's create-verification-skill
  (poteto): build or maintain a repository's `verify-<repo>` skill (launch,
  doctor, drive the user path, capture action, state and side effects, clean
  up without deleting proof, feature map updated in the same change). It
  counts only after one full run. The `work` recipe and maestro-verify point
  to it as the route to the `live` and `journey` layers.
- `policy-layer`, opt-in like the other prefixed gates: `work done` on
  write-like work needs proof tagged with the layer it reached
  (`(source)` .. `(journey)`) and the next layer named `NOT TESTED` or `n/a`,
  so "tests pass" no longer closes work that never ran.
- Testing discipline gains pstack's falsifier: a test that still passes when
  every import returns `undefined` checks nothing; rewrite or delete it.

### Changed

- Inside a playbook the main chat never writes code: a `delegate` subagent
  writes and the holder reviews every diff (d860). SLP seats delegate the
  same way, the Lead and Peer seats keep Agent, Task, Workflow and
  TodoWrite, and install retires the PreToolUse hook that denied sub-agents
  to a dispatch holder (d861, d875).
- Reversible external actions proceed without asking; irreversible ones
  wait for the user (d865). An autonomous run fixes only what blocks its
  goal (d864).
- The review gate takes an `intent`, gives every finding a severity, adds a
  Codex correctness reviewer and a structure reviewer at tier full, keeps an
  unconfirmed security or correctness finding as Consider, and fails while
  an Act on finding is neither fixed nor justified (d869, d870, d871).
- maestro-improve gains a session-harvest intake and builds a mechanizable
  lesson in the same pass (d872); maestro-coach drops its end-of-session
  check (d873).
- The SessionStart brief routes by playbook.

### Removed

- Skills `maestro-diagnose` and `maestro-explore`, and the generic `work`
  recipe: the playbooks carry their rules (d863). maestro-work keeps the
  dispatch envelope, handback, record and writing rules.

### Fixed

- `maestro install` keeps a repository's existing policy choices and only adds
  missing defaults; it used to reset every enabled gate on reinstall.
- `maestro update` no longer stops with `INVALID_PROFILE` when a profile
  shadow still lists `maestro-explore` or `maestro-diagnose`; install skips
  the retired skill names.

## [0.125.0] - 2026-09-28

### Added

- SLP doctrine from the article the owner adopted on 2026-09-28
  (https://vhlam.com/article/agent-orchestration-multi-agent-slp): a seat
  that can show its item rests on a false premise records the premise, the
  evidence and what the item would become as a `--blocked` note before it
  builds, and a doubt it cannot back is a plain note; the right to object is
  not a duty. The receiving seat rules either way with `maestro decide --work`
  (changing the plan needs evidence, keeping it needs a reason). A ruling that
  only relaxes a constraint or replaces a chosen design is continued under;
  when the goal or acceptance falls, the item closes with `work accept
  --outcome cancelled` and new work opens; a ruling that changes another
  item's premise is recorded on that item too (project d856).
- An objective tells the goal (owner's words or a store-qualified decision
  id), each binding constraint with its source, and any chosen design apart,
  and a Peer may question an unsourced constraint or a chosen design with
  evidence. `ANTI_PATTERN.md` gains an eighth entry, parachute, and pre-solve
  names the fixed review brief.
- A return names the commit or diff its evidence was taken on, and a reviewer
  accepts only evidence taken on the state it accepts.
- The improver skill: the smallest edit may be a deletion, and a mechanism is
  judged by the outcomes it changed, not by how often it ran.
- The Hub's `maestro status` lists every escalation waiting on it as
  `blocked for the Hub: <team-id>:<id> <note>` with the command that answers
  it, until a Hub ruling on that item lands (JSON: `hubBlocked`).
- A seat's model is a launch-time choice: `team start --lead-model`,
  `--peer-model`, `--supervisor-model` and `work add --to --model` ride the
  launch line; a reused Peer pane refuses `--model` (room d128).
- A Lead's `work add` with no `--to` opens its own item (room d118).
- The question-back seat: a read-only `questioner` profile composed as
  `peer-questioner`, the design-bundle signal to the seat above, and `decide
  --work` as a waking operation (room d152-d154).
- The Peer reads its own block of the pinned pack with no seat name in it
  (room d134).
- `ANTI_PATTERN.md` ships beside `SLP.md` and `WORKFLOW.md` (room d138).
- Per-pane compaction count, recorded on `SessionStart source=compact` and
  read back in status and nudge evidence (room d137, d140).
- Lesson candidates: a rework grant or a `--replaces` decision with `--work`
  marks the item, and the pending-lessons headline names the count, the
  oldest id and an improver generation as the next step (room d129).
- `mbrief` in the room shellrc sends a brief without shell evaluation (room
  lessons l15, l26).
- The Hub reads a stopped generation's work, records a plain note that wakes
  a lead-only Lead, sees registered projects' pending lessons, and reads both
  decision spaces labelled (w734, w736).
- `scripts/shape.ts` and the interface snapshot gate (help, schema, resource
  bytes, pack markers, error codes, exported names).
- An away Hub ruling with no work item may be `--provisional` (w736 F2).

### Changed

- Room doctrine from lessons l3-l9 and l12-l26: evidence rules in the room's
  `IDENTITY.md`, monitors that prove their own liveness, affirmative safety
  clauses, dischargeable acceptance clauses, falsifying an evidence command
  before believing its negative, the SPEC shipping the artifact a locked
  decision rests on, and a clipped objective naming its size and the command
  that prints it whole.
- The Team Supervisor's forbidden verbs are named one by one (room lesson
  l11); the lead-only shape, the blocked ladder and the owner verbs are
  documented (room d117, d118).
- The Herdr client speaks protocol 22 (Herdr 0.9.0).
- One HR protocol for owned work: work that writes files, returns or is
  accepted runs in a Herdr pane; a harness sub-agent only scouts read-only
  (room d135).
- While a generation is RUNNING, the drift line names the generation boundary
  instead of `maestro update` (w736 F6).

### Fixed

- A role acknowledgement that a narrow pane hard-wrapped inside a token
  ("chal" / "lenge=...") is accepted; whitespace is ignored and every other
  byte stays exact. Found live at a 40-column pane.
- A dialog in a pane that holds no active item is recorded on that seat's own
  latest item, not on the team card another seat holds, so the nudge and the
  supervisor copy name the right seat.
- `ROLE_ACKNOWLEDGEMENT_MISMATCH` names the last pane line; team stop judges
  the runtime directory by its contents (the w722 flake); `work add` refuses
  `--model` and `--fresh` outside SLP; `bundle open --work` accepts an SLP
  work id; a work id held by both the room and a team is refused rather than
  answered by one.

### Verification notes

- Live SLP journeys on `~/Code/slp-v2-lab`, generations 26-30, all seats on
  Claude Opus in Herdr 0.9.0: the premise objection from a Lead and from a
  Peer, the Team Supervisor's ruling and escalation, Hub rulings that relax a
  constraint (continued) and that drop the goal (cancelled), a ruling relayed
  to a Peer's item, returns naming their commit, and a clean confirmation run
  (g30) after the four fixes above.
- The Hub rulings made in those journeys (room d162-d164) are provisional,
  lab-only, and wait on the owner.
- Full suite on the release tree at ec0e0604: 80 files, 765 tests, 764 pass,
  1 skip, 0 fail; `tsc` clean; the A1/A2/A3 anti-goal greps clean.

## [0.124.0] - 2026-09-16

### Added

- `maestro work note --owner` records an owner walk-in typed into a seat's
  pane: `maestro work note <id> "owner asked: <what>" --owner`. The flag is
  provenance stored on the note, shown by `maestro status <work-id>` as
  `note [owner]`, exclusive with `--blocked` and `--rework`, and pushed one
  seat up as `[from <role>][<work-id> OWNER]` through the same path a
  `--blocked` note takes (Peer to Lead, Lead to Team Supervisor or, in a
  lead-only generation, to the Hub). It never sets the blocked flag and never
  stalls the item (room d123).
- Owner presence: the room store holds one declared presence, here or away.
  `maestro owner here|away` records it and `maestro owner` prints it, Hub-only
  and `ROLE_FORBIDDEN` elsewhere, with no expiry and nothing inferring it. The
  Hub prompt hook line and `maestro status` from the room open with
  "owner: here" or "owner: away; N provisional decisions waiting" (room d124).
- Provisional rulings: `maestro decide --provisional`, Hub-only and requiring
  `--work`, records an away ruling that the room's `maestro status` lists (id,
  work, choice) until `maestro decision confirm <id>`, a new Hub-only verb, or
  a decision that `--replaces` it clears the flag. `maestro status
  <decision-id>` prints "provisional: yes" while it stands. No timer, no
  window (room d125).
- The Hub Supervisor runs the normal stop of a lead-only generation:
  `maestro team stop <team-id> --reason "<closing report>"` from `~/maestro`
  commits the same phases and the same STOPPED record a Team Supervisor's stop
  does, is still refused on unfinished work, and the `--reason` help text says
  so (room d117).
- Doctrine in the shipped `SLP.md` and in the lead, team-supervisor and peer
  profiles: a `--blocked` fork climbs one seat at a time and every seat
  filters; the Team Supervisor is the owner's embodiment in its team and asks
  the Hub only when it cannot resolve a fork; the Hub decides what it may and
  puts to the owner only what is hers, taking the Team Supervisor's part in a
  lead-only generation; plus the owner walk-in, presence, and provisional
  rulings. `slp:version=3`, the marker lines, and the nine-operation surface
  are unchanged: `maestro owner` and `maestro decision confirm` are Hub-room
  verbs, not SLP operations (room d122-d126).

### Fixed

- `maestro work add` refuses `--mode` with `INVALID_OPTION` on the team path
  and on the Hub path: items carry no collaboration tag, and presence alone
  decides who answers an owner-scope fork (room d126).
- `runtime.stop` tolerates a workspace that Herdr closes on its own after the
  last seat tab closes: a `workspace_not_found` confirmed by `workspace.list`
  is a finished teardown, not a failure between dead panes and a RUNNING
  store, so a lead-only team's stop commits STOPPED on the first call. The
  fake Herdr now answers `tab.list` and `pane.list` on a missing workspace
  with `workspace_not_found`, as the live server does.
- The lead-only doctrine text landed: the shared contract names both
  generation shapes, the Hub Supervisor section carries its lead-only reach,
  and the Lead profile makes self-work the default with Peers opened the way a
  harness opens a sub-agent (room d117, d118).

### Verification notes

- Full suite on the release tree: 75 files, 697 tests, 694 pass, 1 skip, 2
  pre-existing failures (recipe command-prefix lint, room installer OWNER.md
  wiring); `tsc` clean; the A1/A2/A3 anti-goal greps clean.
- The OWNER push and the provisional flow were exercised against the fake
  Herdr only, not against a live team. In a lead-only generation the Lead
  still cannot self-assign work (`work add` requires `--to <peer>`), so room
  d118 has no mechanism there yet (room d127).

## [0.123.0] - 2026-09-16

### Added

- `maestro team start --lead-only` opens one Lead pane and the runtime pane
  and no Team Supervisor. The shape is pinned in the generation's
  configuration; the Hub Supervisor reviews the Lead's returned work from
  `~/maestro` through the same transition code a Team Supervisor uses, and
  the Peer boundary is unchanged (room d117, d118).
- Orphan auto-close: a RUNNING generation whose Lead and Team Supervisor panes
  are both gone from a successful `agent.list` is stopped by maestro itself
  from the Herdr events hook, its unfinished work abandoned the way an
  emergency stop already does; `maestro status` flags a report-only
  `ORPHANED?` verdict when Herdr cannot be reached (d869-d875).

### Fixed

- The live Herdr test journey no longer reaches the owner's daemon from a team
  pane: it requires `MAESTRO_HERDR_TRUSTED_PROJECT` alongside `HERDR_ENV`,
  `withHerdrFixture` throws instead of silently falling back, the fixture home
  is applied after caller overrides so `herdrSocketPath` never resolves to the
  live socket, and the journey records its team id before the stderr envelope
  assertion so its cleanup stop is reachable (d876).
- `agentList` throws on a successful Herdr answer whose `agents` field is
  missing or not an array instead of coercing it to an empty list, which the
  orphan detector would have read as a dead team.
- A lead-only generation, which records no Team Supervisor seat, is now
  eligible for orphan detection instead of being skipped.

### Verification notes

- Full suite on the release tree: 74 files, 682 pass, 1 skip, 2 pre-existing
  failures (recipe command-prefix lint, room installer OWNER.md wiring);
  `tsc` clean. The leak gate was reproduced from a Team Supervisor pane and
  from the Hub pane: the live journey skips and no team workspace appears.
- The RETURNED push to a live Hub in a lead-only team was not exercised on a
  real team.

## [0.122.0] - 2026-09-15

### Changed

- Non-SLP workflow rules now share one canonical WORKFLOW.md: reconnaissance
  before tier selection, risk-based record depth, durable authorization across
  sessions, material decisions only, and completion separate from delivery.
- Verification remains required without mandatory test generation. Reuse
  existing checks, justify new tests by uncovered behavior, and stop when
  acceptance and in-scope risks have sufficient evidence.
- Repeated failures trigger evidence-based diagnosis rather than automatic
  redesign; equivalent verification commands may be repaired without weakening
  acceptance. Work checkpoints preserve continuation across context resets.

### Added

- Explicit force-release of a live work lease, SLP decision readback, and
  frontmatter-only seat profile shadows.

### Fixed

- Claude hooks resolve from the project directory instead of the caller cwd.
- SLP initial OPEN delivery, pre-pane store compatibility, unsupported work-add
  flag validation, stall reporting, DONE explanations, and profile refusal guidance.
- Update output distinguishes source drift from the unpublished commit count.

### Verification notes

- Workflow checks, installation readback in an isolated HOME, type-checking,
  and architectural gates passed during implementation. Two pre-existing suite
  failures remain: recipe command-prefix lint and room hook command expectations.
- Live SLP agent behavior was not re-verified for this release.

## [0.121.0] - 2026-09-06

Every Claude seat launches under its own `CLAUDE_CONFIG_DIR` rendered by
`maestro install`: its own settings, skill allowlist and deny list, one
`claude setup-token` token handed to `maestro install --seat-token`, and no
sight of the owner's `~/.claude`. Proven live on a lab team; the seat profile
keys that reach env, hooks or the filesystem are owner-only.

Every Claude seat now launches under its own `CLAUDE_CONFIG_DIR` rendered by
`maestro install`, with its own settings, skill allowlist and deny list, the
way seatworks-starter isolates its seats; auth is one `claude setup-token`
token handed to `maestro install --seat-token`.

### Added

- Seat config dirs (d845, d849, w677): `maestro install` renders
  `~/.maestro/claude/<seat>/` for `lead`, `peer` and `team-supervisor`, each
  with `agents/` (the seat's Claude render; every `peer-<name>` render in the
  peer dir), `settings.json` (the Maestro base merged with the profile's
  `settings:` overlay, 0600, the Herdr SessionStart hook carried from the
  user settings, no `cleanupPeriodDays`), `skills/` symlinks, `projects` and
  `plugins` symlinks to `~/.claude`, and a `.claude.json` written once. Bare
  node and council profiles keep rendering into `~/.claude/agents` for the
  subagent executor. `team start` and `work add --to` create a Claude seat
  pane with `CLAUDE_CONFIG_DIR=<dir>` through `tab.create env`, close and
  recreate a matching-label tab found at a shell prompt, and leave Codex
  panes unchanged (d850). `maestro uninstall` removes `~/.maestro/claude/`.
- `maestro install --seat-token` (d846): reads one `claude setup-token` token
  from stdin, stores it at `~/.maestro/claude/oauth-token` (0600) and renders
  it into every seat settings `env` as `CLAUDE_CODE_OAUTH_TOKEN`; the token
  never appears in install output. Without it install warns, `maestro doctor`
  reports `seat token: missing`, and `team start` or `work add --to` refuse
  `SEAT_TOKEN_MISSING` for a Claude seat before any pane opens.
- Profile keys `skills:` (d848) and `settings:` (d849): a seat dir's `skills/`
  is the union of `skills:` across every profile rendered into it, resolved
  in `~/maestro/skills` then `~/.claude/skills`, an unknown name refused
  naming the profile; `settings:` is a Claude seat overlay where `null`
  removes a key. Shipped defaults: lead `maestro-work, maestro-design,
  maestro-council, maestro-graph, maestro-explore, maestro-diagnose`; peer
  `maestro-work, maestro-explore, maestro-diagnose, maestro-verify`;
  team-supervisor `maestro-work`.

### Changed

- Seat deny lists (d847): the shipped seats disallow `Agent`, `Task`,
  `Workflow`, `SlashCommand`, `WebSearch`, `TodoWrite`, `EnterPlanMode`,
  `ExitPlanMode`, `AskUserQuestion`, `Bash(claude:*)` and
  `Bash(npx claude:*)`; the Lead adds `LSP`; the Peer adds `Bash(herdr:*)`.
  Every composed `peer-<name>` render carries the Peer list as well (d851).
- Peer hand prompts (d847): the shipped SLP.md shared contract, the shipped
  `peer.md` and the `slp` recipe no longer tell a Peer to prompt other panes
  by hand; a Peer reaches the Lead and other Peers through recorded work
  notes and returns, which Maestro pushes for it. The Lead and the Team
  Supervisor keep the hand-typed ask.

### Fixed

- A seat no longer loads the owner's `~/.claude/CLAUDE.md` (d852): the home
  directory is an ancestor of every project under it, so that file matched
  the project-scope pattern and loaded regardless of `CLAUDE_CONFIG_DIR`,
  raising the external-imports dialog for its `@` imports. The seat settings
  base now carries `claudeMdExcludes` for `<home>/.claude/CLAUDE.md` and
  `<home>/.claude/rules/**` as absolute paths.
- A fresh seat no longer blocks on the workspace trust dialog (d853): before
  a Claude seat pane opens, `team start` and `work add --to` record the
  project as trusted (`projects[<project>].hasTrustDialogAccepted`) in that
  seat's `.claude.json` when it is not already there, keeping every other key
  and seeding nothing else; a Codex seat is unchanged.
- A Claude seat keeps its Bash tool (d854): Claude Code treats a `Bash(...)`
  pattern in agent-frontmatter `disallowedTools` as removing the whole tool,
  so the live Lead had no Bash at all. `maestro install` now renders every
  `Bash(...)` entry of a seat's `disallowed_tools` into that seat's
  `settings.json` `permissions.deny` (the union across the profiles rendered
  into the dir, unioned with any `settings:` overlay deny) and keeps only
  bare tool names on the agent line; the Codex render is unchanged.
- Seat profile keys that reach env, hooks or the filesystem are owner-only
  (d855): a `<project>/.maestro/profiles` profile with `settings:` or
  `skills:` fails install naming the file and the owner dirs; a skill name
  must be a plain directory name and its resolved target must stay under
  `~/maestro/skills` or `~/.claude/skills`; the shipped seat `Bash(...)`
  patterns are a floor a shadow can widen but never narrow.
- Seat secret files are private from creation (d855): the token file, every
  seat `settings.json` and `.claude.json` are written 0600 and the seat dirs
  made 0700 whatever the umask, a pre-existing seat `.claude.json` is
  brought to 0600 on install, the trust seed lands through a 0600 temp file
  renamed over `.claude.json`, and an unknown-flag error such as a mistyped
  `--seat-token=<value>` no longer echoes the value.
- `maestro install --seat-token <token>` (the space form) no longer echoes the
  token (d855): a positional that follows a flag taking no value fails
  `UNKNOWN_ARGUMENT` naming the flag and the help command instead of the
  value, in both the message and the error fields.

## [0.120.0] - 2026-09-05

`maestro work add --to <peer> --fresh` reuses a Peer pane with a fresh harness
context, proven by a new harness session before the READY challenge and the
OPEN push. The prompt audit re-baselines the seat profiles, graph briefs,
brief lines and MCP tool descriptions for Claude Opus 5, Sonnet 5 and Fable 5.1.

### Added

- `maestro work add --to <peer> --fresh` reuses an acknowledged Peer pane with
  a fresh harness context: the harness's new-conversation command goes through
  the Herdr socket as its own input with the enter key as another (Claude Code
  `/clear`; Codex `/new`, read off the installed codex 0.153.3 binary and not
  yet exercised live), the reset is proven by a new harness session (the
  pane's Herdr `agent_session` id changes when Claude Code's SessionStart hook
  re-reports it; Codex still waits for the pane to settle, unverified), the
  READY challenge runs again and is stored, then the d840 OPEN line is pushed.
  Refused with `PEER_ACTIVE` while the Peer holds ACTIVE work and with
  `PEER_RESET_FAILED`, nothing written, when the session never changes or the
  challenge is not answered (Hub d101, w672, w674).

### Changed

- Prompt audit of the model-facing text for the Claude Opus 5, Sonnet 5 and
  Fable 5.1 targets (`PROMPT-AUDIT-2026-09-05.md`, w673): the verifier and
  auditor profiles name their fields and take the shape from the brief instead
  of pinning a text block the council graph's JSON schema contradicted; the
  correctness reviewer reports every bug with its confidence and leaves the
  filtering to the refuter; the gate verdict's summary loses its two-sentence
  cap; the Lead mandate drops "Plan before you delegate"; the Peer mandate
  delivers the brief at the scope it set, neither narrowed nor widened;
  `peer-opus` states its mandate without migration-relative phrasing; the
  policy list, the next verb and the recipe pointer render on SessionStart
  only; the two MCP tool descriptions carry their contracts (result shape,
  limits, error envelope, quoting rules).
- Prompt audit follow-up (w675): the council skill's hand-path table sends
  the three Codex seats (challenger, verifier, auditor) to a Codex pane via
  `--profile maestro-<seat>` from a plain Claude session, since the Agent tool
  rejects their rendered `gpt-5.6-*` model (`unrecognized_model`); the graph
  skill says the same under its Claude bullet; the graph skill and the graphs
  guide describe the d843 key sentence (required and optional keys).

### Fixed

- The agent-node brief's key sentence names required and optional keys
  separately when a schema has optional properties; the d839 wording
  "exactly these keys: <required>" made `claude-sonnet-5` drop the council
  report's optional fields in three of three probe runs (d843 supersedes
  d839).

## [0.119.1] - 2026-09-05

### Fixed

- Four SLP v2 tests render the shipped profiles into their own HOME instead
  of reading the machine's install, and the two stop-order tests wait for the
  stop helper to exit before reading the fake Herdr; CI is green again with no
  runtime change (CI run 33967566053).

## [0.119.0] - 2026-09-05

The graph engine, seat profiles and the Herdr plugin. A pre-known multi-agent
path is one markdown graph file that both harnesses drive identically, with
three shipped presets and a team executor; every SLP seat launches as a native
harness profile rendered by `maestro install`; the team runtime pane replaces
the Watch pane and the Observer seat with attention that needs no model; and
`maestro-council` is the tenth skill.

### Added

- Graph engine, first close (Hub map w16, d78-d85, d88, d89, d99, d100; repo
  w611, d835). A pre-known multi-agent path is one markdown file
  (`<repo>/.maestro/graphs`, `~/maestro/graphs`, or shipped, nearer shadowing
  farther) with YAML frontmatter for `input`, `nodes` (`agent`, `function`,
  `router`, `join`, `foreach`, `human`), `edges` (fan-out, `when:` routing,
  loop-back with `max_rounds`) and `limits`, plus one `## <node>` section per
  prompt with `{placeholders}` over the run state. `maestro graph run`
  (by name, `--file`, or stdin) creates one work item of kind `graph` held by
  the driver, with nodes in a new `graph_nodes` table that consume no `w`-id
  and never reach `ready` or the card budget; `graph next` executes every
  ready function, router, join and foreach node itself and returns only the
  agent and human nodes to spawn, with the run's `executor` (`subagent`
  outside a running SLP generation); `graph result` validates against the
  node's schema, extracts the first JSON block from prose, and gives one
  `PARSE_FAILED` retry; `join` dedups by key within a line window and
  records provenance; structural limits end a run with `stopped: "LIMIT"`
  and a partial result; a repo graph's function nodes wait for `maestro
  graph trust`; `graph show` and `graph list` read the three locations.
  Nine node profiles (`classifier`, five `reviewer-*` lenses, `refuter`,
  `fixer`, `synthesizer`) ship as slp-profiles sources rendered into both
  harness agent dirs; the `maestro-graph` skill carries the pull loop and
  the authoring reference; `review-gate` is the first shipped graph. maestro
  never spawns a model and never writes SLP state from graph code.
- Graph engine, second close (d100; repo d836, d837). The team executor:
  from a Lead pane of a RUNNING SLP team `graph run` reports `executor:
  team` and `graph result <run> <node> --work <id>` binds the node to the
  work item the Lead opened for it; `next` lists it with `work` and
  `workState` through OPEN, ACTIVE and RETURNED and resolves it from the
  returned body once DONE (a cancelled item fails the node); bound nodes
  count toward `limits.fanout`. Writers (d85, d99): a `writes: true` node is
  issued alone, nothing else issues while it runs, and only the run's holder
  may issue it (`LEASE_HELD` names another live holder; an orphaned run is
  taken by the next driver); `--files` is stored on the node and the run
  commits nothing. `limits.nodes` counts issued agent nodes and is checked
  before the spawn exists (d836). Presets `fix-loop` (function, static
  fan-out, loop-back with `max_rounds`, human, writing fixer) and `council`
  (Hub w32, d92-d95: seats by tier through a router, sealed join, a
  classifier decision model, premise verifier on unanimity or bounded
  verifiers, one cross-examination round, the Lead's draft and verdict as
  human nodes, auditor by tier; d837). A loop reset returns router-skipped
  branches downstream of the target to pending, and `{round}` is the run's
  round. The `maestro-graph` skill carries the team pull loop.
- SLP reaches Herdr over its socket API (Hub w33, d96, d97; repo w635,
  d830-d832). `src/plugins/herdr-client.ts` speaks newline JSON to
  `HERDR_SOCKET_PATH` (protocol 20, one request per connection,
  `events.subscribe` as a push stream); every former `herdr` CLI spawn in
  the SLP runtime is a typed call, the stop helper is launched with
  `pane.send_input` (d830), and an unreachable socket fails with
  `HERDR_UNAVAILABLE` naming the path. The kernel never imports the client.
- Maestro ships a Herdr plugin. `maestro install` renders
  `~/maestro/herdr-plugin.toml` (id `maestro`, min Herdr 0.8.2, macOS and
  Linux) with the installed binary and links the Hub room as the plugin over
  the socket, once, so Herdr runs its hooks from the room (d833: the kernel
  refuses a cwd under `.maestro`); `maestro uninstall` removes the link and
  the file. The manifest declares
  the `runtime` pane, the `slp restore` startup hook and the `pane.exited`
  and `pane.closed` event hooks, and no actions.
- The team runtime pane: `team start` opens the plugin's `runtime` pane
  beside the Team Supervisor with `MAESTRO_SLP_TEAM` and
  `MAESTRO_SLP_GENERATION` in its env and records its pane id; a repeated
  start reopens a missing one (d759) and a generation whose pane did not
  open fails with `RUNTIME_PANE_FAILED` naming `maestro install`. The pane
  (`maestro slp runtime`) holds the generation's one Herdr subscription
  (`pane.agent_status_changed` per role pane, `pane.agent_detected`,
  `pane.exited`, `pane.closed`), renders the team's pane output on every
  event, and evaluates attention against the store with no model: a
  `blocked` role pane records `stall:dialog` on the item the seat holds (or
  the team card); an `idle` or `done` pane still holding ACTIVE work records
  `stall:silence` unless its latest entry is a `--blocked` note (d761); both
  are written in-process by the actor `runtime` and pushed as the d763 line
  `[from runtime][<id>] <kind> <evidence>; stop and run: maestro work note
  <id> "<what you need>" --blocked` to the stuck pane with a copy to the
  Team Supervisor (Hub `supervisor` when the Team Supervisor is stuck), once
  per (item, kind) until the item's latest entry changes; an idle seat with
  no `*` item wakes the seat above with `[attention] <seat> idle`, once per
  pane until the team's activity log advances and never inside 60 s of its
  own return, accept or note push (d832, advisor F15); a role pane that
  exits or closes is noted on the team card and wakes the Team Supervisor
  with `[attention] <seat> pane exited|closed`. Identical (pane, status)
  events within 5 s collapse; a wake for a working target waits in the
  runtime's queue for that target's next idle and a failed prompt stays
  queued. The lock and queue state live in the generation's temp directory
  that `team stop` deletes (d831).
- `maestro slp restore` (the plugin startup hook) reopens the runtime pane of
  every RUNNING generation whose role panes survived a Herdr restart and
  notes a generation whose panes are all gone as lost on its team card, once;
  `maestro slp event` (the event hooks) records a role pane loss when no
  runtime is subscribed; `maestro slp status` prints the runtime's pending
  wakes from a team pane.
- Status reports `runtimePane: on|off` (text: `runtime pane on|off`) in the
  Hub and team forms, replacing `watch`.
- The test fake of Herdr is a unix-socket server (`tests/helpers-herdr.ts`)
  speaking the schema subset, with a `herdr` script on the fixture PATH that
  fails and logs any CLI spawn.

- SLP seat profiles (Hub w31, d83, d90, d91, d93, d98; repo w617). Every seat
  launches as a native harness profile: `claude --agent maestro-<name>` or
  `codex --profile maestro-<name>`. A profile is one markdown file (YAML
  frontmatter `harness`, `model`, `effort`, `permission` or `sandbox`,
  `autocompact`, `disallowed_tools`, `description`; body = the mandate) looked
  up in `<project>/.maestro/profiles/`, then `~/maestro/profiles/`, then the
  shipped copies. `maestro install` renders every resolvable profile into
  `~/.claude/agents/maestro-<name>.md`, `~/.codex/maestro-<name>.config.toml`
  and the Codex sub-agent file `~/.codex/agents/maestro-<name>.toml` (only
  `maestro-*` files are written or removed there; `sandbox` renders into the
  sub-agent file alone; a symlinked target directory is reported with its
  resolved path), and `maestro uninstall` removes exactly those files. Shipped
  profiles: the seats `team-supervisor`, `lead`, `peer`, the Peer variant
  `peer-opus`, and the council seats `independent`, `challenger`,
  `specialist`, `verifier`, `auditor` with `disallowed_tools` or
  `sandbox: read-only`. Every non-seat profile also renders as
  `maestro-peer-<name>` (shared contract + Peer mandate + its body) for
  `work add --to peer-<name>`.
- The Workspace Pack is version 3: `<!-- slp:profile:<seat>=<name> -->`
  replaces the `slp:model` markers, the seat sections move into the profile
  files, and the shared contract carries the working discipline and the
  acknowledgement rule the seats need now that the profile replaces the
  harness's default instructions. The post-open prompt is one line
  (`slp team <id> generation <n> instance <uuid>; reply <challenge>`). A
  generation pins the pack plus the source bytes of every profile it
  references, appending a profile the first time a `work add` uses it; an
  edit mid-generation is refused with `SLP_SNAPSHOT_CHANGED` naming the
  profile.
- `team start --peer-profile <name>` picks the Peer profile for one
  generation; `work add --to <peer> --profile <name>` picks it for one Peer;
  `--to peer-<name>` where `<name>` is a profile uses it. New refusals:
  `PROFILE_NOT_INSTALLED` (a render is missing, run `maestro install`; raised
  before any Herdr call), `PROFILE_NOT_FOUND`, `PEER_PROFILE_MISMATCH`,
  `INVALID_PROFILE` (install names the file and key), `RETIRED_FLAG`
  (`--lead-model`, `--peer-model`, `--supervisor-model` name their
  replacement), `STALL_RETIRED`.
- Seats have no question tool (owner ruling 2026-09-05, lab g20): every
  shipped profile carries `disallowed_tools: [AskUserQuestion]`, so each
  Claude render (`~/.claude/agents/maestro-<name>.md`, the composed
  `maestro-peer-<name>.md` included) carries `disallowedTools:
  AskUserQuestion`; the Codex files are unchanged by the key. The shared
  section of `SLP.md` says it: a question for the owner is `maestro work note
  <id> "<question>" --blocked`, and the runtime's dialog stall exists for
  harness prompts only. Owner-shadowed `~/maestro/profiles/*.md` files need
  the key added by hand.

### Removed

- The Watch Pane (Hub d96): `src/plugins/slp-watch.ts`, `bin/maestro-slp-watch.ts`
  and the `maestro-slp-watch` shim (install removes a stale one); the runtime
  pane renders the team's pane output instead, and `team stop` closes it with
  its temporary directory after Peers and Lead. The SLP.md shared section
  names the attention lines a seat may receive and no longer describes Watch;
  the Hub copy needs the same edit (`maestro install` warns until then).
- The Observer seat and its sentinel (Hub d97, d98; repo d825-d828 supersede
  d762, d765, d767 and narrow d764): `slp-observe`, the
  `maestro-slp-observe` shim (install removes a stale one), the sentinel tab,
  the `sentinel: on|off` status fields, the observer pack marker and section,
  `--observer-model`, and the observer-only `work note --stall`, which is now
  refused for every pane. Until the team runtime of the herdr-adapter bundle
  lands, attention is the self-declared `work note --blocked` (d761) only.
  The role CHECK constraints still admit `'observer'` so rows from those
  generations load.

- `maestro-council` is the tenth shipped skill (Hub w32, d92-d95): the Paseo
  Council doctrine ported onto maestro's Lead-only guard, four tiers, neutral
  brief with framing lint, sealed round 1, seat audit, typed claims, the
  premise verifier on unanimity, bounded verifiers, one cross-examination
  round, the auditor by tier, and a binding verdict recorded as a decision
  draft carrying the dissent. `maestro-design`'s Council section and
  `maestro-work`'s council line point at it. The run section names
  `graph run council` and carries a manual seat mapping until that preset
  ships.

- The installed `WORKFLOW.md` states the two-model boundary (Hub d87): inside
  a running SLP team only the nine SLP v2 operations apply; everywhere else
  the classic surface (`work start|done`, `decision draft|lock`, `ready`,
  `dispatch`/`handback` lane contracts, councils) is the live model.
  `dispatch --help` and `handback --help` open by naming their scope as lane
  contracts outside a running SLP team, and the CLI reference documents both
  verbs instead of listing them only as hard-cut redirects.

- `work block <id> --by <work-id>` and `work unblock <id> --by <work-id>` add
  or remove a blocker after creation, with the checks `work add --blocked-by`
  applies plus a refusal of self-blocks, duplicates, cycles, and edits to done
  or cancelled work; both are logged as `work.block` and `work.unblock`.

### Fixed

- A read-only store open runs its probe query under the store's busy timeout,
  and the stop-fence test's raw reader carries the same, so a reader that
  opens while the stop helper's own `team stop` process checkpoints the WAL
  on exit no longer fails with `SQLITE_BUSY` (w667).
- Graph engine, live findings (repo w655, w656): a late `graph result` on a
  finished run is refused with `INVALID_STATE` naming the outcome and a failed
  run journals `graph.failed`, so a sibling's late result never rewrites a
  FAILED run as a `LIMIT` stop (row 10, run w654); `--limit nodes=N` stops
  before the N+1th agent node instead of counting table rows after the join
  (row 12, run w653, d836).

### Changed

- `ready` no longer lists work blocked by open work on the same footing as
  ready work: the default output counts it (`N blocked by open work hidden;
  --all to list`), `ready --all` lists it with its `[gated by work-blockers
  ...]` suffix, and `--json` is unchanged.
- `--json` is honored by every verb, write verbs included: `decision draft`
  and `decision lock` no longer fail with `UNKNOWN_FLAG`, and every verb's
  help lists the flag.
- `memory ingest|retract|render` work from any cwd: outside the Hub room they
  run through the Hub's own CLI, so `NOT_HUB_STORE` is gone; `--from` and
  `--out` resolve against the caller's cwd. A missing Hub store still fails
  with `HUB_UNAVAILABLE`.

## [0.118.0] - 2026-09-05

Maestro v3: the waymark plugin and the multi-store memory layer fold into
maestro. One lifecycle, one Hub store for global memory, nine skills.

### Added

- `maestro memory ingest|list|show|retract|render`: the Hub room store
  (`~/maestro/.maestro/maestro.db`) holds global memory; Claude auto-memory and
  `~/.codex/memories` stay write buffers that `ingest` promotes through
  supersession, dedup and evidence gates; the injected index is rendered from
  the Hub, never hand-edited (d775, d776). `list|show` read the Hub from any
  cwd; the three writing verbs run inside the Hub room.
- `maestro term add|show|list`: a glossary in the store, searchable next to
  decisions and work.
- `maestro search` reads the Hub room as well as the project store and labels
  every hit by store; `--local` keeps it to the project; an unreadable Hub
  fails closed with `HUB_UNAVAILABLE` and a stale Hub index names the remedy.
- `maestro bundle import <dir>`: imports a `.waymark` tree with an item-by-item
  dry-run report; bundles gain `pause` and `resume`.
- Four read-only skills ported from waymark: `maestro-explore`,
  `maestro-diagnose`, `maestro-coach`, `maestro-questionnaire`; waymark's
  doctrine folded into `maestro-bundle|design|work|verify`; the shared
  `WORKFLOW.md` is installed as a managed room file; `install` links the nine
  skills under `~/.codex/skills` as well as `~/.claude/skills`.
- SPEC template gains Decisions and Red tests sections; a lint keeps quickfix
  and Light tiers from demanding a test or a SPEC.
- `maestro brief --session` prints the SessionStart brief the hooks deliver.
- `maestro --help` marks with `*` every verb observer mode
  (`MAESTRO_READ_ONLY=1`) admits.
- `work show` prints a `gate:` line per active policy that gates `done`, so the
  evidence grammar is known before the gate refuses.
- `work done --atomic-reason "<why>"` closes an unheld parentless item in one
  command under policy-breakdown.
- `status` shows the age of each session's last hook event.
- The SessionStart brief counts buffer facts the Hub lacks and names the ingest
  command.

### Changed

- SessionStart prunes dead sessions idle for more than 30 days that hold no
  work and sit in no dispatch (logged as `session.prune`).
- The brief's method line states that quickfix and Light load no skill before
  it lists the Full-tier skills; its intake line names where a finding goes
  when it is not work; the policies line points at
  `maestro plugin list|enable|disable`.
- `work done` and `install` warn when tracked files are modified and nothing
  names a commit.
- `install` prints the Codex trust instruction only while trust is unrecorded.
- Observer mode reports an unknown verb as not admitted instead of implying it
  exists.
- `.spec-workflow/` is retired after import into the store.

### Security

- A trusted plugin can no longer execute local code outside its digested
  artifact: a relative or absolute import that resolves outside the artifact
  root is refused at resolution time, and `plugin list` shows the offending
  file and specifier as an `error` record.

### Fixed

- Term names cannot take the generated id shape `t<number>` and memory slugs
  cannot take `m<number>`, so a name can no longer shadow or redefine an id
  row; `bundle import` reports such a CONTEXT.md term as skipped in both the
  dry run and the real run.
- The SLP sentinel ends its packet cycle as soon as the project store is gone
  instead of finishing the cycle first (d765).
- Superseded and retracted memory facts stay out of search.
- A failed `bundle import` removes the directories it copied.
- Observer mode admits `term` and `memory` reads.
- The brief's forks line no longer presupposes tests on every tier; the
  maestro-work skill keeps Light bug fixes out of the red-first loop.
- Behavior-preserving simplification across the codebase (w598).

## [0.117.0] - 2026-09-03

### Added

- `maestro work note <id> "<what you need>" --blocked` stores the note with a
  `blocked` flag (`maestro status <id>` shows `note [blocked] by ...`, JSON
  notes carry `flag`) and pushes `[from <role>][<id> BLOCKED] <summary>` one
  seat up: Peer to Lead, Lead to Team Supervisor, Team Supervisor to the Hub
  `supervisor` agent. The Workspace Pack names the operation (d761).
- Every team generation now starts a fourth seat, the Observer: a Codex pane
  named `observer-<team>` launched after the Lead with the model from the new
  pack marker `<!-- slp:model:observer=codex:gpt-5.6-luna -->`
  (`team start --observer-model` overrides it). It may run `maestro status`
  and record stall notes (below), nothing else; `team stop` closes it before
  the Supervisor and repair reuses an acknowledged one. Role tables created before this release are
  rebuilt once to admit the role. A canonical Workspace Pack without the
  observer marker fails `team start` with `INVALID_SLP_PACK` naming the
  marker; generations started before it treat the observer model as
  `default` (d762, d767).
- `team start` also launches a sentinel beside the roles: a tab labelled
  `slp:<team>:g<n>:sentinel` running the new `maestro-slp-observe` shim
  (`~/.local/bin`) with `--team <id> --generation <n>`. It polls
  `herdr agent list` every 5 s and prompts the Observer with a packet every
  5 min, or at once when a role pane turns `blocked`: the open work items
  (holder, age, revision, last entry, stall notes), each role pane's status,
  time since its tail last changed, any line repeated three times, and a
  30-line tail. It judges nothing and writes nothing; it exits on its own
  once the generation stops RUNNING, and `team stop` closes its tab
  (d762, d765, d767).
- The Observer may record `maestro work note <id> "<evidence>" --stall
  repeat|silence|dialog`, and may note nothing else. The note is stored with
  flag `stall:<kind>` (`maestro status <id>` shows `note [stall:<kind>] by
  ...`) and Maestro pushes `[from observer][<id>] <kind> <evidence>; stop and
  run: maestro work note <id> "<what you need>" --blocked` to the seat the
  item waits on (holder, assignee, or reviewer of a RETURNED item) with a
  copy to the Team Supervisor, or to the Hub `supervisor` agent when that
  seat is the Team Supervisor. The same stall on an item whose store has not
  changed since is stored but not pushed again (`nudge suppressed` on
  stderr). Other seats get `ROLE_FORBIDDEN` for `--stall` (d763).

### Changed

- The role acknowledgement now accepts exactly one whitespace between the two
  challenge halves (`challenge=<left> <right>`); every other byte stays
  exact. Small models and a line wrap inside the value produced that form
  while proving both halves were read (d768).
- The role acknowledgement is now `SLP_ROLE_READY team=<id> generation=<n>
  role=<role> challenge=<32 hex>`. The role instance and the pack and brief
  digests stay in the contract message but are no longer echoed: three lab
  starts on gpt-5.6-luna failed only on transcribing the 64-hex digests while
  the per-attempt challenge was exact every time, and nothing read those
  fields back out of the reply (d769).
- `status --json` for a team lists the observer among `roles`, and team start
  JSON carries three roles, so consumers pinned to two role entries must
  widen (d762).
- Hub `status` and in-team `status --json` carry `sentinel: on|off` beside
  `watch`; the Hub text line reads `watch off; sentinel on` (d765).

### Fixed

- The sentinel `maestro-slp-observe` kept polling forever once its project store
  was gone (a removed repo, or a test fixture cleaned up under a leaked shim),
  logging the open error every poll; a missing store now ends the loop with
  exit 0 like a stopped team.
- A role command whose shell dropped `HERDR_PANE_ID` (Codex ran the Observer's
  `work note --stall` with no HERDR variables in lab g9 while its own process
  carried them) failed with ROLE_UNPROVEN. The pane identity now also comes
  from the nearest ancestor process that still carries the variable, read
  through `ps`; `herdr pane current` is not used because without the variable
  it names the focused pane (d770).
- A `team start` that failed before its panes existed left a RESERVED
  lifecycle row that refused any retry with another objective or model
  (`TEAM_START_PENDING` with nobody starting). An ownerless RESERVED
  reservation now yields to the retry, which rewrites its objective, models,
  and pack; a live owner or a RUNTIME_READY row still refuses a changed
  configuration.
- `maestro decision draft <draft-id> --rationale <why>` (also `--dissent`,
  `--review-at`, `--needs-owner`) now edits that field on the existing draft
  and keeps its text; a locked target answers `LOCKED_DECISION`, and a bare id
  with no field still answers `MISSING_ARGUMENT` (w587).

## [0.116.0] - 2026-09-02

### Added

- After `work return`, `work accept`, and `work note --rework` commit, the
  binary prompts the counterpart's pane with one line,
  `[from <role>][<id> <STATE>] <summary>; read: maestro status <id>`, so a
  Team Supervisor or Lead waiting on a hand-off no longer polls the store for
  it. The reviewer is derived from the assignee's role, never from
  `created_by`; accepting Hub-created work and a normal stop also notify the
  Herdr agent named `supervisor`. A refused prompt only warns and the store
  stays the truth (d753).
- The Team Supervisor may pass `team stop --reason <text>`. The reason rides
  the stop grant into the STOP lifecycle row, Hub status prints
  `<team> g<n> STOPPED (supervisor): <reason>`, and JSON exposes `stop`. Hub
  `--reason` still requires `--emergency` (d760).
- `maestro search --limit <n>` bounds the result count; the default is five,
  and a truncated listing says how many more there are (d754).
- `team start` and `work add --to` print their phases on stderr, and the pack
  states that both block until the role pane acknowledges (d757).

### Changed

- `maestro status` hides dead sessions at read time: the text lists live
  sessions and only those dead sessions that still hold work, closes with a
  count of the hidden ones, and `--all` lists everything; JSON carries
  `hiddenDead`. `maestro status <work-id>` outside an active SLP v2 role pane
  refuses and points at `work show`. In this repo the default text went from
  143 lines to 7 (d754).
- In-team `maestro status` text is structured: a header naming team,
  generation, role, name, pane, and missing panes; one line per non-DONE item
  sorted OPEN, ACTIVE, RETURNED with `*` on the items the caller may act on;
  DONE collapsed into a count that `--all` expands; and the generation's
  decision ids. `maestro status <work-id>` prints six lines ending in a
  `next:` line that names what the caller may run or whom it waits on. A Peer
  sees only its own items. `--json` output is unchanged (d758).
- `team start` against a RUNNING generation repairs only the missing roles. A
  role whose recorded pane is still attached under the same instance id with a
  recorded acknowledgement gets no contract prompt and no second
  `SLP_ROLE_READY`, and the START lifecycle row in both stores is rewritten to
  the current pane ids with the revision advanced so the audit snapshot
  matches the role table. The same rule covers `work add --to` against a live
  Peer (d759).

### Fixed

- `team start` and `work add --to` poll the role pane with non-scrolling
  visible reads inside a 30 s window instead of reading once right after the
  prompt returns; a pane that never answers ends on one unwrapped read and the
  failure carries the pane tail. Runtime errors are typed (`SLP_RUNTIME`,
  `ROLE_ACKNOWLEDGEMENT_MISMATCH`, `TRUST_DIALOG`, `AGENT_BLOCKED`) with Herdr
  evidence, and an agent blocked on the claude or codex directory trust dialog
  is named as such with the directory to trust (d755, d756).
- Acknowledgement matching strips display markers in front of
  `SLP_ROLE_READY`, reassembles an acknowledgement the pane wrapped across
  lines, and waits for an agent Herdr reports as not ready instead of failing
  the start on the first prompt.
- `maestro install` removing a retired SLP mirror block that ends a file now
  collapses the trailing newlines to one and leaves an otherwise empty file
  empty.

## [0.115.0] - 2026-09-01

### Added

- SLP v2 provides one direct supervised-team architecture with four roles,
  exactly nine public operations, one canonical Hub-owned Workspace Pack, and
  a content-addressed generation snapshot copied into each project. Start
  provisions an exact Team Supervisor and Lead contract, Peers are opened only
  by assigned work, and each role must acknowledge its team, generation,
  instance, pack, brief, and challenge before it receives project authority.
- Project-owned work uses the single `OPEN -> ACTIVE -> RETURNED -> DONE`
  lifecycle. Objectives and acceptance contracts are immutable; reviewer-owned
  `work note --rework` grants one retake of one return revision, while emergency
  stop records explicit abandonment metadata without inventing a fifth state.
- An optional foreground Watch Pane labels currently available raw role output.
  It is a non-agent reader with no prompt, gate, store mutation, or decision
  authority, and its runtime-only transcript is deleted when the team stops.
- Start and stop now carry durable internal lifecycle phases, revisions, exact
  role bindings, and recovery metadata so interrupted external Herdr effects
  can converge on retry without exposing more than public `RUNNING` and
  `STOPPED` states.

### Changed

- The earlier layered team lifecycle is a hard cut to SLP v2. Observer,
  Advisor, sensor, review, reconcile, packet, and background-agent SLP roles are
  removed; their previous records remain readable legacy history. Team
  Supervisor, Lead, and Peers communicate directly, while the supported Hub
  flow reaches a team through its Team Supervisor.
- The SLP contract now states its actual boundary: it is a cooperative-agent
  protocol, not a shell security sandbox. Hub operations are scoped by the Hub
  room and project role operations by the current generation's stored Herdr
  pane binding; native commands, administrative Maestro commands, and direct
  Herdr calls remain outside that enforcement boundary.

### Fixed

- SLP mutations and their minimal activity records commit atomically, including
  start, stop, decisions, work transitions, and rework grants. Audit insertion
  failures and SQLite contention return structured errors without partial
  authoritative state.
- Concurrent identical starts converge on one generation, changed contracts
  are rejected, work and decision identifiers do not collide, start repair and
  stop are mutually fenced, and linked Git worktrees retain distinct project,
  runtime, role, work, decision, and shutdown boundaries.

## [0.114.0] - 2026-08-29

### Added

- `maestro handback file --lessons <lesson id>@<store path>` repeats and names
  the lessons a return answers. Each id is resolved against the store it names
  when the handback is filed: an id absent from a readable store refuses, and a
  store that cannot be read warns and files. `lesson process` still writes only
  to the store it runs in, so the room reads the field and runs the verb in its
  own cwd instead of retyping commit shas out of a relay.

### Changed

- The observer's sensor is opened by the room in a plain shell pane of its own,
  split beside the observer and started with `herdr pane run`, and the observer
  is no longer told to background it from its own shell. A background process
  started from a harness's tool command does not outlive that command: the first
  live sensor reported a pid that was gone minutes later, with no state
  directory and no wait armed, while the same script in a sibling shell pane had
  both inside 25 seconds. `observer.md` and `lead.md` carry the new shape, and
  that template is now stated to be the only start message the room sends an
  observer, since a hand-written handoff in its place left one watching for
  three minutes and then silent (room d60).
- `observer-watch.sh` arms a wait only for a working pane, so the sensor fires
  on the transition out of working and once per transition. `herdr agent wait`
  on an agent already idle, done or blocked returns at once, so arming every
  pane re-fired the whole settled set every cycle: events grew by one line per
  settled pane per cycle and a settled pane whose tail held a matching line woke
  the model every 15 seconds until that tail scrolled away (room d60).
- The `consult-<repo basename>` rung is retired from the slp recipe and the
  roles page. Its read-only investigator duty is `advisor-<team>`'s, and the
  help ladder is peers, then the Lead, then `advisor-<team>`, then
  `supervisor-<team>`, with no seat between the Lead and the advisor. The rung
  sat on the same model and the same read-only grant as the seats on either side
  of it, so it added a hop and nothing else, and the team that had one skipped
  it on its own: every difficulty went from the Lead to the record holder
  directly (room d58). The ruling was made for one team and is generalised to
  the recipe here on the room's stated assumption, which the owner may override.
- `maestro decision draft` refuses a lone positional that names an existing
  decision, instead of creating a second decision whose text is that id, and
  refuses `--supersedes`, `--parent` and `--work` on an edit, which the edit
  statement parsed and dropped without a word. A supersession could be typed,
  accepted and lost; the two failures compound, so both close together.
- `maestro update` refuses a source checkout that has a remote but sits on a
  branch no remote has published, with `UPDATE_SOURCE_UNPUBLISHED` naming the
  branch and the next command; lanes branch inside the checkout the runtime is
  installed from, so an unpublished branch there is unreviewed code. A checkout
  with no remote is unaffected.
- The drift line names the branch it read the source commit from and the number
  of commits no remote holds, so a line that means the runtime is behind can no
  longer read the same as a line that means the runtime would be built from a
  lane branch.
- The room's binding in `IDENTITY.md` now states its evidence rule for every
  claim the room makes, in a brief or a report as much as in a gate decision,
  and names the two surfaces that read as evidence and are not: a line that
  arrived in context rather than from a command just run, re-checked by running
  the verb that emits it, and a listing truncated for display, which proves at
  least N and never exactly N. A stale drift advisory read at session start was
  nearly reported to a Lead as a live hazard, and the length of a `head -5`
  listing was quoted in a brief as a count of five where the real number was
  fifty-eight. The external-effect gate's own definition of verified evidence
  defers to that rule instead of restating it, and keeps the worked example it
  carries, so the binding defines the term once (room l7: room w9, room d53;
  room l10: room w6).
- A brief body is now sent through a file, `herdr agent prompt <name>
  "$(cat <file>)"`, in `lane.md` step 5 and for every prompt the room itself
  sends in `lead.md`. A double-quoted argument is still scanned by the sending
  shell, so a backtick or a dollar-parens in text describing a command runs on
  the sender's machine, and an unset variable expands to nothing, leaving a
  brief that arrives complete-looking with its verb removed. That is what
  happened to a relayed note, whose literal command text vanished before it
  reached the room. The rule governs literal or owner-supplied text and not a
  script expanding its own variables on purpose, and the send forms in those
  steps are file-backed themselves, so no example teaches the form the rule
  forbids (room l8: room w6).
- A suite result in a Lead's closure line now carries pass, fail and skip
  counts together and names the environment it ran in, in `lead.md` rule 6, and a pass count alone
  is an incomplete claim rather than a green. A runner prints no skip line when
  the count is zero, so two environment-gated tests a lane's shell could not run
  were silently missing from its total: the lane reported 490 pass 2 skip on the
  tree the room knew as 492 pass 0 skip, and it took three messages to establish
  that the gap was environmental and not a fork divergence (room l9: room w6).

## [0.113.1] - 2026-08-29

The patch that retires the run-update-twice rule and puts the loop on the site.
One `maestro update` now brings the room fully onto the commit it installs, the
self-improvement loop has a page a reader can land on, and the first improver
run turns five corrections from a live team into four doctrine edits.

### Added

- Documentation site: a Self-improvement guide covering the loop end to end for
  a reader, from filing a lesson through the threshold, the improver's smallest
  edit, the golden replay gate, the challenge lane, and the rendered per-project
  view. The loop shipped as recipe text, which reaches a session and not a
  reader of the site. Reachable from the sidebar and cross-linked with the CLI
  reference, Attention and brief, SLP scenarios, and Recipes, skills, and
  plugins.

### Changed

- The room's external-effect gate now says where a claim is checked: verified
  evidence means every claim in the locked decision checked at the surface it
  names, and a docs or site claim is verified by opening the reader-facing page
  a reader would land on, not by mentions inside existing pages. The v0.113.0
  release passed the gate as "docs and site refreshed" while the site had no
  page on the self-improvement loop, and the owner found the gap (l2: w9, w10,
  d47).
- A team seat now reads its report target as `supervisor-<team>`. `lead.md` rule
  6 spelled the command with the bare name `supervisor`, which is the room, and
  the recipe's team table said what each seat may write but not where it
  reports; in a new team workspace `advisor-cmux`, `observer-cmux` and
  `consult-cmux` all sent their ready straight to the room. Rule 6 now spells
  the command with `<record holder>` and says which name that resolves to, and
  the team table says only `supervisor-<team>` has a channel out of the
  workspace (l3: w6, d28, d30, d36).
- A BLOCKED handback now records the negative knowledge: its claim names the
  mechanism that failed and the alternatives that attempt killed, and its proof
  names what falsified each one, beside the retry condition it already carried.
  On w9 the mechanism-level cause of a blocked return lived only in a pane, and
  the outgoing Lead had to spell out four dead mechanisms in a stand-down
  message or they would have closed with it (l4: w6, d41).
- A record id that crosses a store boundary now names its store, `room d41`
  rather than `d41`, in `lead.md` rule 6 and in the retry condition of a
  handback. Every store numbers decisions from d1: the room cited d41 at a team
  whose store held d1 to d4, `maestro decision show d41` returned NOT_FOUND
  there, and the team could neither read nor correct the decision blocking its
  handback (l5: w6, d41, d51).

### Fixed

- One `maestro update` now materializes the managed skills shipped by the commit
  it installs. `skillNames` and the skill sources live in a module the running
  process imported before the runtime swap, so an update that installed a
  release adding a skill wrote the outgoing release's list, and only a second
  pass wrote the new one; the room saw it at v0.113.0, where `maestro-improve`
  appeared on the second update. Skills are materialized from the post-swap
  runtime in a fresh process, the same way the room templates already were.
- The slp recipe and the `maestro-improve` skill name the golden scenarios
  `tests/scenarios/<name>.script`, the placeholder the site and the CHANGELOG
  already used. They said `<case>`, which is only half the directory:
  `lesson-loop.script` sits beside `case-1-atomic-fix.script`.
- `maestro lesson render` prints a repository it could not read before the
  summary that repository is missing from, and the line names the command that
  shows why: `cd <repo> && maestro lesson list --all`. The warning was right to
  be loud but landed under the summary and said nothing about what to do, so a
  store left out of the view read as a footnote to it.

## [0.113.0] - 2026-08-29

The self-improvement release. A correction stops being a remark in a transcript
and becomes a record: whoever makes one files it where it happened, an improver
lane reads the pile on a threshold rather than reacting to each one, and a
golden replay decides whether the doctrine edit it proposes was an improvement.

### Added

- Lessons (room d40, relay w9, card w550, decisions d722 and d723).
  `maestro lesson file` records a correction as a store row naming the doctrine
  it corrects, what happened, what was expected instead, why that expectation is
  the right one, and the work, handback or decision ids that evidence it.
  `lesson list` shows what is still pending and `--all` includes what is not;
  `lesson show` reads one; `lesson process` marks it with the commit that
  carries its edit, or with `--answer`, the reason it produced none. Nothing
  deletes a lesson. Evidence ids are text rather than foreign keys, so a
  repository lesson may cite room ids that do not exist in its store (d723), and
  the project tag defaults to the store's own project, the registry name the
  room renders its per-project view from.
- `LESSONS_PENDING`, an attention finding (room d42, card w551, decision d724).
  Five pending lessons for a project, or seven days since that project's last
  improver run, raise it; before any run the oldest pending lesson starts the
  clock. It is computed at read time from store state like every other detector,
  so `maestro brief` carries it across registered projects with nothing
  resident, and it groups by project tag rather than by store, because the room
  relays "run the improver" to the Lead of the doctrine those lessons target and
  a store-wide count names no Lead.
- `maestro lesson render` (room d42, card w552, decision d725), which writes
  `~/maestro/PROJECT/<project>.md`, one file per project tag, from the store it
  runs in plus every store in `~/maestro/registry`, each read through a
  read-only child process rather than by opening another store's database.
  Pending and processed lessons both appear, so a new team inherits the whole
  record. Like `registry` it is a rendered view and is never hand-edited. The
  room runs it before it hands intent to a Lead, and the start prompt now names
  that path for the Lead to read before its first card.
- `maestro-improve`, a fifth managed method skill (room d44, card w553). The
  improver lane groups pending lessons by target, proposes the smallest edit per
  group as a commit carrying their evidence ids, marks each lesson processed by
  that commit or answered with the reason it was rejected, and stops at the
  handback for the Lead. Its target catalogue is a reference file, so the skill
  itself stays short.
- A scenario golden harness (room d43, card w554, decision d726). Each SLP
  scenario is a script of maestro commands in `tests/scenarios/<name>.script`
  with the transcript it produced beside it in `<name>.golden`, replayed against
  a fresh store by `tests/scenario-golden.test.ts`. A line prefixed with
  `@<session>` runs as that lane, so one script holds both the Lead and the
  Peer; timestamps, paths and pids are normalised, so a diff in a golden is a
  change in behaviour. The four scripts cover the atomic fix, the delivery lane
  through dispatch, confirm, handback, attention and review, the sealed decision
  council, and the lesson loop itself. Scenarios are data: the improver adds one
  without writing test code, and an improver edit is accepted only when the
  replay still matches, or matches the change a lesson asked for, re-recorded
  with `MAESTRO_GOLDEN_UPDATE=1` in the same commit as the edit.

### Changed

- `maestro work done` takes the lease itself when no session holds the item,
  completing in one command (room d700 relay w8, decisions d720 and d721). The
  implicit claim runs the same blocker check and `work.start` gate chain as
  `maestro work start`, so a no-write lane still cannot take the lease through
  completion, and a lease another live session holds still raises
  `LEASE_HELD`. No `work.start` event is written for the implicit claim; the
  `work.done` event carries `claimedOnDone`. When a previous holder lost the
  lease, the completion text names that holder and the liveness reason the
  removed `LEASE_REQUIRED` error used to carry.
- The SLP recipe carries the self-improvement loop it all sits in (d40, d42,
  d43, d44): who may file a lesson and why a Peer's finding travels through its
  handback and the Lead, the threshold that starts a run rather than a
  correction firing one, the delivery lane on the strong rung followed by a
  challenge lane on the diverse rung, and the golden replay that gates an edit.

### Fixed

- The room's Lead start prompt named the rendered project view inside backticks,
  which a shell would have run as command substitution instead of passing as
  text.
- `.claude/`, `.codex/` and `.idea/` are ignored rather than tracked. The
  installer owns the harness wiring and the IDE file is per-checkout state; both
  were committed by accident with the lesson view.

## [0.112.0] - 2026-08-29

The team release. SLP gains a team dimension: a team is one Herdr workspace,
with one record holder, two supports that hold no records, and exactly one
channel back to the room.

### Added

- Teams (room d28, d29). A team is one Herdr workspace; a session reads its
  role from its agent name prefix and its team from the workspace it sits in,
  never from cwd. A team holds exactly one record holder, `supervisor-<team>`,
  beside `advisor-<team>` (read-only counsel for when it is stuck or the owner
  is away) and `observer-<team>`. One team cwd maps to exactly one workspace:
  an opener reuses a match from `herdr workspace list` before creating one,
  because a second workspace on the same cwd splits a team in half without
  saying so. The Supervisor room is its own workspace and opens no agent in it.
- `observer-<team>` and its watcher (room d33). `~/maestro/observer-watch.sh`
  is scaffolded executable beside the room templates and runs in the observer's
  own pane: it arms one `herdr agent wait` per team agent plus a five-minute
  sweep over the working ones, reads tails with
  `herdr agent read --source recent-unwrapped`, and prompts the model only when
  a tail matches a countable trigger. Judgment stays with the model, which
  reads further, checks the store under `MAESTRO_READ_ONLY=1`, and either sends
  one `[from observer][suspected]` line to the member that drifted or stays
  silent, keeping a once-per-issue ledger outside every store. The watcher is
  not a maestro process: no verb starts it, it opens no store, and it dies with
  its pane, so the A1 no-daemon gate still holds.
- `~/maestro/observer.md`, the room's template for opening an observer.
- The report target is a parameter (d719). A Lead reports its closed card to
  the record holder the relaying prompt named, so a Lead inside a team reports
  to that team's `supervisor-<team>` rather than past it to the room. The Lead
  still never searches for its supervisor.

### Changed

- The Supervisor holds the owner's authority in full (room d37). The three
  `IDENTITY.md` binding lines that read `none` now carry write authority
  (the owner's, external effects included), acceptance authority (the owner's,
  at the owner boundary; technical acceptance stays with the Lead unless the
  room takes a lane over), and a standing recovery lease in any team: the room
  may freeze work, override or supersede a team decision, redirect or replace a
  `supervisor-<team>` or a Lead, and order a correction. A code correction
  still goes through that team's Lead and its lanes. The binding gains an
  external-effect gate: a push, tag, release, publish, deploy, `maestro update`,
  remote, deletion, or machine-config change runs only after a locked room
  decision names the exact candidate and the verified evidence, never straight
  from a Lead's prompt, with the command and its output recorded (room d6).
- One prompt crosses a workspace boundary upward (room d36):
  `supervisor-<team>` reports to the room. Leads, advisors, observers and peers
  never prompt the room, and the room reaches a team through its
  `supervisor-<team>`, except for a Lead it opened and still owns.
- A misrouted report fails closed (room d35). A supervisor answers a
  `[from lead]` prompt from a Lead it does not own with exactly
  `not my supervisor: send to supervisor-<team>` and neither verifies nor
  records it, because absorbing it would leave that team's record holder never
  learning the work closed. Ownership is read from the Lead's `workspace_id`,
  never from cwd.
- A Lead reports every card opened from a `[from supervisor][intent]` prompt,
  whether or not it carries a room decision id, keyed on whichever record the
  prompt named. A relay that names no decision previously matched nothing, so
  the card closed unreported. `herdr agent prompt supervisor` is stated as the
  only channel to the room, so a Lead never hunts for the room with agent or
  dispatch listings.
- `--target-session` documentation names its value in the flag help, `cli.md`,
  and the role contract: the accepting session's harness session id, never the
  Herdr agent name. No validation added, because session ids are arbitrary
  strings.
- README, the roles and lanes concept pages, and the SLP scenarios guide carry
  the team model; the enforcement-claim registry records team membership,
  observer read scope, one workspace per team cwd, the clean room workspace,
  the upward channel, the misrouted report, the observer sensor, and the
  external-effect gate as soft-audited.

### Fixed

- `maestro update` scaffolds the room from the runtime it just swapped in. The
  process had imported `room.ts` before the swap, so a first update installed
  the new commit while rewriting `~/maestro` from the outgoing release and only
  a second update materialized the new text. Scaffolding now runs in a fresh
  process; a cache-busting import query does not work here, because Bun keys
  its module cache on the resolved path.
- `TARGET_MISMATCH` names its recovery path. `confirm` cannot repair a dispatch
  nobody can accept, so the message now names both exits, cancel and reopen
  with the accepting session's id or open pane-bound without the flag, and
  ships the same string as `fix` in the error data.

## [0.111.1] - 2026-08-29

### Changed

- Every Claude agent SLP starts now carries `--autocompact 250000` (owner
  order, room d24): the Model table's Claude cells, the Claude command strings
  in the lane and lead templates, and the `hm` shell function, which previously
  started the Supervisor with no flags at all. Codex command strings are
  unchanged, since Codex has no equivalent flag. `hm` takes the window but not
  a model: model names live in `OWNER.md`, and the `--kind` plus the flags
  after `--` are named as one owner edit point so switching to `--kind codex`
  does not leave Claude flags behind.

## [0.111.0] - 2026-08-29

The public-adoption release (d8). Maestro is now licensed, has a security
policy, and no longer executes code a repository carries.

### Added

- MIT `LICENSE` (owner choice, room d16), `SECURITY.md` with a private
  reporting channel and the boundaries a report is judged against, and
  `CONTRIBUTING.md` naming the bun-only toolchain, the test-first rule, and the
  A1-A3 gates CI enforces.
- Plugin trust boundary (d712, d713). A global or repository plugin executes
  only when `~/.maestro/trust.json` holds a grant matching its canonical path
  and a sha256 over every file in the artifact. `maestro plugin trust` and
  `plugin untrust` manage grants; `plugin add` trusts the bytes it just cloned
  and no longer imports them; `plugin new` scaffolds untrusted. An untrusted
  plugin is named from the filesystem and never imported, so `plugin list`
  executes nothing.
- `maestro handback review <h-id> --note <text>` (d17) records that the opener
  read a return packet and clears its `HANDBACK_UNREVIEWED` finding. Only the
  session that opened the dispatch may file it, and a second review is a no-op.
- PR CI over the trees the root suite never compiled: the desktop TypeScript
  build and tests, the desktop Rust crate on macOS, and the documentation site.
- A store records its schema generation in `PRAGMA user_version`, and a Maestro
  older than the store refuses every command with `STORE_TOO_NEW` rather than
  writing into a shape it does not know.

### Changed

- `scripts/install.sh` installs the newest pushed release tag by version order
  onto a `maestro-release` branch instead of the tip of `main` (d714).
  `MAESTRO_REF` remains the development escape hatch, and `maestro update`
  moves a pinned checkout tag to tag while every other branch keeps its
  upstream fast-forward. Pinning buys a release and a reproducible install; it
  is not tamper-proofing, because `install.sh` itself is fetched from `main`.
- The desktop data layer runs every verb under `MAESTRO_READ_ONLY=1`, so
  watching a store no longer writes a session row, heartbeats liveness, or
  loads the watched repository's plugins.
- A Lead reports a closed card carrying relayed room intent with one
  `[from lead][done w<id> re d<room-id>]` prompt (d22); `maestro brief` prints
  attention findings only, so a closure was otherwise invisible to the room.
- The `HANDBACK_UNREVIEWED` packet's smallest action is the review verb on
  every branch; the status-specific next move moved into its question.
- A lane's cwd decides which store it reads, so the lane procedure states the
  room lane's cwd and makes a lane compare its stored contract against the one
  it was sent before accepting (d717).

### Fixed

- `LEAD_COLLISION` missed a holder pair where one card was parentless and the
  other a child, so two sessions could hold active work in one repository with
  `maestro attention` reporting nothing (d21). A pair sharing a parent stays
  `SCOPE_COLLISION` alone, so one incident is still one packet.
- `STALLED_LEASE` raised nothing when the holder session was dead, leaving an
  abandoned card active forever; a dead holder now raises regardless of
  freshness, as an unreturned dispatch already did.
- `plugin list` reported an untrusted plugin twice, once as untrusted and again
  as a missing source.
- Tests 47 and 308 exceeded Bun's 5s default on an idle machine and now carry
  explicit timeouts.

## [0.110.0] - 2026-08-28

### Added

- `policy-card-budget` (d703): a removable policy on the new `work.add` gate
  that refuses a new card while the store already holds `limit` (default 3)
  open cards with no live holder and no accepted dispatch; enabled here.
  lane.md: a finding returned in a handback is closed by that handback and
  becomes a card only when it is the next thing the Lead will do.
- Declared councils (d706): `dispatch open --council-members <n>` and
  `--council-anchor <id>` record membership instead of inferring it from
  timing; the seal is a property of the declared council, whatever order the
  lanes open and return. One handback per dispatch is now a store constraint,
  and only the session that opened a dispatch may cancel it.
- Enforcement registry: the boundary table in `concepts/lanes.md` gives every
  row an id and cites the test that attacks it, or says `soft-audited`;
  meta-tests refuse a row without an attacking test and an SLP mechanism
  token that no row claims.
- Roles travel in pane names (d709): the room finds a repository Lead only as
  the Herdr agent it started as `lead-<repo basename>`, the Lead starts each
  lane as `peer-<dispatch id>` after `dispatch open --pane`, a peer-named
  session refuses any prompt that is not its stored contract, and the hook
  brief prints a store-derived `role:` line on every prompt (open dispatch
  ids, closed ones as a count; a returned holder is still a peer). The
  repository mirror block names the Lead the same way.
- The Supervisor room is a recorded store fact: the installer writes
  `meta.kind=room` into the room store; `doctor` applies the room contract
  there (files, registry, hooks, deny list, store) and never prescribes
  `maestro install`; `install` and `uninstall` refuse with `INSTALL_IN_ROOM`;
  the room hook brief carries a Supervisor intake line; the room `AGENTS.md`
  names the repository-only verbs.
- SLP Model reference (d711, guidance only): four rungs (cheap, strong,
  diverse, lead) with dated per-harness examples the owner keeps current in
  `OWNER.md`, a thinking level per lane, and the effort flags to pass; the
  Lead picks a lane's model the way it picks a sub-agent's, the room picks the
  Lead's model, nothing records or enforces the choice.

### Changed

- Session identity (d705) is never adopted from an incidental signal: without
  an explicit id a process mints `anon-<uuid>`; the pid stays liveness-only.
- Read-only opens fall back to a `query_only` handle for a cleanly closed WAL
  store, so declared-pure verbs answer the same with or without the sidecars.
- The Peer `PreToolUse` deny now covers a session on any dispatch row in any
  state, matching the role line.
- lane.md: a lane never talks to the Lead through the terminal; its returns
  are the handback and `--request`.

### Fixed

- `work cancel` on a parent cascades to its open or active descendants in one
  transaction with a prefixed reason and one event per row.
- `work add` records the session, so a session whose only verb was `work add`
  appears in `status --live`.
- `dispatch confirm` accepts a targeted dispatch already held by the named
  session instead of failing with `CLAIM_MISMATCH`.
- The `role:` line no longer lists every dispatch the Lead ever opened.

## [0.109.0] - 2026-08-28

### Added

- `scripts/install.sh`: one-command source install
  (`curl -fsSL .../scripts/install.sh | sh`) that clones the repository into
  `~/.maestro/source` and runs the installer from it, so `maestro update`
  keeps following that checkout; `install.sh --help`; a Bun 1.4 floor.
- Expanded SLP with a no-write shadow lane, explicit `COUNCIL_REQUEST`
  handbacks, sealed council cross-examination, one Lead per scope, and
  searchable Lead handoff receipts; `bundle open` refuses a successor whose
  handoff packet still holds placeholders.
- Bound the single Supervisor's scope and authority in `IDENTITY.md`, deny
  Claude sub-agent tools in the Supervisor room, and seed `OWNER.md` with the
  interview questions the room asks on its first session.
- `~/maestro/lead.md`: the Supervisor hands owner intent to a repository Lead
  through Herdr, prompting a live Lead or starting one, without writing to the
  project store.
- The intake contract (d700): the Lead scores the ROI questions from the
  repository and the prompt, asks at most one owner-boundary question, and
  announces the score, the route, the deciding fact, and the adjacent route
  not taken with the phrase that switches to it.
- Attention kinds `LEAD_COLLISION`, `HUMAN_DECISION_REQUIRED` (from
  `decision draft --needs-owner`), and `DECISION_REVIEW_DUE` (from
  `decision lock --review-at`); `SCOPE_COLLISION` now also compares the
  declared scopes of open delivery dispatches across work items.
- Typed return details: `handback file --request` is required for
  `BLOCKED`, `DEPENDENCY_REQUEST`, `COUNCIL_REQUEST`, and `REOPEN_REQUEST`,
  and `HANDBACK_UNREVIEWED` names the recovery path per status; optional
  `--candidate` on `handback file` and `work done`; `--dissent` on decisions.
- `dispatch confirm`: an untargeted dispatch accept records a claim that only
  the opener can confirm before the lane can work or return.
- A Claude `PreToolUse` hook denies sub-agents to a session that holds an
  accepted open dispatch; Leads and Codex are unaffected.
- `install` and `update` warn, and treat unreadable registered repositories as
  unsafe, before replacing the shared runtime.
- Method skills carry a `review-date`; `maestro doctor` reports overdue ones.
- Docs: an owner-seat SLP scenarios guide, an enforced-versus-soft-audited
  boundary table, build-time Mermaid diagrams with no runtime CDN dependency.

### Changed

- Cross-role decisions now use Herdr for transport and Maestro decisions or
  work notes as the durable record; one dispatch ends with exactly one
  handback (d697).
- Repeated failures now route Peer-held work to the Lead and Lead-held work to
  the Supervisor.
- `decision draft --work` warns when that work's council is still sealed; the
  recipe forbids storing the Lead's view before first views return.
- The managed instruction block names the repository's own `AGENTS.md` and
  `CLAUDE.md` as its Workspace Protocol.
- Documented quickfix, Light, and Full method tiers with explicit handoff and
  evidence boundaries.

### Fixed

- Sealed council returns are hidden from `handback list --json` and attention;
  a no-write lane holder cannot take the work lease; `--atomic-reason` is only
  written when `work start` succeeds; `update` treats untracked `src/` and
  `bin/` files as dirt; the doctor reads Codex hook trust from
  `~/.codex/config.toml`.

## [0.108.0] - 2026-08-27

### Added

- Rebuilt Maestro in TypeScript on Bun around a mechanism-only kernel, removable
  verb and policy plugins, and prompt-first Markdown recipes and skills.
- Added durable work, decisions, bundles, dispatches, handbacks, councils,
  attention packets, observer mode, a cross-repository brief, and the
  Supervisor, Lead, and Peer role model.
- Added source-checkout installation, fast-forward-only updates, read-only
  diagnostics, repository uninstall, a private Supervisor room, and four
  installed method skills.
- Added a bounded stdio MCP interface for finding and running Maestro verbs.
- Added read-only import of Rust-era stores plus idempotent promotion of legacy
  work, decisions, supersession links, receipts, and archived snapshots.

### Changed

- Coordination lanes now use Herdr panes for agent lifecycle and wake-up while
  Maestro remains the durable contract and evidence record.
- Attention is computed when read instead of delivered through a daemon or
  mailbox. Returned but unreviewed handbacks now receive immediate attention.
- The Rust-era stores are preserved under `legacy/rust/` for import and
  provenance.

### Fixed

- Serialized store transitions and ID allocation so concurrent work, decision,
  and dispatch operations cannot lose leases, collide IDs, or leak raw SQLite
  errors.
- Scoped council membership to the current concurrent generation and applied
  decision supersession only when the replacement locks.
- Rejected blank required arguments and invalid lane names with actionable
  errors.
- Hardened installer source trust, symlink boundaries, configuration writes,
  file permissions, rollback behavior, and runtime restamping.
- Made observer search fail closed when its index cannot be refreshed.
- Validated malformed MCP frames without terminating the server.
- Preserved native chronology and evidence when Rust data is promoted, including
  repeated promotion and missing-receipt handling.
- Corrected lane session resolution, handback status guidance, and command
  contracts in generated documentation.
