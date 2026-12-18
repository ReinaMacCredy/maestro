import { expect, test } from "bun:test";
import { join } from "node:path";
import { builtInPlugins } from "../src/plugins/index.ts";
import { scaffoldHub } from "../src/plugins/hub-files.ts";
import { skillNames } from "../src/plugins/skills.ts";
import { runCli, withFixture } from "./helpers.ts";

function documentedCommands(readme: string): string[][] {
  const verbTour = readme.match(/## Verb tour\n([\s\S]*?)(?=\n## )/)?.[1] ?? "";
  return [...verbTour.matchAll(/`([^`]+)`/g)]
    .map((match) => (match[1] ?? "").replaceAll(/\s+/g, " ").trim())
    .filter((value) => value.startsWith("maestro "))
    .flatMap((value) => {
      const args = value.split(" ").slice(1).filter((arg) => !/^<[^>]+>$/.test(arg));
      const alternatives = args.findIndex((arg) => arg.includes("|"));
      if (alternatives < 0) return [args];
      return (args[alternatives] as string).split("|").map((alternative) =>
        args.map((arg, index) => index === alternatives ? alternative : arg)
      );
    });
}

test("309 [lint] every README verb-tour command resolves through CLI help", async () => {
  // Proves documentation-to-registry resolution, not valid-fixture execution of each command family.
  const readme = await Bun.file(join(import.meta.dir, "..", "README.md")).text();
  const commands = documentedCommands(readme);

  await withFixture(async (fixture) => {
    for (const command of commands) {
      const args = command[0]?.startsWith("-") || command[0] === "help"
        ? command
        : ["help", ...command];
      const result = await runCli(fixture, args);
      expect({ command: command.join(" "), exitCode: result.exitCode }).toEqual({
        command: command.join(" "),
        exitCode: 0,
      });
    }
  });
  // 17 documented commands, one CLI process each, serially: 1.38s on an idle
  // machine (junit reporter, three runs, 1.32 to 1.39). The default 5000ms
  // tolerates a 3.6x slowdown and nothing more, and it ran out once during a
  // release gate while several agents shared the machine. 30s keeps the test
  // honest about a genuine hang while surviving the contention this repository
  // actually works under.
}, 30_000);

test("d931 [lint] every maestro work subverb the review recipe and WORKFLOW.md name resolves through CLI help, and neither names a retired one (d937)", async () => {
  const plugins = join(import.meta.dir, "..", "src", "plugins");
  const named = new Set<string>();
  for (const path of ["recipes/review.md", "resources/WORKFLOW.md"]) {
    const text = await Bun.file(join(plugins, path)).text();
    for (const match of text.matchAll(/`maestro work ([a-z]+)/g)) named.add(match[1] ?? "");
  }
  expect([...named]).toEqual(expect.arrayContaining(["note", "show"]));
  for (const retired of ["review", "verdict"]) expect({ retired, named: named.has(retired) }).toEqual({ retired, named: false });

  await withFixture(async (fixture) => {
    for (const subverb of named) {
      const result = await runCli(fixture, ["help", "work", subverb]);
      expect({ subverb, exitCode: result.exitCode }).toEqual({ subverb, exitCode: 0 });
    }
  });
}, 30_000);

test("310 [lint] the CLI reference documents the retired glossary, memory, --local and HUB_UNAVAILABLE, and read-only mode documents --local", async () => {
  const docsRoot = join(import.meta.dir, "..", "site", "src", "content", "docs");
  const readOnlyMode = await Bun.file(join(docsRoot, "guides", "read-only-mode.md")).text();
  const reference = await Bun.file(join(docsRoot, "reference", "cli.md")).text();
  for (const documented of ["define a word where it is used", "### `memory`", "--local", "HUB_UNAVAILABLE"]) {
    expect(reference).toContain(documented);
  }
  expect(readOnlyMode).toContain("--local");
});

test("311 [lint] no team plugin is registered or shipped, slp included", async () => {
  const root = join(import.meta.dir, "..");
  const pluginNames = builtInPlugins.map((plugin) => plugin.name);
  for (const retired of ["slp", "team", "team-runtime", "team-observer", "team-sensor", "team-advisor"]) {
    expect(pluginNames).not.toContain(retired);
    expect(await Bun.file(join(root, "src", "plugins", `${retired}.ts`)).exists()).toBe(false);
  }
});

