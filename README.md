# Maestro

**Find out why the code works this way, what must stay true, and what the tests actually showed.**

Maestro is a CLI and offline Explorer for people and coding agents. It reads a Git checkout, connects project decisions to their sources and surfaces verification evidence. You can start with a file, a domain or a question. No setup inside the project is required.

[Install](#install-and-update) · [Try it](#start-with-a-question) · [CLI reference](site/src/content/docs/reference/cli.md) · [Releases](https://github.com/ReinaMacCredy/maestro/releases)

## What survives the next model?

I built Maestro to help coding agents manage their work. I gave them workflows, review gates, recipes, skills and a memory index. As models got better at planning and checking their own work, I kept asking which parts I would build again.

> If tomorrow's model were ten times more capable, what would we still need to tell it?

Imagine a payment service that rejects duplicate charges. A mobile client now coordinates retries. Can we move duplicate protection into the app?

An agent can trace the retry path. The reason for keeping the check in the service might be buried in a decision from six months ago. A retry can reach a different gateway. Every client needs the same guarantee. And the last passing test might cover only the web client, two revisions ago.

Those are three different things worth keeping together. **What we decided, why we decided it, and how far the evidence reaches.**

Maestro 1.0 moved the work record into plain files. In 1.1, project knowledge and verification are the two starting points. Tracking work across sessions is optional.

```text
                     Maestro
                        |
                 Project Context
                        |
           +------------+------------+
           |                         |
       Knowledge                Verification
           |                         |
       Principles                   Lean
       Goals                        Fast
       Decisions                    Robust
       Business Rules               Learn
       Architecture                  |
       Specs & Plans                 |
       Rationale                     |
           |                         |
           +------------+------------+
                        |
                Evidence & History
                        |
              Human & Agent Access
                        |
             Work Tracking (optional)
```

**Let the model own the method. Let the project keep the knowledge.**

## Install and update

You'll need Git and [Bun](https://bun.sh) 1.4 or newer. The TypeScript CLI has no runtime package dependencies.

**macOS and Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
```

**Windows PowerShell**

```powershell
irm https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.ps1 | iex
```

Run the same command to update to the latest release. Set `MAESTRO_REF` to select a tag or branch. The shell installer puts the command in `~/.local/bin` and the checkout in `~/.maestro/source` unless you set `MAESTRO_SOURCE_DIR`. Windows uses `bun add -g`.

Already on 1.0? Your files work in place. For SQLite versions through 0.131, [preview the migration](#upgrading-from-0131-or-earlier) first.

## Start with a question

In a Git repository with at least one commit, try these commands. Replace the example path and search term with ones from your project.

```sh
maestro project
maestro why "retry"
maestro why src/payment.ts --at HEAD --json
maestro verify "retry"
```

`project` opens with project records and introductory documents. `why` looks for matching source excerpts, related records and Git history. `verify` puts evidence first. A search hit is a lead. Open the original before treating it as a rule.

By default you see tracked working files and local project records. Use `--at` to read a fixed Git revision. `why` also shows matching notes and decisions from every local topic, open or closed, newest first. They are outside Git, so `--at`, `--html` and `--draft` leave them out. Every word must match, so retry with fewer or different words. Add `--topic payments` instead to include notes and recorded checks from one local topic.

For a searchable offline page, redirect the output to a fresh private file and open it in a browser.

```sh
maestro project --html > review.html
```

Explore Knowledge, Verification, History and Sources. You can edit a draft, inspect the diff and download a proposal. The page contains the underlying excerpts even after filtering. Review what it contains before sharing.

## Knowledge

**Keep the reasoning that someone would otherwise have to rediscover.** A code comment, an existing spec or a commit message may already say enough. Link to it. When the reason is missing, record it next to the project.

For example, preview a business rule in a POSIX shell.

```sh
rule='{"title":"One charge per retry","body":"The service must prevent duplicate charges.","mode":"must","key":"dedup","rationale":"Retries can reach different gateways.","sources":["src/payment.ts#L1"]}'
printf '%s\n' "$rule" | maestro record payments rule d7 --stdin
```

In the same shell, review the preview, then save it and look it up from either direction.

```sh
printf '%s\n' "$rule" | maestro record payments rule d7 --stdin --save
maestro why payments/d7
maestro why src/payment.ts
```

This creates `maestro/payments/d7.md`. A different record at the same path blocks the write. Review and commit the Markdown through your usual Git process. Anyone can read it without Maestro.

### Review a change

A decision that mobile **may** coordinate retries can coexist with the rule that the service **must** prevent duplicate charges. Give independent claims separate keys. Use `replaces` for explicit supersession within a key and `platform` for exceptions.

```sh
maestro impact --domain payments --from HEAD~1 --to HEAD
maestro project payments --at HEAD --trusted "$REVIEWED_COMMIT" --platform web
```

`impact` follows declared links and changed source paths between two revisions. For `--trusted`, supply the full SHA of an independently reviewed ancestor whose knowledge the project accepts. Without that pin, knowledge is proposed. If a candidate changes or removes a reviewed rule, you can still see the reviewed version. Maestro cannot authenticate who approved it.

## Verification

**A closed task, an accepted rule and a passing test are independent facts.** Keep the result of a failed check visible even after the task closes.

| Question | What Maestro shows |
| --- | --- |
| **Lean** · What does each check protect? | Tests linked to each record, recorded counterexamples and gaps. |
| **Fast** · How soon did we learn something useful? | Time to first failure and total duration for comparable runs. |
| **Robust** · What could disprove the claim? | Failures, setup errors, skipped checks and historical observations with their scope. |
| **Learn** · What should we try next time? | Experiments with a hypothesis, results, limitations and a reason to revisit them. |

Record observations and experiments with `maestro record`. A web result from an earlier revision remains useful history. It cannot establish that today's mobile build passed.

For a specific requirement, supply a policy blob from a trusted base and a run packet from a producer you trust.

```sh
policy=$(git rev-parse "$TRUSTED_BASE:checks/retry.json")
maestro verify retry --at "$TESTED_COMMIT" --platform web \
  --require duplicate --policy "$policy" --stdin --json < runs.json
```

A normal read can succeed with missing evidence. With `--require`, exit 0 means every required case passed, 3 means unresolved and 4 means a definite failure. Maestro evaluates supplied observations. You control the runner, the policy and the merge decision.

[Record formats, example runs, handoff and exit codes](site/src/content/docs/reference/cli.md#knowledge-and-verification)

## Working with an agent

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

### Optional work tracking

For a change that spans sessions, keep the goal, constraints and remaining work in a local topic. This example assumes a new tracker and an existing test.

```sh
maestro new tracker "Retry handling" --topic payments --goal "One charge per retry"
maestro item add "Exercise a replay through a second gateway" --topic payments
maestro check 1 "bun test tests/retry.test.ts" --topic payments
maestro item state 1 done --topic payments
maestro show payments
```

`check` executes the command you give it at the checkout root. It records the exit code, commit and output tail. Closing an item requires a passing check at the current commit or an explicit statement. Use `maestro queue` for pending reviews and `maestro overview` for the cross-project page.

| Where | What belongs there |
| --- | --- |
| `maestro/<domain>/<id>.md` | Optional knowledge and evidence you can review and commit with the code. |
| `.maestro/topic/<slug>/` | Local trackers, reports, references and drafts shared by worktrees of the main checkout. Normally Git-ignored. |
| `~/maestro/` | The home store for local artifacts outside a repository or with `--home`. |

Trackers and references stay until retired. Temporary reports, briefs, decisions, prototypes and investigations wait for their reader. When you end one with `maestro done`, unkept files go to the system Trash. Use `MAESTRO_OWNER` or `~/maestro/owner` to override your login name.

To carry selected work to another machine, use `maestro pack` and `maestro unpack`. A plain pack committed to a branch stays in Git history. Use `--to` for an encrypted pack and keep private keys out of the repository.

[Artifacts and trackers](site/src/content/docs/concepts/artifacts-and-trackers.md) · [Packs and keys](site/src/content/docs/guides/another-machine.md) · [Security model](SECURITY.md)

## What we measured in 1.0

In a two-session invoice task, the second session had to recover four accounting rules missing from the code. With Claude Code's auto memory enabled, every setup recovered all four rules in all three trials, including the one with no instructions. The fixed instruction cost fell from about 5,400 tokens for 0.131 to 246 for 1.0. A one-line request to keep a notes file used 92.

In a follow-up with auto memory disabled, the tracker and notes file each succeeded three times out of three. The unprompted setup succeeded twice. One task on one model cannot establish a general advantage. The experiment predates the 1.1 project commands and the guidance above.

[Original experiment, token counts and limitations](site/src/content/docs/why-1-0.md)

## Upgrading from 0.131 or earlier

The old updater stays on the SQLite line. Install the current CLI, then preview the registered repositories and home store.

```sh
maestro migrate --all
```

Review the plan before running `maestro migrate --all --apply`. Migration exports work and decisions to Markdown, carries recent open repository items into the common tracker and removes legacy hooks and instruction blocks. The home pass also retires old skills and runtime files. The SQLite files stay in place. Use `--since YYYY-MM-DD` to change the default 30-day cutoff.

[Migration guide](site/src/content/docs/guides/migrate.md) · [Troubleshooting](site/src/content/docs/troubleshooting.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for the toolchain and checks. Report vulnerabilities privately through [SECURITY.md](SECURITY.md). See [third-party notices](THIRD_PARTY.md) and the [MIT license](LICENSE).
