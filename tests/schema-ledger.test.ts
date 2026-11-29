import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { olderStoreFile, schemaGeneration, storeFile } from "../src/kernel/store.ts";
import { runCli, withFixture, type Fixture } from "./helpers.ts";

function storePath(fixture: Fixture): string {
  return join(fixture.repo, ".maestro", storeFile);
}

function userVersion(path: string): number {
  const database = new Database(path, { readonly: true });
  try {
    return database.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? -1;
  } finally {
    database.close();
  }
}

function setUserVersion(path: string, value: number): void {
  const database = new Database(path);
  try {
    database.exec(`PRAGMA user_version = ${value}`);
  } finally {
    database.close();
  }
}

test("628 a store records the schema generation that wrote it", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["work", "list"])).exitCode).toBe(0);
    expect(userVersion(storePath(fixture))).toBeGreaterThan(0);
  });
});

test("520 an older maestro refuses a store a newer one wrote, rather than writing into it", async () => {
  await withFixture(async (fixture) => {
    await runCli(fixture, ["work", "add", "before the upgrade"]);
    const path = storePath(fixture);
    const current = userVersion(path);
    // The store now claims a schema this binary has never heard of, which is
    // what a stale shim or a downgrade sees after someone else upgrades.
    setUserVersion(path, current + 1);

    const write = await runCli(fixture, ["work", "add", "after"]);
    const read = await runCli(fixture, ["work", "list"]);

    for (const result of [write, read]) {
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("STORE_TOO_NEW");
      expect(result.stderr).toContain("maestro update");
    }
    // Refusing means refusing: the newer store keeps its own generation.
    expect(userVersion(path)).toBe(current + 1);
  });
});

function olderPath(fixture: Fixture): string {
  return join(fixture.repo, ".maestro", olderStoreFile);
}

function seedOlderStore(fixture: Fixture, generation: number): string {
  const path = olderPath(fixture);
  const database = new Database(path);
  try {
    database.exec("CREATE TABLE work (id TEXT PRIMARY KEY, title TEXT NOT NULL)");
    database.exec("INSERT INTO work VALUES ('w1', 'kept')");
    database.exec(`PRAGMA user_version = ${generation}`);
  } finally {
    database.close();
  }
  return path;
}

function storeShape(path: string): { bytes: string; objects: string[]; version: number } {
  const database = new Database(path, { readonly: true });
  try {
    return {
      bytes: new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex"),
      objects: database
        .query<{ sql: string | null }, []>("SELECT sql FROM sqlite_master ORDER BY name")
        .all()
        .map((row) => row.sql ?? ""),
      version: database.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? -1,
    };
  } finally {
    database.close();
  }
}

test("521 a store an older Maestro wrote refuses reads and writes, names maestro update, and is left as found", async () => {
  for (const generation of [0, 1]) {
    await withFixture(async (fixture) => {
      const older = seedOlderStore(fixture, generation);
      const before = storeShape(older);

      const refusals = [
        await runCli(fixture, ["work", "add", "after"]),
        await runCli(fixture, ["work", "list"]),
        await runCli(fixture, ["work", "list"], { MAESTRO_READ_ONLY: "1" }),
      ];

      for (const result of refusals) {
        expect(result.exitCode).toBe(1);
        const failure = JSON.parse(result.stderr) as { error: { code: string; fix: string; message: string; older: string } };
        expect(failure.error.code).toBe("STORE_NEEDS_UPDATE");
        expect(failure.error.fix).toBe("run maestro update");
        expect(failure.error.message).toContain("run maestro update");
        expect(failure.error.older).toEndWith(join(".maestro", olderStoreFile));
        expect(result.stdout).toBe("");
      }
      expect(storeShape(older)).toEqual(before);
      expect(existsSync(storePath(fixture))).toBe(false);
    });
  }
});

test("522 a harness hook on an older store exits 0, and only the session start prints the fix", async () => {
  await withFixture(async (fixture) => {
    const older = seedOlderStore(fixture, 1);
    const before = storeShape(older);

    const started = await runCli(fixture, ["hook", "record", "--event", "SessionStart"]);
    expect({ code: started.exitCode, stderr: started.stderr }).toEqual({ code: 0, stderr: "" });
    expect(started.stdout).toContain("run maestro update");
    expect(started.stdout).toContain(join(".maestro", olderStoreFile));

    const prompted = await runCli(
      fixture,
      ["hook", "record", "--event", "UserPromptSubmit"],
      {},
      JSON.stringify({ prompt: "carry on" }),
    );
    expect(prompted).toEqual({ exitCode: 0, stderr: "", stdout: "" });
    expect(storeShape(older)).toEqual(before);
    expect(existsSync(storePath(fixture))).toBe(false);
  });
});

