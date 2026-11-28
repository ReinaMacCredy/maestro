import { expect, test } from "bun:test";
import { idFrom, runCli, withFixture } from "./helpers.ts";

function sessionEnvironment(id: string, pid = process.pid): Record<string, string> {
  return {
    MAESTRO_SESSION_ID: id,
    MAESTRO_SESSION_PID: String(pid),
  };
}


test("B3.6 hook briefs list live peers holding nothing and print no checkpoint once start writes no holder, and stay silent when alone", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(await runCli(fixture, ["work", "add", "peer parent"]));
    const held = idFrom(
      await runCli(fixture, ["work", "add", "peer-held work", "--parent", parent]),
    );
    expect((await runCli(fixture, ["work", "start", held], sessionEnvironment("peer-a"))).exitCode).toBe(0);
    expect(
      (await runCli(
        fixture,
        // The literal two-character \\n an agent types in a shell, not a newline.
        ["work", "note", held, "checkpoint:\\nstate: half done\\nnext: finish the seam"],
        sessionEnvironment("peer-a"),
      )).exitCode,
    ).toBe(0);
    const holderBrief = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      sessionEnvironment("peer-a"),
    );
    expect(holderBrief.stdout).not.toContain("checkpoint ");
    const holderPrompt = await runCli(
      fixture,
      ["hook", "record", "--event", "UserPromptSubmit"],
      sessionEnvironment("peer-a"),
    );
    expect(holderPrompt.stdout).toContain("held work: none");
    expect(holderPrompt.stdout).not.toContain("checkpoint ");

    const brief = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      sessionEnvironment("peer-b"),
    );
    expect(brief.stdout).toContain("live peers:");
    expect(brief.stdout).toContain("- peer-a holds: none");
    expect(brief.stdout).not.toContain(held);
    expect(brief.stdout).not.toContain("checkpoint ");
  });

  await withFixture(async (fixture) => {
    const brief = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      sessionEnvironment("solo"),
    );
    expect(brief.stdout).not.toContain("live peers:");
  });
});
