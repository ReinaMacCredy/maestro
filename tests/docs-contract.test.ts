import { expect, test } from "bun:test";
import { join } from "node:path";
import { builtInPlugins } from "../src/plugins/index.ts";
import { scaffoldRoom } from "../src/plugins/room.ts";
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

test("310 [lint] the CLI reference documents term, memory, --local and HUB_UNAVAILABLE, and read-only mode documents --local", async () => {
  const docsRoot = join(import.meta.dir, "..", "site", "src", "content", "docs");
  const readOnlyMode = await Bun.file(join(docsRoot, "guides", "read-only-mode.md")).text();
  const reference = await Bun.file(join(docsRoot, "reference", "cli.md")).text();
  for (const documented of ["### `term`", "### `memory`", "--local", "HUB_UNAVAILABLE"]) {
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

test("576 [lint] non-SLP procedures share one risk-based workflow without mandatory test generation", async () => {
  // Proves the shipped instructions and scaffold, not an agent's compliance.
  const root = join(import.meta.dir, "..", "src", "plugins");
  const workflow = await Bun.file(join(root, "resources", "WORKFLOW.md")).text();
  for (const heading of ["## Tiers", "## Authorization boundaries", "## Decisions and readiness", "## Testing discipline", "## Recovery and verification", "## Completion and delivery"]) {
    expect(sectionOf(workflow, heading).trim().length).toBeGreaterThan(0);
  }
  expect(sectionOf(workflow, "## Tiers")).toContain("Read-only reconnaissance comes before tier selection");
  expect(sectionOf(workflow, "## Tiers")).toContain("A context reset, session change, or failed attempt alone is not a Full trigger");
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
    ...["bundle", "design", "work", "verify"].map((name) => `skills/maestro-${name}/SKILL.md`),
    "skills/maestro-design/references/grilling.md",
    "skills/maestro-design/references/domain-modeling.md",
    "recipes/bug-fix.md",
  ]) {
    const text = await Bun.file(join(root, path)).text();
    expect({ path, canonical: text.includes("~/maestro/WORKFLOW.md") }).toEqual({ path, canonical: true });
    expect(text).not.toMatch(/before any recon|No tests beyond the SPEC|A never-red test proves nothing|Every settled fork gets a decision|Authorization does not travel|every behavior in scope has a\s+red test|More than\s+two open forks|sessions, a Full trigger/i);
  }

  await withFixture(async (fixture) => {
    await scaffoldRoom(fixture.home);
    expect(await Bun.file(join(fixture.home, "maestro", "WORKFLOW.md")).text()).toBe(workflow);
    const opened = await runCli(fixture, ["bundle", "open", "tier-lint"]);
    expect(opened.exitCode).toBe(0);
    const spec = await Bun.file(join(fixture.repo, ".maestro", "bundle", "tier-lint", "SPEC.md")).text();
    expect(spec).toContain("~/maestro/WORKFLOW.md#testing-discipline");
    expect(spec).not.toContain("Full tier only");
    expect(sectionOf(spec, "## Decisions")).toContain("maestro bundle show tier-lint");
    expect(sectionOf(spec, "## Anti-goals")).toContain("matching VERIFY.md check");
  });
});

test("645 [lint] memory help and WORKFLOW.md state the any-cwd rule; uninstall help names room forget (UX F help findings, F10)", async () => {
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
      expect(uninstall.stdout).toContain("maestro room forget <path>");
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

test("650 [lint] the design exit and the bundle tier rule open the bundle in the store whose checkout will change (doctrine review 6)", async () => {
  const design = await Bun.file(join(skillsRoot, "maestro-design", "SKILL.md")).text();
  const bundle = await Bun.file(join(skillsRoot, "maestro-bundle", "SKILL.md")).text();
  const exit = sectionOf(design, "## Readiness gate and exit");
  const full = exit.slice(exit.indexOf("- Full:")).split("\n\n")[0] ?? "";
  const tierRule = sectionOf(bundle, "## Tier rule");
  for (const text of [full, tierRule]) {
    expect(text).toContain("store whose checkout will change");
    expect(text).toContain("hub:<id>");
    expect(text).toContain("Hub map");
  }
});

test("651 [lint] maestro-council: a short Lead-only procedure with the d94 unanimity sentence; design and work point at it (w625, hub d92-d95, d917)", async () => {
  expect(skillNames).toContain("maestro-council");
  const council = await Bun.file(join(skillsRoot, "maestro-council", "SKILL.md")).text();
  expect(council).toMatch(/^---\nname: maestro-council\n/);
  expect(council).toContain("<!-- maestro-skill-version: dev -->");
  for (const reference of ["brief.md", "report-format.md"]) {
    expect(await Bun.file(join(skillsRoot, "maestro-council", "references", reference)).exists()).toBe(true);
    expect(council).toContain(`references/${reference}`);
  }

  const guard = sectionOf(council, "## Lead-only guard");
  expect(guard).toContain("Lead of a running team");
  expect(guard).toContain("plain session outside a team");
  expect(guard).toMatch(/A seat never opens a\s+council/);
  expect(guard).toContain("No Observer seat exists (Hub d98)");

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

// room lessons l16, l21, l22, l23, l25: the room's own evidence rule. The
// intake line already sends a question about the room to IDENTITY.md, so the
// corrections land there rather than in the workflow every repository reads.
test("653 [lint] the room's IDENTITY.md carries the evidence rule for documents, instruments and tool refusals (l16, l21, l22, l23, l25)", async () => {
  await withFixture(async (fixture) => {
    const room = await scaffoldRoom(fixture.home);
    const identity = (await Bun.file(join(room, "IDENTITY.md")).text()).replaceAll(/\s+/g, " ");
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
  });
});

// room lessons l17, l18: the room's snapshot watcher wedged silently and was
// still described as live cover, and its input set emptied on the first
// commit - the success it was waiting for killed it.
test("654 [lint] the room's IDENTITY.md tells a monitor to prove its own liveness and never define itself over a set that empties on success (l17, l18)", async () => {
  await withFixture(async (fixture) => {
    const room = await scaffoldRoom(fixture.home);
    const identity = (await Bun.file(join(room, "IDENTITY.md")).text()).replaceAll(/\s+/g, " ");
    expect(identity).toContain("emits a liveness line every cycle");
    expect(identity).toContain("its silence reads as failure rather than as quiet");
    expect(identity).toContain("its input set never empties when the work goes right");
    expect(identity).toContain("Re-measure the monitor before citing it");
    expect(identity).toContain("a watcher that fails only on new arrivals passes every spot-check");
  });
});

// room lesson l12: two honest gate reports on the identical tree disagreed
// twenty minutes apart, and the only difference was what else was running.
test("655 [lint] the room's IDENTITY.md makes a gate result name the machine's load and re-run a loaded-machine timeout (l12)", async () => {
  await withFixture(async (fixture) => {
    const room = await scaffoldRoom(fixture.home);
    const identity = (await Bun.file(join(room, "IDENTITY.md")).text()).replaceAll(/\s+/g, " ");
    expect(identity).toContain("A gate result names the machine's concurrent load");
    expect(identity).toContain("A red that is only a timeout on a loaded machine is re-run on a quiet one");
    expect(identity).toContain("one fact about the box, not two facts about the tree");
  });
});

// room lesson l19: in one hour a mistyped -only-testing target reported GREEN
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

// room lesson l24: two safety clauses this room wrote converted into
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

// room lesson l14: the room told a team the runtime was ten commits behind
// when the true figure was one, and the team had refused maestro update partly
// on the size of the ten. The single commit was w700, the one that changes how
// profile shadows resolve.
test("659 [lint] the shared contract makes a correction that lowers a risk figure carry the conclusion it does not change (l14)", async () => {
  const pack = await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md"),
  ).text();
  const shared = (/<!-- slp:shared:begin -->([\s\S]*?)<!-- slp:shared:end -->/.exec(pack)?.[1] ?? "")
    .replaceAll(/\s+/g, " ");
  expect(shared).toContain("A correction that makes a risk figure smaller travels with the conclusion it does not change");
  expect(shared).toContain("say whether the ruling moves");
  expect(shared).toContain("give the reason that survives the new number");
  expect(shared).toContain("will reason its way to the action that was refused");
});

// room lesson l20: five contracts named "the suite green under DEVELOPER_DIR"
// as their acceptance clause; a later ruling made that mechanism unavailable to
// every seat, and because acceptance never changes, all five became
// permanently unacceptable however good the work was.
test("660 [lint] the shared contract requires an acceptance clause the receiving seat can discharge (l20)", async () => {
  const pack = await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md"),
  ).text();
  const shared = (/<!-- slp:shared:begin -->([\s\S]*?)<!-- slp:shared:end -->/.exec(pack)?.[1] ?? "")
    .replaceAll(/\s+/g, " ");
  expect(shared).toContain("an acceptance clause must be dischargeable by the seat that receives it");
  expect(shared).toContain("a mechanism that seat does not control");
  expect(shared).toContain("state in advance the exact words for reporting it unproven");
  expect(shared).toContain("rather than a contract nobody can accept");
});

// room d129 point 4: the two capture points are recorded, and the shared
// contract is where the seat and its reviewer learn what the mark asks for.
test("668 [lint] the shared contract names the lesson-candidate mark and what the return and the reviewer owe it (room d129)", async () => {
  const pack = await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md"),
  ).text();
  const shared = (/<!-- slp:shared:begin -->([\s\S]*?)<!-- slp:shared:end -->/.exec(pack)?.[1] ?? "")
    .replaceAll(/\s+/g, " ");
  expect(shared).toContain("mark that item as carrying a lesson candidate");
  expect(shared).toContain("never a reading of anyone's text");
  expect(shared).toContain("states either the lesson it filed (`maestro lesson file`, with its id) or why none applies");
  expect(shared).toContain("accepts only after the return states one of the two");
  expect(shared).toContain("`maestro lesson file` writes the store of the project it runs in");
  // The nine-operation surface is unchanged: no new flag rides work return.
  expect(shared).not.toContain("work return <id> --lesson");
});

// Hub finding F7 (w734): four times since g6 a Hub read a seat pane and saw a
// line such as "return w730" or "[w727 RETURNED]" sitting in the input box
// before the store held any such record - the harness's own prompt suggestion,
// not a push. The contract says beside the wake-up sentence that a pane is not
// a record.
test("669 [lint] the shared contract says pane text is not a push and a state exists only in the store (Hub finding F7)", async () => {
  const pack = await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md"),
  ).text();
  const shared = (/<!-- slp:shared:begin -->([\s\S]*?)<!-- slp:shared:end -->/.exec(pack)?.[1] ?? "")
    .replaceAll(/\s+/g, " ");
  expect(shared).toContain("text seen in a pane's input box or transcript is not a push and not a record");
  expect(shared).toContain("a work state exists only when `maestro status <work-id>` shows it");
  expect(shared).toContain("checks the store before acting on what it saw");
  // It belongs beside the sentence it qualifies: the store is the truth and
  // the pushed line is only the wake-up.
  const wakeUp = shared.indexOf("the store stays the truth and that line is only the wake-up");
  const phantom = shared.indexOf("text seen in a pane's input box or transcript is not a push");
  expect(wakeUp).toBeGreaterThan(-1);
  expect(phantom).toBeGreaterThan(wakeUp);
  expect(phantom - wakeUp).toBeLessThan(200);
});

// pstack port d860 (superseding room d135): a sub-agent may write under a
// writing profile, but it holds no lease and files no handback, so the seat or
// main chat that holds the item reviews every diff and stays the one that
// returns and is accepted; a result another seat must accept still needs a pane.
test("673 [lint] the shared contract and WORKFLOW.md say the holder delegates writes to sub-agents and reviews every diff (d860)", async () => {
  const root = join(import.meta.dir, "..", "src", "plugins");
  const unwrap = (text: string) => text.replaceAll(/\s+/g, " ");
  const pack = await Bun.file(join(root, "resources", "SLP.md")).text();
  const shared = unwrap(
    /<!-- slp:shared:begin -->([\s\S]*?)<!-- slp:shared:end -->/.exec(pack)?.[1] ?? "",
  );
  expect(shared).toContain(
    "Work that has an owner, returns or is accepted runs in a Herdr pane through the SLP operations and leaves a store row",
  );
  expect(shared).toContain(
    "reviews every sub-agent diff itself, and stays the one that returns and is accepted; a sub-agent holds no lease and files no handback",
  );
  expect(shared).not.toContain("read-only scouting");
  const herdr = shared.indexOf("its seat denies `herdr`");
  const protocol = shared.indexOf("Work that has an owner, returns or is accepted");
  expect(herdr).toBeGreaterThan(-1);
  expect(protocol).toBeGreaterThan(herdr);
  expect(protocol - herdr).toBeLessThan(200);
  const workflow = unwrap(await Bun.file(join(root, "resources", "WORKFLOW.md")).text());
  expect(workflow).toContain("Inside a playbook the main chat never writes code.");
  expect(workflow).toContain("A quickfix outside any playbook is written directly.");
  expect(workflow).not.toContain("only read-only scouting");
});

// room d138: the anti-pattern vocabulary ships as one file beside SLP.md and
// WORKFLOW.md, the seven named patterns in the order the giáo án walked them and the article's parachute after them, each
// with the maestro evidence where one exists and "not yet seen here" where
// none does, so a filed lesson can name the pattern it shows.
test("674 [lint] ANTI_PATTERN.md carries the eight patterns in order and WORKFLOW.md points at it (room d138)", async () => {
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
  expect(workflow).toContain("a lesson names the anti-pattern it shows when one fits");
});

// w736 F1: the Hub's plain note down to the Lead is a new line in
// the protocol, so the Hub section is where it is written and this is the lint
// that keeps it written. The Hub hand-copies from this section; a sentence it
// cannot quote is a sentence it does not have.
test("w736 [lint] the Hub section carries the plain note down to the Lead, its push line, and the two flags that stay refused", async () => {
  const pack = await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md"),
  ).text();
  const hub = (/<!-- slp:role:hub-supervisor:begin -->([\s\S]*?)<!-- slp:role:hub-supervisor:end -->/
    .exec(pack)?.[1] ?? "").replaceAll(/\s+/g, " ");
  expect(hub).toContain('You may also record a plain `maestro work note <id> "<text>"` on the Lead\'s item');
  expect(hub).toContain("the reviewer answer that is a fact or a pointer and not a ruling");
  expect(hub).toContain("it reaches the Lead's pane as `[from hub-supervisor][<id> NOTE]`");
  expect(hub).toContain("it is the only plain note in SLP that wakes anyone");
  expect(hub).toContain("`--blocked` and `--owner` from the room stay refused");
  expect(hub).toContain("an owner instruction typed into your pane is recorded as `maestro decide --scope owner`");
  expect(hub).toContain("A work id only the room's own work table holds is still the room's own item");
  expect(hub).toContain("an id both spaces hold is refused until you qualify the team's as `<team-id>:<id>`");
  expect(hub).toContain("any other id is resolved as SLP work, so a miss says `SLP work not found from Hub`");
  // The shared contract's rule for seats is untouched: it is the Hub that is
  // the exception, not the plain note.
  const shared = (/<!-- slp:shared:begin -->([\s\S]*?)<!-- slp:shared:end -->/.exec(pack)?.[1] ?? "")
    .replaceAll(/\s+/g, " ");
  expect(shared).toContain("never on a plain note");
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
  const bundle = unwrap(
    await Bun.file(join(import.meta.dir, "..", "src", "plugins", "bundle.ts")).text(),
  );
  expect(bundle).toContain("## Derived artifacts");
  expect(bundle).toContain(
    "A table, map, graph or measurement any decision above rests on ships in this bundle beside SPEC.md",
  );
  expect(bundle).toContain("what that method over- or under-approximates");
  expect(bundle).toContain("The conclusion is not the evidence");

  const design = unwrap(
    await Bun.file(
      join(import.meta.dir, "..", "src", "plugins", "skills", "maestro-design", "SKILL.md"),
    ).text(),
  );
  expect(design).toContain("ships that artifact in the bundle beside SPEC.md");
  expect(design).toContain("under `## Derived artifacts`");
  expect(design).toContain("what the method over- or under-approximates");
  expect(design).toContain(
    "a VERIFY check that asks a later reviewer to re-derive what the design claimed to have settled is the sign the artifact is missing",
  );
});