test("523 version, help and doctor answer beside an older store without creating the new one", async () => {
  await withFixture(async (fixture) => {
    const older = seedOlderStore(fixture, 1);
    const before = storeShape(older);

    const version = await runCli(fixture, ["version"]);
    expect({ code: version.exitCode, stderr: version.stderr }).toEqual({ code: 0, stderr: "" });
    const help = await runCli(fixture, ["help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("\n  work ");

    const doctor = await runCli(fixture, ["doctor"]);
    expect(doctor.exitCode).toBe(1);
    expect(doctor.stderr).toContain("was written by an older Maestro and has not been rebuilt");
    expect(doctor.stderr).toContain("fix: run maestro update");
    expect(doctor.stderr).not.toContain("store is missing");
    expect(storeShape(older)).toEqual(before);
    expect(existsSync(storePath(fixture))).toBe(false);
  });
});

test("524 an empty older file is no store, and a fresh store is stamped with the generation this build writes", async () => {
  await withFixture(async (fixture) => {
    new Database(olderPath(fixture)).close();
    expect((await runCli(fixture, ["work", "list"])).exitCode).toBe(0);
    expect(userVersion(storePath(fixture))).toBe(schemaGeneration);
    expect(schemaGeneration).toBe(2);
  });
});

function withDatabase(path: string, run: (database: Database) => void): void {
  const database = new Database(path);
  try {
    run(database);
  } finally {
    database.close();
  }
}

async function createdId(fixture: Fixture, args: string[]): Promise<string> {
  const result = await runCli(fixture, [...args, "--json"]);
  expect({ code: result.exitCode, stderr: result.stderr }).toMatchObject({ code: 0 });
  const data = (JSON.parse(result.stdout) as { data: { decision?: { id: string }; work?: { id: string } } }).data;
  return (data.work ?? data.decision)!.id;
}

const addWork = (fixture: Fixture, title: string) =>
  createdId(fixture, ["work", "add", title]);
const draftDecision = (fixture: Fixture, text: string) => createdId(fixture, ["decision", "draft", text]);

test("d894 ids count 1, 2, 3 in a fresh store", async () => {
  await withFixture(async (fixture) => {
    expect([await addWork(fixture, "a"), await addWork(fixture, "b"), await addWork(fixture, "c")])
      .toEqual(["w1", "w2", "w3"]);
    expect([await draftDecision(fixture, "a"), await draftDecision(fixture, "b"), await draftDecision(fixture, "c")])
      .toEqual(["d1", "d2", "d3"]);
  });
});

test("d894 plain cards and decisions draw above the SLP ledgers, and the counter never goes back", async () => {
  await withFixture(async (fixture) => {
    await addWork(fixture, "plain");
    const path = storePath(fixture);
    withDatabase(path, (database) => {
      database.exec("CREATE TABLE slp_work (id TEXT PRIMARY KEY)");
      database.exec("CREATE TABLE slp_decisions (id TEXT PRIMARY KEY)");
      database.exec("INSERT INTO slp_work VALUES ('w7')");
      database.exec("INSERT INTO slp_decisions VALUES ('d9')");
    });

    expect(await addWork(fixture, "above slp")).toBe("w8");
    expect(await draftDecision(fixture, "above slp")).toBe("d10");

    withDatabase(path, (database) => {
      database.exec("DELETE FROM work WHERE id = 'w8'");
      database.exec("DELETE FROM slp_work");
      database.exec("DELETE FROM decisions WHERE id = 'd10'");
      database.exec("DELETE FROM slp_decisions");
    });
    expect(await addWork(fixture, "after delete")).toBe("w9");
    expect(await draftDecision(fixture, "after delete")).toBe("d11");
  });
});

test("d894 a store whose ledgers already share ids shows them as before, and opens read-only without the counter", async () => {
  await withFixture(async (fixture) => {
    const work = await addWork(fixture, "plain card");
    const decision = await draftDecision(fixture, "plain decision");
    const path = storePath(fixture);
    withDatabase(path, (database) => {
      database.exec("CREATE TABLE slp_work (id TEXT PRIMARY KEY)");
      database.exec(
        `CREATE TABLE slp_decisions (id TEXT PRIMARY KEY, team_id TEXT, generation INTEGER, choice TEXT,
          why TEXT, scope TEXT, work_id TEXT, replaces_id TEXT, actor TEXT, created_at TEXT)`,
      );
      database.query("INSERT INTO slp_work VALUES (?)").run(work);
      database
        .query(
          "INSERT INTO slp_decisions VALUES (?, 't', 1, 'slp ruling', 'why', 'team', NULL, NULL, 'lead', '2026-01-01T00:00:00Z')",
        )
        .run(decision);
      database.exec("DROP TABLE IF EXISTS id_counters");
    });

    const observedWork = await runCli(fixture, ["work", "show", work], { MAESTRO_READ_ONLY: "1" });
    expect(observedWork.exitCode).toBe(0);
    expect(observedWork.stdout).toContain("plain card");
    const pluginOff = await runCli(fixture, ["decision", "show", decision], { MAESTRO_READ_ONLY: "1" });
    expect(pluginOff.exitCode).toBe(0);
    expect(pluginOff.stdout).toContain("plain decision");
    expect(pluginOff.stdout).toContain(`${decision} [team] by lead (project store)\nwork: none\nchoice: slp ruling\nwhy: why`);
    expect(pluginOff.stdout).toContain("read-only: the slp plugin that recorded this ruling is retired");
    expect(pluginOff.stdout).not.toContain("plugin enable");
    withDatabase(path, (database) => {
      expect(database.query("SELECT name FROM sqlite_master WHERE name = 'id_counters'").get()).toBeNull();
    });

    expect(await addWork(fixture, "next")).toBe("w2");
    expect(await draftDecision(fixture, "next")).toBe("d2");

    const found = await runCli(fixture, ["search", "ruling"]);
    expect(found.exitCode).toBe(0);
    expect(found.stdout).toContain(decision);
    expect(found.stdout).toContain("slp ruling");
  });
});
