import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { copyFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { runCli, runCliAt, runOlderCliAt, withFixture, type CliResult, type Fixture } from "./helpers.ts";

async function ok(fixture: Fixture, args: string[], cwd = fixture.repo): Promise<CliResult> {
  const result = await runCliAt(fixture, cwd, args);
  expect({ args, code: result.exitCode, stderr: result.stderr }).toEqual({ args, code: 0, stderr: "" });
  return result;
}

function failure(result: CliResult): { code: string; message: string; [detail: string]: unknown } {
  return JSON.parse(result.stderr.trim().split("\n").at(-1) ?? "").error as { code: string; message: string };
}

async function hubDirectory(fixture: Fixture): Promise<string> {
  const room = join(fixture.home, "maestro");
  await mkdir(room, { recursive: true });
  return room;
}

test("d925 R1 a decision is waiting, locked, superseded or withdrawn, and the state is stored", async () => {
  await withFixture(async (fixture) => {
    expect((await ok(fixture, ["decision", "draft", "use sqlite", "--rationale", "one file"])).stdout)
      .toBe("d1 [waiting] use sqlite\nrationale: one file\n");
    expect((await ok(fixture, ["decision", "lock", "d1"])).stdout).toBe("d1 [locked] use sqlite\nrationale: one file\n");
    await ok(fixture, ["decision", "draft", "use WAL mode", "--supersedes", "d1"]);
    await ok(fixture, ["decision", "lock", "d2"]);
    expect((await ok(fixture, ["decision", "show", "d1"])).stdout)
      .toBe("d1 [superseded] use sqlite\nrationale: one file\nsuperseded by: d2\n");
    await ok(fixture, ["decision", "draft", "throwaway"]);
    expect((await ok(fixture, ["decision", "withdraw", "d3", "--reason", "a duplicate"])).stdout)
      .toBe("d3 [withdrawn] throwaway\nwithdraw reason: a duplicate\n");
    expect((await ok(fixture, ["decision", "add", "keep JSON compact"])).stdout).toBe("d4 [locked] keep JSON compact\n");

    const database = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
    try {
      expect(database.query("SELECT id, state, withdrawn_at IS NOT NULL AS withdrawn FROM decisions ORDER BY id").all()).toEqual([
        { id: "d1", state: "superseded", withdrawn: 0 },
        { id: "d2", state: "locked", withdrawn: 0 },
        { id: "d3", state: "withdrawn", withdrawn: 1 },
        { id: "d4", state: "locked", withdrawn: 0 },
      ]);
    } finally {
      database.close();
    }

    for (const [args, message] of [
      [["decision", "lock", "d3"], "d3 is withdrawn"],
      [["decision", "lock", "d2"], "d2 is locked"],
      [["decision", "draft", "d3", "edited"], "d3 is withdrawn"],
    ] as const) {
      expect(failure(await runCli(fixture, [...args]))).toMatchObject({ code: "INVALID_STATE", message });
    }
    await ok(fixture, ["decision", "draft", "still waiting"]);
    expect(failure(await runCli(fixture, ["decision", "draft", "d5"])).message)
      .toContain('maestro decision withdraw d5 --reason "<why>" to drop it');
  });
});

test("d925 R1 decision list --state lists every decision in that state in id order", async () => {
  await withFixture(async (fixture) => {
    for (let index = 1; index <= 24; index += 1) await ok(fixture, ["decision", "draft", `choice ${index}`]);
    await ok(fixture, ["decision", "lock", "d2"]);
    await ok(fixture, ["decision", "withdraw", "d3", "--reason", "dropped"]);

    const waiting = (await ok(fixture, ["decision", "list", "--state", "waiting"])).stdout.trimEnd().split("\n");
    expect(waiting).toHaveLength(22);
    expect(waiting[0]).toBe("d1 [waiting] choice 1");
    expect(waiting[1]).toBe("d4 [waiting] choice 4");
    expect(waiting.at(-1)).toBe("d24 [waiting] choice 24");
    expect((await ok(fixture, ["decision", "list", "--state", "locked"])).stdout).toBe("d2 [locked] choice 2\n");
    expect((await ok(fixture, ["decision", "list", "--state", "withdrawn"])).stdout)
      .toBe("d3 [withdrawn] choice 3 | withdraw reason: dropped\n");
    expect((await ok(fixture, ["decision", "list", "--state", "superseded"])).stdout).toBe("");
    const json = JSON.parse((await ok(fixture, ["decision", "list", "--state", "waiting", "--json"])).stdout).data;
    expect(json.decisions.map((decision: { id: string }) => decision.id)).toEqual(waiting.map((line) => line.split(" ")[0]));
    expect(json.total).toBe(24);

    for (const state of ["draft", "open"]) {
      const refused = failure(await runCli(fixture, ["decision", "list", "--state", state]));
      expect(refused).toEqual({ code: "INVALID_VALUE", message: "--state takes waiting, locked, superseded or withdrawn", state });
    }
  });
}, 30_000);

test("d925 R12 decision show and work show read a Hub record as hub:<id> from a repository and inside the Hub", async () => {
  await withFixture(async (fixture) => {
    const room = await hubDirectory(fixture);
    await ok(fixture, ["work", "add", "Hub-side walk", "--acceptance", "the walk is written down"], room);
    await ok(fixture, ["work", "note", "w1", "--state", "two forks walked", "--next", "the third fork"], room);
    await ok(fixture, ["decision", "add", "Seat leases expire after one silent hour", "--rationale", "hub-side rule", "--work", "w1"], room);
    await ok(fixture, ["work", "add", "a repository item"]);
    await ok(fixture, ["decision", "draft", "a repository choice"]);

    for (const [verb, id] of [["decision", "d1"], ["work", "w1"]] as const) {
      for (const json of [[], ["--json"]]) {
        const inHub = await ok(fixture, [verb, "show", id, ...json], room);
        expect(inHub.stdout).toContain(verb === "decision" ? "Seat leases expire" : "Hub-side walk");
        expect((await ok(fixture, [verb, "show", `hub:${id}`, ...json])).stdout).toBe(inHub.stdout);
        expect((await ok(fixture, [verb, "show", `hub:${id}`, ...json], room)).stdout).toBe(inHub.stdout);
      }
    }
    expect((await ok(fixture, ["decision", "show", "d1"])).stdout).toBe("d1 [waiting] a repository choice\n");

    const missing = await runCli(fixture, ["decision", "show", "hub:d9"]);
    expect(missing.exitCode).toBe(1);
    expect(failure(missing)).toMatchObject({ code: "NOT_FOUND", message: "decision not found: d9" });
    expect(failure(await runCli(fixture, ["work", "show", "hub:w9"]))).toMatchObject({
      code: "NOT_FOUND",
      message: "work not found: w9; run: maestro work list",
    });
  });
}, 30_000);

test("d925 R12 hub:<id> names the fix when the Hub has no store or only an older one", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "a repository item"]);
    const store = join(fixture.home, "maestro", ".maestro", "store.db");
    for (const args of [["decision", "show", "hub:d1"], ["work", "show", "hub:w1"]]) {
      const refused = await runCli(fixture, args);
      expect(refused.exitCode).toBe(1);
      expect(failure(refused)).toEqual({
        code: "HUB_UNAVAILABLE",
        message: `the Hub store ${store} does not exist; run maestro install once`,
        hub: join(fixture.home, "maestro"),
      });
    }

    const room = await hubDirectory(fixture);
    const older = await runOlderCliAt(fixture, room, ["decision", "add", "Seat leases expire", "--rationale", "hub-side rule"]);
    expect(older.exitCode).toBe(0);
    for (const args of [["decision", "show", "hub:d1"], ["work", "show", "hub:w1"], ["memory", "list"]]) {
      const refused = await runCli(fixture, args);
      expect(refused.exitCode).toBe(1);
      expect(failure(refused)).toEqual({
        code: "HUB_NEEDS_UPDATE",
        message: `the Hub store ${join(room, ".maestro", "maestro.db")} was written by an older Maestro and has not been rebuilt into ${store}; run maestro update`,
        hub: room,
      });
    }
  });
}, 60_000);

