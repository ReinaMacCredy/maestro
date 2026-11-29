import { expect, test } from "bun:test";
import { join } from "node:path";
import { prepareInstallFixture, runCli, withFixture } from "./helpers.ts";

const OWNER = { MAESTRO_SESSION_ID: "eperm-owner", MAESTRO_SESSION_PID: "1" };
const PEER = {
  MAESTRO_SESSION_ID: "reader-peer",
  MAESTRO_SESSION_PID: String(process.pid),
};


test("62 work cancel is terminal and evidenced", async () => {
  await withFixture(async (fixture) => {
    const add = (title: string, extra: string[] = []) =>
      runCli(
        fixture,
        [
          "work",
          "add",
          title,
          "--acceptance",
          "n/a",
          ...extra,
        ],
        PEER,
      );

    expect((await add("orphan stub")).exitCode).toBe(0); // w1
    expect((await add("second item")).exitCode).toBe(0); // w2
    expect((await add("third item")).exitCode).toBe(0); // w3
    expect((await add("done item")).exitCode).toBe(0); // w4

    // --reason is required.
    const bare = await runCli(fixture, ["work", "cancel", "w1"], PEER);
    expect(bare.exitCode).not.toBe(0);

    const cancelled = await runCli(
      fixture,
      ["work", "cancel", "w1", "--reason", "duplicate of w6 created while fixing flags"],
      PEER,
    );
    expect(cancelled.exitCode).toBe(0);

    const list = await runCli(fixture, ["work", "list", "--all"], PEER);
    expect(list.stdout).toContain("[cancelled] orphan stub");

    type Listed = { gate: unknown; id: string; title: string };
    const listed = async (): Promise<Listed[]> => {
      const result = await runCli(fixture, ["work", "list", "--json"], PEER);
      expect(result.exitCode).toBe(0);
      return (JSON.parse(result.stdout).data as { works: Listed[] }).works;
    };
    const startable = (works: Listed[]) =>
      works.filter((work) => work.gate === null).map((work) => work.title);
    const openWork = await listed();
    expect(startable(openWork)).not.toContain("orphan stub");

    const doneCancelled = await runCli(
      fixture,
      ["work", "done", "w1", "--proof", "y"],
      PEER,
    );
    expect(doneCancelled.exitCode).not.toBe(0);

    const twice = await runCli(
      fixture,
      ["work", "cancel", "w1", "--reason", "again"],
      PEER,
    );
    expect(twice.exitCode).not.toBe(0);

    const shown = await runCli(fixture, ["work", "show", "w1"], PEER);
    expect(shown.stdout).toContain("cancelled");
    expect(shown.stdout).toContain("duplicate of w6");

    // A done item refuses cancel.
    const doneOk = await runCli(
      fixture,
      ["work", "done", "w4", "--proof", "p"],
      PEER,
    );
    expect(doneOk.exitCode).toBe(0);
    const cancelDone = await runCli(
      fixture,
      ["work", "cancel", "w4", "--reason", "too late"],
      PEER,
    );
    expect(cancelDone.exitCode).not.toBe(0);
  });
});

test("63 [lint] install leaves repository instructions owner-managed", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);

    const installed = await runCli(fixture, ["install"], { PATH: path });
    expect(installed.exitCode).toBe(0);
    expect(await Bun.file(join(fixture.repo, "AGENTS.md")).exists()).toBe(false);
    expect(await Bun.file(join(fixture.repo, "CLAUDE.md")).exists()).toBe(false);
    expect(await Bun.file(join(fixture.home, "maestro", "SLP.md")).exists()).toBe(false);
  });
});
