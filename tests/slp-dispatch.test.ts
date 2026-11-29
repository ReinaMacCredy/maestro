import { expect, setDefaultTimeout, test } from "bun:test";
import { idFrom, runCli, withFixture } from "./helpers.ts";

setDefaultTimeout(15_000);

function session(id: string): Record<string, string> {
  return {
    MAESTRO_SESSION_ID: id,
    MAESTRO_SESSION_PID: String(process.pid),
  };
}

test("182 work list and work show preserve stable work fields while adding decisions", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(
      await runCli(fixture, ["work", "add", "read path item"]),
    );
    const listBefore = await runCli(fixture, ["work", "list"], session("lane-reader"));
    const decision = idFrom(
      await runCli(fixture, [
        "decision",
        "draft",
        "keep decisions attached to work",
        "--work",
        work,
      ]),
    );

    const listAfter = await runCli(fixture, ["work", "list"], session("lane-reader"));
    const showAfter = await runCli(fixture, ["work", "show", work]);

    expect(listAfter.stdout.split("\n")[0]).toBe(listBefore.stdout.split("\n")[0]);
    expect(showAfter.stdout).toContain(`decision: ${decision} [waiting] keep decisions attached to work`);

    const showJson = await runCli(fixture, ["work", "show", work, "--json"]);
    expect(showJson.exitCode).toBe(0);
    const showEnvelope = JSON.parse(showJson.stdout) as {
      data: {
        decisions: Array<{ id: string }>;
        work: { id: string; state: string; title: string };
      };
    };
    expect(showEnvelope.data.work).toEqual(expect.objectContaining({
      id: work,
      state: "open",
      title: "read path item",
    }));
    expect(showEnvelope.data.decisions.map((item) => item.id)).toContain(decision);
  });
});