test("d925 R12 a Hub store that maestro update has just rebuilt reads from a repository", async () => {
  await withFixture(async (fixture) => {
    const room = await hubDirectory(fixture);
    for (const args of [
      ["work", "add", "Hub-side walk"],
      ["decision", "add", "Seat leases expire", "--rationale", "hub-side rule", "--work", "w1"],
    ]) {
      const older = await runOlderCliAt(fixture, room, args);
      expect({ args, code: older.exitCode }).toEqual({ args, code: 0 });
    }
    await ok(fixture, ["work", "add", "a repository item"]);
    const updated = await runCli(fixture, ["update"]);
    const store = join(room, ".maestro", "store.db");
    expect(updated.stderr).toContain(`store rebuilt: ${store}`);
    expect(readdirSync(join(room, ".maestro")).filter((name) => name.startsWith("store.db"))).toEqual(["store.db"]);
    const pristine = join(fixture.root, "rebuilt-hub.db");
    copyFileSync(store, pristine);
    const asRebuilt = () => {
      for (const suffix of ["-wal", "-shm"]) rmSync(`${store}${suffix}`, { force: true });
      copyFileSync(pristine, store);
      expect(readdirSync(join(room, ".maestro")).filter((name) => name.startsWith("store.db"))).toEqual(["store.db"]);
    };

    asRebuilt();
    const listed = await runCli(fixture, ["memory", "list"]);
    expect({ code: listed.exitCode, stderr: listed.stderr, stdout: listed.stdout })
      .toEqual({ code: 0, stderr: "", stdout: "no memory facts; run: maestro memory ingest --dry-run\n" });
    asRebuilt();
    expect((await ok(fixture, ["decision", "show", "hub:d1"])).stdout)
      .toBe("d1 [locked] Seat leases expire\nrationale: hub-side rule\nwork: w1\n");
    asRebuilt();
    expect((await ok(fixture, ["work", "show", "hub:w1"])).stdout).toContain("decision: d1 [locked] Seat leases expire\n");
    expect(existsSync(pristine)).toBe(true);
  });
}, 90_000);
