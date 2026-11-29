import { Database } from "bun:sqlite";
import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import {
  idFrom,
  prepareInstallFixture,
  runCli,
  storeTables,
  type Fixture,
  withFixture,
} from "./helpers.ts";

setDefaultTimeout(15_000);

function session(id: string, pid = process.pid): Record<string, string> {
  return { MAESTRO_SESSION_ID: id, MAESTRO_SESSION_PID: String(pid) };
}

async function addWork(fixture: Fixture, title: string, parent?: string): Promise<string> {
  const args = ["work", "add", title];
  if (parent) args.push("--parent", parent);
  return idFrom(await runCli(fixture, args));
}

async function startWork(
  fixture: Fixture,
  id: string,
  holder: string,
  pid = process.pid,
): Promise<void> {
  const started = await runCli(fixture, ["work", "start", id], session(holder, pid));
  expect(started.exitCode).toBe(0);
}

function openDatabase(fixture: Fixture): Database {
  return new Database(join(fixture.repo, ".maestro", "store.db"));
}

test("133 install materializes the dispatch, handback, dependency, and episode contracts", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const installed = await runCli(fixture, ["install"], { PATH: path });
    expect(installed.exitCode).toBe(0);

    const skillRoot = join(fixture.home, "maestro", "skills", "maestro-work");
    const skill = await Bun.file(join(skillRoot, "SKILL.md")).text();
    const writer = await Bun.file(join(skillRoot, "references", "writer.md")).text();
    for (const required of ["## Dispatch", "Lane", "Excluded scope", "references/writer.md", "A+B+C", "COUNCIL_REQUEST"]) {
      expect(skill).toContain(required);
    }
    for (const required of [
      "## Handback",
      "DONE",
      "BLOCKED",
      "UNTESTABLE",
      "UNKNOWN",
      "FAILED",
      "CHALLENGE",
      "REOPEN_REQUEST",
      "DEPENDENCY_REQUEST",
      "COUNCIL_REQUEST",
      "A+B+C",
    ]) {
      expect(writer).toContain(required);
    }
    for (const required of [
      "Attempted",
      "Invariant assumed",
      "Exact failure",
      "What changed between attempts",
      "What did not change",
      "Smallest new information needed",
    ]) {
      expect(skill).toContain(required);
    }
  });
});

test("134 install materializes layered proof, failed traces, learning, and triage", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const installed = await runCli(fixture, ["install"], { PATH: path });
    expect(installed.exitCode).toBe(0);

    const verifyRoot = join(fixture.home, "maestro", "skills", "maestro-verify");
    const skill = await Bun.file(join(verifyRoot, "SKILL.md")).text();
    for (const required of [
      "source",
      "artifact",
      "installed",
      "live",
      "journey",
      "NOT TESTED",
      "Assumptions not verified",
      "Residual risks",
      '"failed: ',
    ]) {
      expect(skill).toContain(required);
    }

  });
});

test("135 install materializes intake, council reconcile, and handoff doctrine", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const installed = await runCli(fixture, ["install"], { PATH: path });
    expect(installed.exitCode).toBe(0);

    const skillsRoot = join(fixture.home, "maestro", "skills");
    const design = await Bun.file(join(skillsRoot, "maestro-design", "SKILL.md")).text();
    expect(design.indexOf("## Intake")).toBeGreaterThan(-1);
    expect(design.indexOf("## Intake")).toBeLessThan(design.indexOf("## Recall pass first"));
    for (const required of [
      "state unknown",
      "several architectures",
      "contract clear",
      "candidate needs breaking",
      "hard-to-reverse fork",
      "ROI",
      "## Council",
      "`maestro-council`",
    ]) {
      expect(design).toContain(required);
    }
    // w625: the eight reconcile axes moved from maestro-design's Council
    // section, now a pointer, into maestro-council's Lead draft.
    const council = await Bun.file(join(skillsRoot, "maestro-council", "SKILL.md")).text();
    const leadDraft = council.slice(council.indexOf("7. Draft the verdict"), council.indexOf("8. Audit the draft"));
    for (const axis of [
      "premise",
      "mechanism",
      "boundary",
      "failure",
      "reversibility",
      "evidence",
      "authority",
      "proof",
    ]) {
      expect(leadDraft).toContain(`\`${axis}\``);
    }

    const bundle = await Bun.file(join(skillsRoot, "maestro-bundle", "SKILL.md")).text();
    for (const required of [
      "break-before-make",
      "owner changes",
      "dependency becomes its own branch",
      "role changes",
      "context is full of false starts",
    ]) {
      expect(bundle).toContain(required);
    }
  });
});

test("136 bundle open scaffolds the NOTES handoff packet after Next Action", async () => {
  await withFixture(async (fixture) => {
    const opened = await runCli(fixture, ["bundle", "open", "slp-handoff"]);
    expect(opened.exitCode).toBe(0);

    const notes = await Bun.file(
      join(fixture.repo, ".maestro", "bundle", "slp-handoff", "NOTES.md"),
    ).text();
    const nextAction = notes.indexOf("## Next Action");
    const authority = notes.indexOf("## Authority");
    const failed = notes.indexOf("## Failed approaches");
    const doNotRepeat = notes.indexOf("## Do not repeat");
    expect(authority).toBeGreaterThan(nextAction);
    expect(failed).toBeGreaterThan(authority);
    expect(doNotRepeat).toBeGreaterThan(failed);
  });
});