test("312 [lint] shipped text names slp or herdr only in the install retire list, and the prompts name no team role or pane", async () => {
  const plugins = join(import.meta.dir, "..", "src", "plugins");
  const named: string[] = [];
  for await (const path of new Bun.Glob("**/*").scan({ cwd: plugins })) {
    if (/herdr|\bslp\b/i.test(await Bun.file(join(plugins, path)).text())) named.push(path);
  }
  expect(named.sort()).toEqual(["install.ts"]);
  for (const path of [
    "resources/WORKFLOW.md",
    "resources/ANTI_PATTERN.md",
    "skills/maestro-work/SKILL.md",
    "skills/maestro-work/references/writer.md",
    "skills/maestro-council/SKILL.md",
    "skills/maestro-council/references/report-format.md",
    "skills/maestro-design/SKILL.md",
    "skills/maestro-verify/SKILL.md",
    "recipes/shipping.md",
    "recipes/worktree.md",
    "recipes/figure-it-out.md",
    "recipes/multi-phase-plan.md",
  ]) {
    const text = await Bun.file(join(plugins, path)).text();
    const roles = [...text.matchAll(/\b(?:Lead|Supervisor)\b|\b(?:[Pp]eers?|[Pp]anes?)\b/g)].map((match) => match[0]);
    expect({ path, roles }).toEqual({ path, roles: [] });
  }
});

test("576 [lint] non-SLP procedures share one risk-based workflow without mandatory test generation", async () => {
  // Proves the shipped instructions and scaffold, not an agent's compliance.
  const root = join(import.meta.dir, "..", "src", "plugins");
  const workflow = await Bun.file(join(root, "resources", "WORKFLOW.md")).text();
  for (const heading of ["## Record depth", "## Authorization boundaries", "## Decisions and readiness", "## Testing discipline", "## Recovery and verification", "## Completion and delivery"]) {
    expect(sectionOf(workflow, heading).trim().length).toBeGreaterThan(0);
  }
  const recordDepth = sectionOf(workflow, "## Record depth").replaceAll(/\s+/g, " ");
  expect(recordDepth).toContain("Read-only reconnaissance comes before choosing the record");
  expect(recordDepth).toContain("A context reset, session change, or failed attempt alone is not a reason to open SPEC.md and VERIFY.md");
  const testing = sectionOf(workflow, "## Testing discipline");
  expect(testing).toContain("Verification is required; new tests are not");
  expect(testing).toContain("Which plausible wrong implementation would this catch");
  expect(testing).toContain("Reuse or extend existing tests first");
  expect(testing).toContain("Stop when acceptance and in-scope risks have sufficient evidence");
  expect(testing).toContain("A bug needs a reproduction, not a new test");
  expect(testing).toContain("A small behavior change is proven by one run of the product");
  const authority = sectionOf(workflow, "## Authorization boundaries");
  expect(authority).toContain("original user instruction");
  expect(authority).toContain("host permissions");
  expect(authority).toContain("push, merge, release, deploy");
  const recovery = sectionOf(workflow, "## Recovery and verification");
  expect(recovery).toContain("not proof of a design flaw");
  expect(recovery).toContain("equivalent measurement");
  expect(sectionOf(workflow, "## Completion and delivery")).toContain("awaiting delivery approval");

  for (const path of [
    ...["topic", "design", "work", "verify"].map((name) => `skills/maestro-${name}/SKILL.md`),
    "skills/maestro-design/references/grilling.md",
    "skills/maestro-design/references/domain-modeling.md",
    "recipes/bug-fix.md",
  ]) {
    const text = await Bun.file(join(root, path)).text();
    expect({ path, canonical: text.includes("~/maestro/WORKFLOW.md") }).toEqual({ path, canonical: true });
    expect(text).not.toMatch(/before any recon|No tests beyond the SPEC|A never-red test proves nothing|Every settled fork gets a decision|Authorization does not travel|every behavior in scope has a\s+red test|More than\s+two open forks|sessions, a Full trigger/i);
  }

  await withFixture(async (fixture) => {
    await scaffoldHub(fixture.home);
    expect(await Bun.file(join(fixture.home, "maestro", "WORKFLOW.md")).text()).toBe(workflow);
    const opened = await runCli(fixture, ["topic", "open", "tier-lint"]);
    expect(opened.exitCode).toBe(0);
    const spec = await Bun.file(join(fixture.repo, ".maestro", "topic", "tier-lint", "SPEC.md")).text();
    expect(spec).toContain("~/maestro/WORKFLOW.md#testing-discipline");
    expect(spec).not.toContain("Full tier only");
    expect(sectionOf(spec, "## Decisions")).toContain("maestro topic show tier-lint");
    expect(sectionOf(spec, "## Anti-goals")).toContain("matching VERIFY.md check");
  });
});