// project lesson l9 (w739, d896): the text read printed one line of a 4,000-word
// objective and said nothing about the rest, so the "read the request in full"
// rule was unfollowable by the reader who obeyed it most literally.
test("l9 [lint] the shared contract and the Peer block send a seat to --json for the whole objective", async () => {
  const pack = await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md"),
  ).text();
  const unwrap = (text: string) => text.replaceAll(/\s+/g, " ");
  const section = (name: string) =>
    unwrap(new RegExp(`<!-- slp:${name}:begin -->([\\s\\S]*?)<!-- slp:${name}:end -->`).exec(pack)?.[1] ?? "");

  const shared = section("shared");
  expect(shared).toContain("That text read shows one line of the objective and says so when there is more");
  expect(shared).toContain(
    "read your item's objective in full with `maestro status <work-id> --json` before the first edit",
  );
  expect(shared).toContain("an item you have read in part you have not read");

  const peer = section("shared:peer");
  expect(peer).toContain("Its text shows one line of the request and says so when there is more");
  expect(peer).toContain("read the request in full with `maestro status <work-id> --json` before you start");
  // The old claim that the text read prints the item in full is what made the
  // doctrine unfollowable; it does not come back.
  expect(peer).not.toContain("prints one in full");
});

// project lesson l4 (w719, w720, d121): 'room decisions d117 and d118' resolved
// against the project store, which held two real, locked, plausible rows about
// something else. The convention is d121's; the contract is where a seat reads
// it, and the refusal to resolve a bare id is what makes it actionable.
test("l4 [lint] the shared contract store-qualifies a decision id crossing the Hub-to-team boundary", async () => {
  const pack = await Bun.file(
    join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md"),
  ).text();
  const shared = (/<!-- slp:shared:begin -->([\s\S]*?)<!-- slp:shared:end -->/.exec(pack)?.[1] ?? "")
    .replaceAll(/\s+/g, " ");
  expect(shared).toContain("number decisions from `d1` independently");
  expect(shared).toContain(
    "a decision id that crosses the Hub-to-team boundary is written `room dN` or `project dN`",
  );
  expect(shared).toContain("a bare `dN` from another seat is read as a question back to whoever sent it");
  expect(shared).toContain("never resolved against whichever store you are standing in");
  expect(shared).toContain("A wrong-store hit returns a real, locked, plausible ruling instead of an error");
});

