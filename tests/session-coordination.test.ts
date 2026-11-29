import { expect, test } from "bun:test";
import { idFrom, runCli, storeTables, withFixture } from "./helpers.ts";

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