test("645 [lint] memory help and WORKFLOW.md state the any-cwd rule; uninstall help names hub forget (UX F help findings, F10)", async () => {
  const workflow = await Bun.file(join(import.meta.dir, "..", "src", "plugins", "resources", "WORKFLOW.md")).text();
  const memory = workflow.match(/## Memory\n\n([\s\S]*?)\n\n## /)?.[1] ?? "";
  expect(memory).toContain("from any cwd");
  expect(memory).not.toContain("runs from `~/maestro`");
  await withFixture(async (fixture) => {
    const help = await runCli(fixture, ["help", "memory"]);
    expect(help.stdout.split("\n")[0]).toMatch(/^memory {2,}.*from any cwd/);
    expect(help.stdout).not.toContain("retract from the Hub");
    for (const args of [["help", "uninstall"], ["uninstall", "--help"]]) {
      const uninstall = await runCli(fixture, args);
      expect(uninstall.stdout).toContain("maestro hub forget <path>");
    }
  });
});

const skillsRoot = join(import.meta.dir, "..", "src", "plugins", "skills");

function sectionOf(text: string, heading: string): string {
  const start = text.indexOf(heading);
  expect({ heading, found: start >= 0 }).toEqual({ heading, found: true });
  const rest = text.slice(start + heading.length);
  const next = rest.search(/\n##+ /);
  return next >= 0 ? rest.slice(0, next) : rest;
}

test("648 [lint] wayfinder: fog notes carry evidence and are cleared by note, an example is one instance, the owner sets the pace (doctrine review 1-4)", async () => {
  const wayfinder = await Bun.file(join(skillsRoot, "maestro-design", "references", "wayfinder.md")).text();
  const fog = sectionOf(wayfinder, "## Fog of war");
  expect(fog).toContain("unverified");
  expect(fog).toMatch(/re-check/);
  expect(wayfinder).not.toContain("drop the fog note");
  expect(fog).toContain("fog cleared by <id>");
  const chart = sectionOf(wayfinder, "### Chart the map");
  const stepOne = chart.split(/\n2\. /)[0] ?? "";
  expect(stepOne).toContain("one instance of it");
  expect(stepOne).toContain("reference tool");
  const invocation = sectionOf(wayfinder, "## Invocation");
  expect(invocation).toContain("Unattended, resolve at most one ticket per session");
  expect(invocation).toContain("With the owner present");
  expect(wayfinder).not.toContain("Never resolve more than one ticket per session");
});

test("649 [lint] grilling: a fork answer is a decision to record, never an implementation order (doctrine review 5)", async () => {
  const grilling = await Bun.file(join(skillsRoot, "maestro-design", "references", "grilling.md")).text();
  const record = grilling.slice(grilling.indexOf("- Record durable decisions"));
  const bullet = record.split("\n\n")[0] ?? "";
  expect(bullet).toContain("never an implementation order");
  expect(bullet).toContain("explicit request");
});

test("650 [lint] the design exit and the maestro-topic record-depth rule open the topic in the store whose checkout will change (doctrine review 6)", async () => {
  const design = await Bun.file(join(skillsRoot, "maestro-design", "SKILL.md")).text();
  const bundle = await Bun.file(join(skillsRoot, "maestro-topic", "SKILL.md")).text();
  const exit = sectionOf(design, "## Readiness gate and exit");
  const full = exit.slice(exit.indexOf("- SPEC.md and VERIFY.md:")).split("\n\n")[0] ?? "";
  const tierRule = sectionOf(bundle, "## Record depth");
  for (const text of [full, tierRule]) {
    expect(text).toContain("store whose checkout will change");
    expect(text).toContain("hub:<id>");
    expect(text).toContain("Hub map");
  }
});

test("651 [lint] maestro-council: a short main-chat procedure with the d94 unanimity sentence; design and work point at it (w625, hub d92-d95, d917)", async () => {
  expect(skillNames).toContain("maestro-council");
  const council = await Bun.file(join(skillsRoot, "maestro-council", "SKILL.md")).text();
  expect(council).toMatch(/^---\nname: maestro-council\n/);
  expect(council).toContain("<!-- maestro-skill-version: dev -->");
  for (const reference of ["brief.md", "report-format.md"]) {
    expect(await Bun.file(join(skillsRoot, "maestro-council", "references", reference)).exists()).toBe(true);
    expect(council).toContain(`references/${reference}`);
  }

  const guard = sectionOf(council, "## Main-chat guard");
  expect(guard).toContain("main chat of a session");
  expect(guard).toMatch(/A seat never opens a\s+council/);
  expect(guard).toMatch(/a council\s+has exactly the seats below/);

  // Hub d94: unanimity opens one premise check, never a skip.
  expect(council).toContain(
    "Unanimity is not a skip: when every valid seat agrees, open exactly one more sub-agent whose single mandate is to name the shared premise in the brief that drives the common conclusion and test it.",
  );
  expect(council).toContain("COMPROMISED");
  expect(council).toContain("CONCEDE | MAINTAIN | NARROW | REVERSE");
  expect(council).toContain("CLEAR | REVISE | STOP");
  expect(council).toContain("maestro decision add");
  expect(council).toContain("--dissent");
  expect(council).not.toContain("model-routing.md");
  for (const gone of ["maestro graph", "maestro dispatch", "handback", "subagent_type", "maestro-<seat>", "--to peer-"]) {
    expect(council).not.toContain(gone);
  }

  const design = await Bun.file(join(skillsRoot, "maestro-design", "SKILL.md")).text();
  const designCouncil = sectionOf(design, "## Council");
  expect(designCouncil).toContain("`maestro-council`");
  expect(designCouncil.trim().split("\n\n")).toHaveLength(1);
  expect(design).not.toContain("eight axes");

  const work = await Bun.file(join(skillsRoot, "maestro-work", "SKILL.md")).text();
  expect(work).toContain("`maestro-council`");
  expect(work).toContain("COUNCIL_REQUEST");
});

// Hub lessons l16, l21, l22, l23, l25: the Hub's own evidence rule. The
// intake line already sends a question about the Hub to IDENTITY.md, so the
// corrections land there rather than in the workflow every repository reads.
test("653 [lint] the Hub's IDENTITY.md names no Supervisor and carries the evidence rule for documents, instruments and tool refusals (l16, l21, l22, l23, l25)", async () => {
  await withFixture(async (fixture) => {
    const hub = await scaffoldHub(fixture.home);
    const identity = (await Bun.file(join(hub, "IDENTITY.md")).text()).replaceAll(/\s+/g, " ");
    expect(identity).toContain("A tool verdict is an observation, and a document is weaker still");
    expect(identity).toContain("Read a constant through the function that consumes it");
    expect(identity).toContain("measure an environment precondition in the environment");
    expect(identity).toContain("The link to verify is the one the remedy hangs on");
    expect(identity).toContain("Before an instrument asserts a negative it must first show a positive on this machine");
    expect(identity).toContain("`<symptom> observed, cause not measured`");
    expect(identity).toContain("it must read differently from a true zero");
    expect(identity).toContain("State the question the instrument answers before quoting its answer");
    expect(identity).toContain("A tool's refusal is evidence about the tool");
    expect(identity).toContain("measure that claim yourself before recording anything that rests on it");
    expect(identity).not.toMatch(/Supervisor|SLP|\bLead\b|herdr/i);
  });
});

// Hub lessons l17, l18: the Hub's snapshot watcher wedged silently and was
// still described as live cover, and its input set emptied on the first
// commit - the success it was waiting for killed it.
test("654 [lint] the Hub scaffold writes no Supervisor, SLP or herdr text and no shellrc, and IDENTITY.md tells a monitor to prove its own liveness and never define itself over a set that empties on success (l17, l18)", async () => {
  await withFixture(async (fixture) => {
    const hub = await scaffoldHub(fixture.home);
    const identity = (await Bun.file(join(hub, "IDENTITY.md")).text()).replaceAll(/\s+/g, " ");
    expect(identity).toContain("emits a liveness line every cycle");
    expect(identity).toContain("its silence reads as failure rather than as quiet");
    expect(identity).toContain("its input set never empties when the work goes right");
    expect(identity).toContain("Re-measure the monitor before citing it");
    expect(identity).toContain("a watcher that fails only on new arrivals passes every spot-check");
    for (const name of ["AGENTS.md", "CLAUDE.md"]) {
      expect(await Bun.file(join(hub, name)).text()).not.toMatch(/Supervisor|SLP|team start|herdr/i);
    }
    expect(await Bun.file(join(hub, "shellrc")).exists()).toBe(false);
    expect(await Bun.file(join(hub, "SLP.md")).exists()).toBe(false);
  });
});

// Hub lesson l12: two honest gate reports on the identical tree disagreed
// twenty minutes apart, and the only difference was what else was running.
test("655 [lint] the Hub's IDENTITY.md makes a gate result name the machine's load and re-run a loaded-machine timeout (l12)", async () => {
  await withFixture(async (fixture) => {
    const hub = await scaffoldHub(fixture.home);
    const identity = (await Bun.file(join(hub, "IDENTITY.md")).text()).replaceAll(/\s+/g, " ");
    expect(identity).toContain("A gate result names the machine's concurrent load");
    expect(identity).toContain("A red that is only a timeout on a loaded machine is re-run on a quiet one");
    expect(identity).toContain("one fact about the box, not two facts about the tree");
  });
});

// Hub lesson l19: in one hour a mistyped -only-testing target reported GREEN
// WITH NOTHING RUN, an appended `; echo EXIT=0` turned a red run into exit 0,
// and a stale gitignored generated project invited a false accusation.
test("656 [lint] WORKFLOW.md believes a run on what executed, not on an exit code (l19)", async () => {
  const workflow = (await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "WORKFLOW.md"),
  ).text()).replaceAll(/\s+/g, " ");
  expect(workflow).toContain("Believe a run on the count of what actually executed");
  expect(workflow).toContain("never on an exit code or a summary line");
  expect(workflow).toContain("a pass with a suspiciously small count as the finding");
  expect(workflow).toContain("whose last command is not the thing under test");
  expect(workflow).toContain("check the shared generated and ignored inputs first");
  expect(workflow).toContain("Distrust hardest the explanation that removes your reason to look further");
});

