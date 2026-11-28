import { expect, test } from "bun:test";
import { idFrom, runCli, withFixture } from "./helpers.ts";

function sessionEnvironment(id: string, pid = process.pid): Record<string, string> {
  return {
    MAESTRO_SESSION_ID: id,
    MAESTRO_SESSION_PID: String(pid),
  };
}


test("B3.6 the SessionStart brief prints the next: of the 3 most recently noted active cards and counts the rest; a prompt brief and other sessions print no peers", async () => {
  await withFixture(async (fixture) => {
    const ids: string[] = [];
    for (const title of ["first card", "second card", "third card", "fourth card", "open card", "unnoted card"]) {
      ids.push(idFrom(await runCli(fixture, ["work", "add", title])));
    }
    const [first, second, third, fourth, open, unnoted] = ids as [string, string, string, string, string, string];
    for (const id of [first, second, third, fourth, unnoted]) {
      expect((await runCli(fixture, ["work", "start", id], sessionEnvironment("peer-a"))).exitCode).toBe(0);
    }
    for (const [id, note] of [
      [first, "checkpoint:\\nstate: begun\\nnext: stale first step"],
      [second, "checkpoint:\\nstate: half done\\nnext: finish the seam"],
      [third, "checkpoint:\\nstate: drafted"],
      [fourth, "checkpoint:\\nnext: run the suite"],
      [open, "checkpoint:\\nnext: not active"],
      [unnoted, "a plain note"],
      [first, "checkpoint:\\nnext: newest first step"],
    ] as const) {
      // The literal two-character \n an agent types in a shell, not a newline.
      expect((await runCli(fixture, ["work", "note", id, note], sessionEnvironment("peer-a"))).exitCode).toBe(0);
    }

    const brief = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      sessionEnvironment("peer-b"),
    );
    expect(brief.exitCode).toBe(0);
    expect(brief.stdout).toContain(
      [
        `${first} next: newest first step`,
        `${fourth} next: run the suite`,
        `${third} next: none`,
        "+1 more active card with a checkpoint; maestro work list",
      ].join("\n"),
    );
    expect(brief.stdout).not.toContain("finish the seam");
    expect(brief.stdout).not.toContain("not active");
    expect(brief.stdout).not.toContain(unnoted);
    expect(brief.stdout).not.toContain("live peers");
    expect(brief.stdout).not.toContain("peer-a");
    expect(brief.stdout).not.toContain("held work");

    const prompt = await runCli(
      fixture,
      ["hook", "record", "--event", "UserPromptSubmit"],
      sessionEnvironment("peer-a"),
    );
    expect(prompt.exitCode).toBe(0);
    expect(prompt.stdout).toBe("");
  });

  await withFixture(async (fixture) => {
    const brief = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      sessionEnvironment("solo"),
    );
    expect(brief.stdout).not.toContain(" next: ");
    expect(brief.stdout).not.toContain("more active card");
  });
});
