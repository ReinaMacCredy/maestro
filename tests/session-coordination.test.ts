import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { idFrom, recordedPrompts, runCli, storeTables, withFixture } from "./helpers.ts";

test("13 work add, work list and hook record leave a fresh store with no sessions table", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["work", "add", "fresh store"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "list"])).exitCode).toBe(0);
    const recorded = await runCli(fixture, ["hook", "record", "--event", "SessionStart"], {
      MAESTRO_SESSION_ID: "codex-13",
      MAESTRO_SESSION_PID: String(process.pid),
    });

    expect(recorded.exitCode).toBe(0);
    expect(storeTables(fixture)).not.toContain("sessions");
  });
});

test("14 SessionStart brief prints no held work after a start, and no enabled-policies or next line (d911)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "held item", "--kind", "idea"]));
    expect(
      (
        await runCli(fixture, ["work", "start", id], {
          MAESTRO_SESSION_ID: "brief-session",
          MAESTRO_SESSION_PID: String(process.pid),
        })
      ).exitCode,
    ).toBe(0);
    const brief = await runCli(fixture, ["hook", "record", "--event", "SessionStart"], {
      MAESTRO_SESSION_ID: "brief-session",
      MAESTRO_SESSION_PID: String(process.pid),
    });

    expect(brief.exitCode).toBe(0);
    expect(brief.stdout).not.toContain("held work");
    expect(brief.stdout).not.toContain(id);
    expect(brief.stdout).not.toContain("enabled policies");
    expect(brief.stdout).not.toContain("next:");
    expect(brief.stdout).not.toContain("attention");
    expect(brief.stdout).not.toContain("pending message");
  });
});

test("14b method map renders on SessionStart only, not on UserPromptSubmit", async () => {
  await withFixture(async (fixture) => {
    const start = await runCli(fixture, ["hook", "record", "--event", "SessionStart"], {
      MAESTRO_SESSION_ID: "map-session",
      MAESTRO_SESSION_PID: String(process.pid),
    });
    const prompt = await runCli(fixture, ["hook", "record", "--event", "UserPromptSubmit"], {
      MAESTRO_SESSION_ID: "map-session",
      MAESTRO_SESSION_PID: String(process.pid),
    });

    expect(start.exitCode).toBe(0);
    expect(start.stdout).toContain('maestro work done <id> --check "<command>"');
    expect(start.stdout).toContain("maestro topic path <slug>");
    expect(start.stdout).toContain("maestro bundle open <id> --work <workId>");
    expect(start.stdout).toContain("rules: ~/maestro/WORKFLOW.md");
    expect(start.stdout).not.toContain("copy its numbered steps");
    expect(prompt.exitCode).toBe(0);
    expect(prompt.stdout).not.toContain("tracked work");
    expect(prompt.stdout).toBe("");
  });
});

test("14c UserPromptSubmit records the prompt into a listable, searchable corpus", async () => {
  await withFixture(async (fixture) => {
    const submit = await runCli(
      fixture,
      ["hook", "record", "--event", "UserPromptSubmit"],
      { MAESTRO_SESSION_ID: "prompt-session", MAESTRO_SESSION_PID: String(process.pid) },
      JSON.stringify({
        hook_event_name: "UserPromptSubmit",
        prompt: "please fix the flaky login retry test",
      }),
    );
    const start = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      { MAESTRO_SESSION_ID: "prompt-session", MAESTRO_SESSION_PID: String(process.pid) },
      JSON.stringify({ hook_event_name: "SessionStart", prompt: "session start noise" }),
    );
    const found = await runCli(fixture, ["search", "flaky login retry"]);

    expect(submit.exitCode).toBe(0);
    expect(start.exitCode).toBe(0);
    const prompts = recordedPrompts(fixture, "");
    expect(prompts).toContain("please fix the flaky login retry test");
    expect(prompts).not.toContain("session start noise");
    expect(found.exitCode).toBe(0);
    expect(found.stdout).toContain("(prompt");
    expect(found.stdout).toContain("flaky login retry");

    const older = new Database(join(fixture.repo, ".maestro", "maestro.db"));
    older
      .query("INSERT INTO prompts (session_id, text, created_at) VALUES (?, ?, ?)")
      .run("0f8e2c1a-v0127-session", "an older flaky login retry prompt", new Date().toISOString());
    older.close();
    const both = await runCli(fixture, ["search", "flaky login retry"]);
    expect(both.exitCode).toBe(0);
    expect(both.stdout).not.toContain("0f8e2c1a-v0127-session");
    const promptLines = both.stdout.split("\n").filter((line) => line.includes("(prompt"));
    expect(promptLines).toHaveLength(2);
    for (const line of promptLines) expect(line).toContain("(prompt, recorded)");
  });
});