// Hub lesson l24: two safety clauses the Hub wrote converted into
// permissions when their conditions lapsed with nobody deciding anything.
test("657 [lint] WORKFLOW.md words safety clauses in the affirmative polarity (l24)", async () => {
  const workflow = (await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "WORKFLOW.md"),
  ).text()).replaceAll(/\s+/g, " ");
  expect(workflow).toContain("Word a safety clause in the affirmative");
  expect(workflow).toContain('"X happens only when <a named party does Y>"');
  expect(workflow).toContain("A permission must be created by an act");
  expect(workflow).toContain("never by a state ceasing");
  expect(workflow).toContain("the condition's expiry coincides with the hazard's end");
});

test("673 [lint] WORKFLOW.md says the main chat delegates writes to sub-agents inside a recipe (d860)", async () => {
  const root = join(import.meta.dir, "..", "src", "plugins");
  const unwrap = (text: string) => text.replaceAll(/\s+/g, " ");
  const workflow = unwrap(await Bun.file(join(root, "resources", "WORKFLOW.md")).text());
  expect(workflow).toContain("Inside a recipe the main chat never writes code.");
  expect(workflow).toContain("A one-sentence change outside any recipe is written directly.");
  expect(workflow).not.toContain("only read-only scouting");
});

// hub:d138: the anti-pattern vocabulary ships as one file beside SLP.md and
// WORKFLOW.md, the seven named patterns in the order the giáo án walked them and the article's parachute after them, each
// with the maestro evidence where one exists and "not yet seen here" where
// none does, so a filed lesson can name the pattern it shows.
test("674 [lint] ANTI_PATTERN.md carries the eight patterns in order and WORKFLOW.md points at it (hub:d138)", async () => {
  const root = join(import.meta.dir, "..", "src", "plugins");
  const unwrap = (text: string) => text.replaceAll(/\s+/g, " ");
  const path = join(root, "resources", "ANTI_PATTERN.md");
  expect(await Bun.file(path).exists()).toBe(true);
  const text = await Bun.file(path).text();
  expect([...text.matchAll(/^## (.+)$/gm)].map((match) => match[1])).toEqual([
    "balloon",
    "brake",
    "pre-solve",
    "weak scout",
    "polling waste",
    "dual ownership",
    "priority by label",
    "parachute",
  ]);
  // Every entry states its evidence or says plainly that there is none yet.
  for (const section of text.split(/^## /m).slice(1)) {
    expect(section).toContain("evidence:");
  }
  expect(unwrap(text)).toContain("work you notice beyond this one is `maestro work note");
  expect(unwrap(text)).toContain("not yet seen here");
  const workflow = unwrap(await Bun.file(join(root, "resources", "WORKFLOW.md")).text());
  expect(workflow).toContain("ANTI_PATTERN.md");
  expect(workflow).toContain("a finding names the anti-pattern it shows when one fits");
});

// d906 removed the question-back pass, which ran only as a profile, so no
// shipped text names it any more.
test("w740 [lint] the design skill names no question-back pass (d906)", async () => {
  const design = await Bun.file(join(import.meta.dir, "..", "src", "plugins", "skills", "maestro-design", "SKILL.md")).text();
  expect(design).not.toContain("question-back");
  expect(design).not.toContain("peer-questioner");
});

// project lesson l8 (w739, d896): an evidence command with its stderr thrown
// away reported a clean negative it could not have reported anything else from,
// and that silence became a plank under the claim that a Peer had delivered
// nothing. The rule lands in the shared testing discipline.
test("l8 [lint] WORKFLOW.md falsifies an evidence command before believing its negative", async () => {
  const unwrap = (text: string) => text.replaceAll(/\s+/g, " ");
  const resources = join(import.meta.dir, "..", "src", "plugins", "resources");
  const flat = async (...parts: string[]) => unwrap(await Bun.file(join(resources, ...parts)).text());

  const workflow = await flat("WORKFLOW.md");
  expect(workflow).toContain("A command run as evidence shows its stderr");
  expect(workflow).toContain(
    "believed only after that same command has produced a positive on a case known to be positive",
  );
  expect(workflow).toContain("Where the claim is that nothing happened, falsify the check first");
  expect(workflow).toContain("An empty result and a broken command are the same text on stdout");
});

// project lesson l7 (w732, w733, d880, d889): a SPEC locked an 11-module split
// on a hand tally that was never written down; re-deriving it found a real
// cycle the tally had asserted away and per-module counts off by up to 56 lines.
// The deliverable list is the instrument that was missing a slot.
test("l7 [lint] the SPEC template and the design skill ship the artifact a locked decision rests on", async () => {
  const unwrap = (text: string) => text.replaceAll(/\s+/g, " ");
  const template = unwrap(
    await Bun.file(join(import.meta.dir, "..", "src", "plugins", "topic", "plan.ts")).text(),
  );
  expect(template).toContain("## Derived artifacts");
  expect(template).toContain(
    "A table, map, graph or measurement any decision above rests on ships in this topic beside SPEC.md",
  );
  expect(template).toContain("what that method over- or under-approximates");
  expect(template).toContain("The conclusion is not the evidence");

  const design = unwrap(
    await Bun.file(
      join(import.meta.dir, "..", "src", "plugins", "skills", "maestro-design", "SKILL.md"),
    ).text(),
  );
  expect(design).toContain("ships that artifact in the topic beside SPEC.md");
  expect(design).toContain("under `## Derived artifacts`");
  expect(design).toContain("what the method over- or under-approximates");
  expect(design).toContain(
    "a VERIFY check that asks a later reviewer to re-derive what the design claimed to have settled is the sign the artifact is missing",
  );
});

const resourceText = async (...path: string[]) =>
  (await Bun.file(join(import.meta.dir, "..", "src", "plugins", ...path)).text()).replaceAll(/\s+/g, " ");

test("slp-article parachute [lint] ANTI_PATTERN.md names the parachute and pre-solve covers the fixed review brief", async () => {
  const text = await resourceText("resources", "ANTI_PATTERN.md");
  expect(text).toContain("## parachute A design choice made by one seat travels down later briefs as if it were a requirement");
  expect(text).toContain("a review brief that fixes the hypothesis, the criterion and the answer shape in advance");
  expect(await resourceText("resources", "WORKFLOW.md")).toContain("holds the eight named");
});

test("U16 [lint] shipped text teaches no lease, holder, live peer or session id, and the three recipes keep git's --force-with-lease", async () => {
  const root = join(import.meta.dir, "..");
  const plugins = join(root, "src", "plugins");
  const hits: string[] = [];
  for (const dir of ["resources", "skills", "recipes"]) {
    for await (const path of new Bun.Glob("**/*.md").scan({ cwd: join(plugins, dir) })) {
      const lines = (await Bun.file(join(plugins, dir, path)).text()).split("\n");
      for (const line of lines) {
        if (/\blease\b|held by|live peers?|\bheld (?:work )?item\b/.test(line)) hits.push(`${dir}/${path}: ${line.includes("--force-with-lease") ? "--force-with-lease" : line.trim()}`);
      }
    }
  }
  for (const dir of ["resources", "skills", "recipes"]) {
    for await (const path of new Bun.Glob("**/*.md").scan({ cwd: join(plugins, dir) })) {
      const text = (await Bun.file(join(plugins, dir, path)).text()).replaceAll(/\s+/g, " ");
      for (const gone of ["holder is live", "[overlap]", "no live session", "session holds", "session's lease"]) {
        if (text.includes(gone)) hits.push(`${dir}/${path}: ${gone}`);
      }
    }
  }
  expect([...new Set(hits)].sort()).toEqual([
    "recipes/babysit.md: --force-with-lease",
    "recipes/opening-a-pr.md: --force-with-lease",
    "recipes/shipping.md: --force-with-lease",
  ]);
  const docs = join(root, "site", "src", "content", "docs");
  const published = ["README.md", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md"].map((path) => join(root, path));
  for await (const path of new Bun.Glob("**/*.{md,mdx}").scan({ cwd: docs })) published.push(join(docs, path));
  for (const path of published) {
    const text = await Bun.file(path).text();
    const taught = [...text.matchAll(/\bleases?\b|held by|\bholders?\b|who holds|live peers?|LEASE_[A-Z]+|work (?:release|reclaim)|MAESTRO_SESSION_[A-Z]+|[A-Z]+_SESSION_ID|event log, sessions|decisions, sessions/g)].map((match) => match[0]);
    expect({ path: path.slice(root.length + 1), taught }).toEqual({ path: path.slice(root.length + 1), taught: [] });
  }
});

test("U23 [lint] each delegation sentence and the measurement rule appear once under src/plugins, and the recipes cite where they live", async () => {
  const plugins = join(import.meta.dir, "..", "src", "plugins");
  const owners: Record<string, string> = {
    "write your own summary": "resources/WORKFLOW.md",
    "one writer per worktree": "resources/WORKFLOW.md",
    "consolidated scope": "resources/WORKFLOW.md",
    "shape the same units in the working tree": "resources/WORKFLOW.md",
    "five times alternating": "resources/PRINCIPLES.md",
  };
  const seen: Record<string, string[]> = Object.fromEntries(Object.keys(owners).map((key) => [key, []]));
  const texts: Record<string, string> = {};
  for await (const path of new Bun.Glob("**/*").scan({ cwd: plugins })) {
    const text = (await Bun.file(join(plugins, path)).text()).replaceAll(/\s+/g, " ");
    texts[path] = text;
    for (const key of Object.keys(owners)) {
      for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) seen[key]?.push(path);
    }
  }
  expect(seen).toEqual(Object.fromEntries(Object.entries(owners).map(([key, path]) => [key, [path]])));
  expect(texts["resources/WORKFLOW.md"]).toContain("Review its diff before anything else and write your own summary; never pass its report through.");
  expect(texts["resources/WORKFLOW.md"]).toContain("Independent edits go to parallel subagents on disjoint paths, one writer per worktree, and you review every diff before it lands.");
  expect(texts["resources/WORKFLOW.md"]).toContain("Give new work, a fix round or a retry to a fresh subagent with consolidated scope");
  for (const name of ["bug-fix", "feature", "refactoring"]) {
    expect({ name, subagents: texts[`recipes/${name}.md`]?.includes("~/maestro/WORKFLOW.md#subagents") }).toEqual({ name, subagents: true });
    expect({ name, commits: texts[`recipes/${name}.md`]?.includes("~/maestro/WORKFLOW.md#concurrency-and-git") }).toEqual({ name, commits: true });
  }
  for (const name of ["bug-fix", "perf-issue", "hillclimb", "multi-phase-plan", "prototype"]) {
    expect({ name, rule: texts[`recipes/${name}.md`]?.includes("**Explain the Number** (PRINCIPLES.md)") }).toEqual({ name, rule: true });
  }
});

test("U24 [lint] the brief, WORKFLOW.md, the skills, the recipes, README and the site agree on the bundle trigger, the finding rule, the failure threshold and who writes NOTES.md", async () => {
  const root = join(import.meta.dir, "..");
  const read = (path: string) => Bun.file(join(root, path)).text();
  const flat = (text: string) => text.replaceAll(/\s+/g, " ");
  const workflow = await read("src/plugins/resources/WORKFLOW.md");

  expect(flat(sectionOf(workflow, "## Record depth"))).toContain("A context reset, session change, or failed attempt alone is not a reason to open SPEC.md and VERIFY.md");
  for (const path of ["README.md", "site/src/content/docs/index.mdx", "site/src/content/docs/concepts/work-decisions-evidence.md"]) {
    const text = flat(await read(path));
    expect({ path, bySession: /multi-session|across sessions|large or risky/i.test(text) }).toEqual({ path, bySession: false });
  }
  await withFixture(async (fixture) => {
    const start = await runCli(fixture, ["hook", "record", "--event", "SessionStart"]);
    expect(start.exitCode).toBe(0);
    expect(start.stdout).not.toMatch(/multi-session|large or risky/i);
    const bundleLine = start.stdout.split("\n").find((line) => line.includes("maestro topic open")) ?? "";
    expect(bundleLine).toBe("  SPEC.md and VERIFY.md for high-risk scope, coordinated writers or the user's ask: maestro topic open <slug> --work <workId>");
    expect(bundleLine.length).toBeLessThanOrEqual(125);
    expect(bundleLine).not.toMatch(/session/);
    expect(start.stdout).toContain("  a finding is a note or a report, never a new work item; rules: ~/maestro/WORKFLOW.md\n");
  });

  const autonomy = flat(sectionOf(workflow, "## Autonomy"));
  expect(autonomy).toContain("In every session, a finding is a note or a report, never a new work item.");
  expect(autonomy).not.toMatch(/autonomous run[^.]*never a new work item/);

  const recovery = flat(sectionOf(workflow, "## Recovery and verification"));
  expect(recovery).toContain("After three failures on the same mechanism");
  expect(recovery).toContain("The third failed `--check` on one work item prints that stop line itself.");
  expect(recovery).not.toContain("two or three failures");
  expect(flat(await read("src/plugins/recipes/bug-fix.md"))).toContain(
    "Three refuted hypotheses in a row are the three failures of [Recovery and verification](~/maestro/WORKFLOW.md#recovery-and-verification)",
  );

  const verify = flat(await read("src/plugins/skills/maestro-verify/SKILL.md"));
  expect(verify).not.toMatch(/close-out line|add a dated/i);
  expect(verify).toContain("Write the checkpoint on the work item:");
  expect(verify).toContain("the resume view, `maestro work show <id>`, reads back only those three.");
});

test("U33 [lint] checkpoint texts name the three checkpoint inputs and the authority, one failure count, no skill hand-writes NOTES.md, writer.md reaches Testing discipline, and NOTES.md is described as a free file", async () => {
  const root = join(import.meta.dir, "..");
  const flat = async (path: string) => (await Bun.file(join(root, path)).text()).replaceAll(/\s+/g, " ");

  const verify = await flat("src/plugins/skills/maestro-verify/SKILL.md");
  expect(verify).toContain("reads back only those three. `--state` holds the verdict, its evidence and the candidate");
  expect(verify).toContain("`--next` holds the pending delivery action, or `none pending`; `--avoid` repeats the current one.");
  expect(verify).toContain("The item's authority is the newest `--authority` note whole");
  expect(verify).toContain("so that note names what it transfers and what stays retained");
  expect(verify).not.toContain("Authority placeholder");
  const work = await flat("src/plugins/skills/maestro-work/SKILL.md");
  expect(work).toContain("Only those three inputs are read back: put the base and task-owned dirty paths on `--state`, and record original authorization and retained gates as the item's authority: `maestro work note <id> --authority \"<text>\"`.");
  expect(work).toContain("To pick a lane, read only the Lanes section of [references/writer.md](references/writer.md#lanes)");
  const bundle = await flat("src/plugins/skills/maestro-topic/SKILL.md");
  expect(bundle).toContain("names what it transfers and what stays retained, and a later authority restates both");
  expect(bundle).toContain("with original authorization and retained gates as the item's authority (`--authority`)");
  expect(bundle).not.toMatch(/checkpoint:` work note with original authorization/);

  const principles = await flat("src/plugins/resources/PRINCIPLES.md");
  expect(principles).toContain("**Attack the Premise.** Three or more fixes that share one premise");
  expect(principles).toContain("Apply when three or more fixes that share one premise");
  expect(principles).not.toMatch(/two or more fixes/i);
  expect(principles).toContain("For a performance number or any other noisy measured number, run each side at least five times alternating");

  for (const path of ["src/plugins/skills/maestro-design/SKILL.md", "src/plugins/skills/maestro-questionnaire/SKILL.md"]) {
    const text = await flat(path);
    expect({ path, handWritten: /seed NOTES\.md|NOTES\.md Next Action|clear the Next Action/.test(text) }).toEqual({ path, handWritten: false });
    expect({ path, checkpoint: /write a( new)? checkpoint[^.]*`maestro work note <id> --state /.test(text) }).toEqual({ path, checkpoint: true });
  }
  expect(await flat("src/plugins/skills/maestro-design/SKILL.md")).toContain("the original authorization as the item's authority");

  const writer = await Bun.file(join(skillsRoot, "maestro-work", "references", "writer.md")).text();
  expect(writer).toContain("[Testing discipline](~/maestro/WORKFLOW.md#testing-discipline)");
  expect(Buffer.byteLength(writer)).toBeLessThan(5000);

  const workflow = await Bun.file(join(root, "src", "plugins", "resources", "WORKFLOW.md")).text();
  expect(sectionOf(workflow, "## Topic contract").replaceAll(/\s+/g, " ")).toContain("`NOTES.md` is a free file in the topic folder that nobody renders");
  for (const path of ["src/plugins/skills/maestro-topic/SKILL.md", "site/src/content/docs/reference/cli.md", "AGENTS.md"]) {
    const text = await flat(path);
    expect({ path, free: text.includes("is a free file nobody renders") }).toEqual({ path, free: true });
  }
  for (const path of ["src/plugins/topic.ts", "src/plugins/skills/maestro-topic/SKILL.md", "site/src/content/docs/reference/cli.md", "README.md", "AGENTS.md"]) {
    const text = await flat(path);
    expect({ path, stale: /seeds? untouched|fills untouched|seeds a bundle|overwrite-only/i.test(text) }).toEqual({ path, stale: false });
  }

  expect(await flat("src/plugins/recipes/bug-fix.md")).not.toContain("renders it into NOTES.md");
  for (const name of ["feature", "hillclimb"]) {
    const text = await flat(`src/plugins/recipes/${name}.md`);
    expect({ name, commitGrant: text.includes("commit grant"), deliveryGrant: text.includes("under a delivery grant") || text.includes("Under a delivery grant") }).toEqual({ name, commitGrant: false, deliveryGrant: true });
  }
});