const packSection = async (name: string) => {
  const pack = await Bun.file(join(import.meta.dir, "..", "src", "plugins", "resources", "SLP.md")).text();
  return (new RegExp(`<!-- slp:${name}:begin -->([\\s\\S]*?)<!-- slp:${name}:end -->`).exec(pack)?.[1] ?? "")
    .replaceAll(/\s+/g, " ");
};
const resourceText = async (...path: string[]) =>
  (await Bun.file(join(import.meta.dir, "..", "src", "plugins", ...path)).text()).replaceAll(/\s+/g, " ");

test("slp-article parachute [lint] ANTI_PATTERN.md names the parachute and pre-solve covers the fixed review brief", async () => {
  const text = await resourceText("resources", "ANTI_PATTERN.md");
  expect(text).toContain("## parachute A design choice made by one seat travels down later briefs as if it were a requirement");
  expect(text).toContain("https://vhlam.com/article/agent-orchestration-multi-agent-slp");
  expect(text).toContain("a review brief that fixes the hypothesis, the criterion and the answer shape in advance");
  expect(await resourceText("resources", "WORKFLOW.md")).toContain("holds the eight named");
});

test("slp-article hub-escalation [lint] the Hub section tells an unnamed Hub where a waiting escalation shows", async () => {
  const hub = await packSection("role:hub-supervisor");
  expect(hub).toContain("every escalation waiting on you as `blocked for the Hub: <team-id>:<id> <note>`");
});