test("137 SessionStart carries the finding rule and UserPromptSubmit carries session state alone", async () => {
  await withFixture(async (fixture) => {
    const session = {
      MAESTRO_SESSION_ID: "slp-brief",
      MAESTRO_SESSION_PID: String(process.pid),
    };
    const start = await runCli(fixture, ["hook", "record", "--event", "SessionStart"], session);
    expect(start.exitCode).toBe(0);
    expect(start.stdout).toContain(
      "  a finding is a note or a report, never a new card; rules: ~/maestro/WORKFLOW.md\n",
    );

    const prompt = await runCli(
      fixture,
      ["hook", "record", "--event", "UserPromptSubmit"],
      session,
    );
    expect(prompt.exitCode).toBe(0);
    // The policy list, the next verb and the recipe pointer are stated once on
    // SessionStart; a prompt-time brief carries only what changes between turns.
    expect(prompt.stdout).toBe("");
  });
});

test("148 install retires maestro's Claude PreToolUse group and keeps foreign ones (d875)", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const first = await runCli(fixture, ["install"], { PATH: path });
    expect(first.exitCode).toBe(0);

    type HookConfig = {
      hooks: Record<
        string,
        Array<{ hooks: Array<{ command: string; type: string }>; matcher?: string }>
      >;
    };
    const claudePath = join(fixture.repo, ".claude", "settings.json");
    const codexPath = join(fixture.repo, ".codex", "hooks.json");
    const firstClaude = JSON.parse(await Bun.file(claudePath).text()) as HookConfig;
    const firstCodex = JSON.parse(await Bun.file(codexPath).text()) as HookConfig;
    for (const config of [firstClaude, firstCodex]) {
      expect(config.hooks.SessionStart).toBeArray();
      expect(config.hooks.UserPromptSubmit).toBeArray();
      expect(config.hooks.PreToolUse).toBeUndefined();
      expect(config.hooks.PostToolUse).toBeUndefined();
    }

    const staleManaged = {
      matcher: "Agent|Task",
      hooks: [{ type: "command", command: "bun \"${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/maestro-record.ts\"" }],
    };
    const foreignPreToolUse = {
      matcher: "Write",
      hooks: [{ type: "command", command: "foreign-pre-tool-hook" }],
    };
    firstClaude.hooks.PreToolUse = [foreignPreToolUse, staleManaged];
    await Bun.write(claudePath, `${JSON.stringify(firstClaude, null, 2)}\n`);

    const second = await runCli(fixture, ["install"], { PATH: path });
    expect(second.exitCode).toBe(0);
    const secondClaudeText = await Bun.file(claudePath).text();
    const secondClaude = JSON.parse(secondClaudeText) as HookConfig;
    expect(secondClaude.hooks.PreToolUse).toEqual([foreignPreToolUse]);
    expect((JSON.parse(await Bun.file(codexPath).text()) as HookConfig).hooks.PreToolUse)
      .toBeUndefined();
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    expect(await Bun.file(claudePath).text()).toBe(secondClaudeText);

    const uninstalled = await runCli(fixture, ["uninstall"], { PATH: path });
    expect(uninstalled.exitCode).toBe(0);
    const remainingClaude = JSON.parse(await Bun.file(claudePath).text()) as HookConfig;
    expect(remainingClaude.hooks.PreToolUse).toEqual([foreignPreToolUse]);
    expect(remainingClaude.hooks.SessionStart).toBeUndefined();
    expect(remainingClaude.hooks.UserPromptSubmit).toBeUndefined();
    expect(remainingClaude.hooks.PostToolUse).toBeUndefined();
    expect(await Bun.file(codexPath).exists()).toBe(false);
  });
});

test("pstack-port: a stale PreToolUse hook from an older install records nothing and prints nothing (d875)", async () => {
  await withFixture(async (fixture) => {
    const work = await addWork(fixture, "held while a sub-agent spawns");
    await startWork(fixture, work, "stale-hook-holder");
    const fired = await runCli(
      fixture,
      ["hook", "record", "--event", "PreToolUse", "--harness", "claude"],
      session("stale-hook-holder"),
      JSON.stringify({ tool_name: "Agent" }),
    );
    expect(fired.exitCode).toBe(0);
    expect(fired.stdout).toBe("");
    expect(storeTables(fixture)).not.toContain("sessions");
  });
});

test("150 install stays inert and preserves work and decisions", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const work = await addWork(fixture, "immutable attention subject");
    await startWork(fixture, work, "worker-session");
    for (const text of ["failed: first", "failed: second", "failed: third"]) {
      await runCli(fixture, ["work", "note", work, text], session("worker-session"));
    }
    await runCli(fixture, ["decision", "draft", "unchanged draft", "--work", work]);
    const snapshot = () => {
      const database = openDatabase(fixture);
      try {
        return {
          work: JSON.stringify(database.query("SELECT * FROM work ORDER BY id").all()),
          decisions: JSON.stringify(database.query("SELECT * FROM decisions ORDER BY id").all()),
        };
      } finally {
        database.close();
      }
    };

    const beforeInstall = snapshot();
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    expect(snapshot()).toEqual(beforeInstall);
  });
});