test("U26 [lint] a writer is pointed at references/writer.md and the skill keeps dispatch and record", async () => {
  const plugins = join(import.meta.dir, "..", "src", "plugins");
  const writerPath = join(skillsRoot, "maestro-work", "references", "writer.md");
  expect(await Bun.file(writerPath).exists()).toBe(true);
  const writer = await Bun.file(writerPath).text();
  const skill = await Bun.file(join(skillsRoot, "maestro-work", "SKILL.md")).text();
  expect(Buffer.byteLength(writer)).toBeLessThanOrEqual(5000);
  for (const heading of ["## Lanes", "## Writing rules", "## Hard rules", "## Red flags"]) {
    expect(writer).toContain(heading);
    expect(skill).not.toContain(`\n${heading}\n`);
  }
  expect(writer).toContain("Status: <DONE");
  expect(skill).not.toContain("Status: <DONE");
  for (const heading of ["## Dispatch", "## Handback", "## Record", "## Holder rules", "## Coordination"]) {
    expect(skill).toContain(heading);
  }
  expect(skill).toContain("references/writer.md");
  expect(writer).not.toContain("maestro work note");
  expect(sectionOf(skill, "## Holder rules")).toContain("maestro work note <id>");
  const pointer = "~/maestro/skills/maestro-work/references/writer.md";
  for (const name of ["bug-fix", "feature", "refactoring", "perf-issue", "no-comments", "worktree"]) {
    const text = await Bun.file(join(plugins, "recipes", `${name}.md`)).text();
    expect({ name, pointer: text.replaceAll(/\s+/g, " ").includes(pointer) }).toEqual({ name, pointer: true });
  }
  await withFixture(async (fixture) => {
    const shown = await runCli(fixture, ["recipe", "show", "feature"]);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain(pointer);
  });
});
