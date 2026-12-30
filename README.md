# maestro

Maestro helps you find the reasoning behind code and check the evidence for a change.
Start with a domain, a file or a test. Keep decisions, business rules,
architecture and plans alongside their rationale. Follow them to recorded
checks, counterexamples and experiments. A tracker is optional for work
that spans sessions. Everything lives in ordinary files and Git history.

It is a command line tool written in TypeScript. It runs on
[Bun](https://bun.sh) on macOS, Linux and Windows, and has no dependencies.

## Install and update

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.ps1 | iex
```

Both need `git` and Bun 1.4 or newer, and both install the newest release.
Run the same line again to update. The shell script keeps a checkout in
`~/.maestro/source` and puts a `maestro` command in `~/.local/bin`; the
PowerShell script uses `bun add -g`. `MAESTRO_REF` installs a branch or tag
of your choice, and `MAESTRO_SOURCE_DIR` moves the checkout.

Then tell maestro who you are; without this it uses your login name:

```sh
mkdir -p ~/maestro && echo "Ada" > ~/maestro/owner
```

## Explore a project

From a Git checkout with a commit, start with the project or a question.

```sh
maestro project
maestro why "retry"
maestro why src/items.ts --at HEAD --json
maestro project payments --html > review.html
maestro verify "retry" --topic payments
maestro impact --domain payments --from HEAD~1 --to HEAD
```

Read working files by default or select a revision with `--at`. Only
`--topic` adds the existing local topic. The offline Explorer lets you
search Knowledge, Verification, History and Sources and export a draft.
Keep the page private until you review its excerpts.

To keep a new rule, preview its Markdown and repeat with `--save` to
create `maestro/payments/d7.md` without overwriting an existing decision.

```sh
echo '{"title":"Replay","body":"The service must deduplicate retries.","rationale":"A retry may reach a different gateway."}' | maestro record payments rule d7 --stdin
```

Saving, reviewing and sharing are separate actions. With `--trusted`,
you specify a reviewed ancestor commit whose knowledge the project accepts.
Candidate edits remain proposals. No store migration is needed.

Use `why --draft` with a query to print a proposed decision. Use
`verify --require` with an independently selected policy and trusted
run data to distinguish a pass, a failure and an unresolved question.
[Examples, evidence format and exit codes](site/src/content/docs/reference/cli.md#knowledge-and-verification).

## Tell your agent

Maestro loads nothing into a session. An agent uses it because your
instructions say so. Put this in the file your agent reads at the start of a
session (`AGENTS.md`, `CLAUDE.md`), as it is or in your own words:

```markdown
## Work records

- Work that will not finish in this session gets a tracker: `maestro new tracker "<title>" --topic <slug> --goal "<outcome>"`, one `maestro item add "<piece>" --topic <slug>` per piece, and `maestro rule "<text>" --topic <slug>` for every constraint or decision the owner states that the code does not show. Close a piece with `maestro check <n> "<command>" --topic <slug>`, then `maestro item state <n> done --topic <slug>`.
- At the start of a session, run `maestro show`, then `maestro show <topic>` for each tracker it lists, before asking what to do: an open tracker holds the goals, the rules and what is left.
- `maestro help` is the whole reference.
```

This is the text that was measured below.

## The model

| Kind | Life | Read by default by |
|---|---|---|
| `tracker` | living | everyone |
| `ref` | living | everyone |
| `report`, `decision`, `prototype` | ephemeral | you |
| `brief`, `investigation` | ephemeral | the agent |

An ephemeral artifact waits until its reader has acted, then it is ended with
`maestro done`; what was not kept goes to the Trash. A living one has an
owner and a date it was last refreshed.

A tracker is one initiative: goals, rules, numbered items and a change log.
`maestro check` runs a command at the checkout root and records its exit
code, the commit and the end of its output. An item is closed only with a
check that passed at the current commit, or with a statement. Under an item
the tracker also says when its check was never seen failing, and when it
failed and then passed at the same commit with nothing changed in the tree:
both are worth a second look before you trust the green.

```sh
maestro new tracker "Parser rewrite" --topic parser --goal "streaming input"
maestro rule "the public API does not change" --topic parser
maestro item add "tokenizer" --topic parser
maestro check 1 "bun test tests/tokenizer.test.ts" --topic parser
maestro item state 1 done --topic parser
maestro new report "Tokenizer benchmark" --topic parser
maestro show parser              # goals, rules, active items and live artifacts
maestro queue                    # what waits on you, across every store
maestro overview                 # the same, and more, as one page
```

`maestro help` is the whole reference, on one page.

## Where the files are

Artifacts live in `.maestro/topic/<slug>/` of a repository's main checkout,
shared by its worktrees and normally git-ignored. Outside a repository, or
with `--home`, the store is `~/maestro`. `scratch/` inside a topic is never
read.

Ended artifacts go to the system's own Trash: `~/.Trash` on macOS, the XDG
home trash on Linux, the Recycle Bin on Windows. `MAESTRO_TRASH` names a
folder to use instead.

## Work on another machine

A store that is git-ignored does not travel with the repository. A pack
carries a tracker's items to a machine that does not have the store, as one
file an agent can read, and brings the answers back:

```sh
maestro pack parser --item 1     # prints the path of the pack
# on the other machine: the agent does the work and fills in the Return
# block at the end of the file; the file comes back
maestro unpack <file>            # applies the Return block to the tracker
```

`maestro pack --branch --plain` commits the pack to `.maestro-pack/` on the
current branch instead, for a machine that only sees the repository, and
`maestro unpack --branch` applies what came back. The pack stays readable in
that branch's history, so keep such a branch off public remotes. Maestro
never pushes.

### Encrypted packs

A tracker can hold things that must not sit readable in a branch or a chat:
names, internal URLs, a customer's data. `--to <name>` encrypts the pack for
that machine, and `--branch` refuses to commit a pack that is neither
encrypted nor marked `--plain`.

For a cloud environment, which keeps no files between runs:

```sh
maestro key new cloud
# prints one line starting with maestro-secret-: store it as the secret
# MAESTRO_KEY of that environment and of no other, and add the install line
# to the environment's setup script
maestro pack parser --to cloud --branch
git push
```

The agent there finds a file whose first lines say, in plain text, what to
do: `maestro open <file>.md.enc`, do the work, write the report, `maestro
seal <file>.open.md`, commit the `.md.enc`. It needs nothing but the
`MAESTRO_KEY` already in its environment. Back home:

```sh
git pull
maestro unpack --branch
```

Between two machines of your own, each has a key in `~/maestro/key`, made on
first use. `maestro key` prints the public half; give it to the other side
with `maestro key add <name> <public key>`, on both machines.

A sealed return is applied only when a machine the pack was sent to sealed
it, and only to the items that pack carried. What the encryption does and
does not give is in [`SECURITY.md`](SECURITY.md).

## Why Maestro exists

An agent can trace a retry through the code. It may have no way to discover
why the service owns duplicate-charge protection, which alternative the team
rejected, or whether anyone tried the change on a phone.

Keep those answers close to the project. A comment, commit or existing
decision can be enough. When a test passes, record the revision and what
actually ran. When an experiment fails, keep the result if it could change
the next decision.

Earlier versions through 0.131 prescribed a workflow with review gates,
skills, hooks and session context. Version 1.0 kept the record in plain
files and left the method to the agent. Version 1.1 lets a reader follow
that record from a question to the source and check the evidence separately.
A tracker is optional.

### How to review verification

- **Lean.** Identify the behavior each check protects before dropping it.
- **Fast.** Measure time to the first useful failure separately from total time.
- **Robust.** Reproduce the failure and distinguish a broken runner from a
  failed assertion.
- **Learn.** Keep the comparison, limitations and conditions for trying again.

These are questions for a review. Maestro does not install a test runner or
inject a workflow into a session.

### What was measured in 1.0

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
| maestro 1.0, the three lines above | 3 of 3 | the tracker | 246 tokens |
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

## Coming from maestro 0.131 or earlier

This maestro replaces the SQLite one. `work`, `decision`, `topic`, the
session hooks, the skills and the recipes are gone. The old `maestro update`
does not bring you here: you stay on 0.131 until you run the install line
above.

When you do, the old version stays available as `maestro-legacy` and nothing
of yours is changed. Moving is a separate command, and it shows what it would
do before it does anything:

```sh
maestro migrate --all            # every registered repository, then ~/maestro
maestro migrate --all --apply
```

For each store it writes the old work items and decisions to read-only
markdown under `.maestro/old/`, carries the open items of the last 30 days
(`--since YYYY-MM-DD` moves the date) into a tracker named `common`, and removes what the old install wired in:
its hook files and hook entries in `.claude/settings.json` and
`.codex/hooks.json`, and its block in `AGENTS.md` and `CLAUDE.md`. The run for
`~/maestro` also moves the old skills and their links, the old method files,
the runtime copy and `maestro-legacy` to the Trash. The SQLite files
themselves (`store.db`, `maestro.db`) are never touched. Without `--all`,
`maestro migrate` handles the repository you are in, and `--home` handles
`~/maestro`.

## Contributing, security, and license

Contributions follow the toolchain, layout, and checks in
[`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md). Report a
suspected vulnerability through the private channel in
[`SECURITY.md`](SECURITY.md), never a public issue. Third-party code in the
overview page is listed in [`THIRD_PARTY.md`](THIRD_PARTY.md). Maestro is
released under the MIT license; see [`LICENSE`](LICENSE).
