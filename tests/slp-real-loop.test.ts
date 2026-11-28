import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  prepareInstallFixture,
  runCli,
  withFixture,
  type Fixture,
} from "./helpers.ts";

async function recreatePreAnchorSessionStore(
  fixture: Fixture,
): Promise<{ databasePath: string; schemaBefore: unknown[] }> {
  const databasePath = join(fixture.repo, ".maestro", "maestro.db");
  const database = new Database(databasePath);
  database.exec(`
    DROP TABLE IF EXISTS sessions;
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      pid INTEGER NOT NULL,
      last_event TEXT NOT NULL,
      last_seen TEXT NOT NULL,
      harness TEXT
    );
  `);
  // A live row needs a host that was running when it was last seen: pid 1,
  // seen two hours ago or just after boot on a machine younger than that.
  const booted = Date.parse(
    Bun.spawnSync(["ps", "-o", "lstart=", "-p", "1"], { env: { LC_ALL: "C" } }).stdout.toString().trim(),
  );
  const lastSeen = new Date(Math.max(booted + 1000, Date.now() - 2 * 60 * 60_000)).toISOString();
  database
    .query(
      "INSERT INTO sessions (id, pid, last_event, last_seen, harness) VALUES (?, ?, 'SessionStart', ?, 'codex')",
    )
    .run("legacy-live", 1, lastSeen);
  database
    .query(
      "INSERT INTO sessions (id, pid, last_event, last_seen, harness) VALUES (?, ?, 'SessionStart', ?, 'codex')",
    )
    .run("legacy-dead", 2_147_483_647, lastSeen);
  const schemaBefore = database
    .query("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();
  database.close();
  return { databasePath, schemaBefore };
}

test("200 the read-only brief over a store with pre-anchor session rows names no session", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    await recreatePreAnchorSessionStore(fixture);

    const diagnosed = await runCli(fixture, ["doctor"], { PATH: path });
    expect(diagnosed.exitCode).toBe(0);
    const brief = await runCli(fixture, ["brief", "--session"], {
      MAESTRO_READ_ONLY: "1",
    });
    expect(brief.exitCode).toBe(0);
    expect(brief.stdout).toContain("maestro: tracked work");
    expect(brief.stdout).not.toContain("legacy-live");
    expect(brief.stdout).not.toContain("legacy-dead");
  });
});

test("352 [closeout-only] doctor, read-only status and writable work verbs leave the pre-anchor sessions table and its rows as they were", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    const { databasePath, schemaBefore } = await recreatePreAnchorSessionStore(fixture);

    expect((await runCli(fixture, ["doctor"], { PATH: path })).exitCode).toBe(0);
    expect(
      (await runCli(fixture, ["brief", "--session"], { MAESTRO_READ_ONLY: "1" })).exitCode,
    ).toBe(0);
    expect((await runCli(fixture, ["work", "add", "after a v0.127 store"])).exitCode).toBe(0);
    const listed = await runCli(fixture, ["work", "list"]);
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toContain("after a v0.127 store");

    const verified = new Database(databasePath, { readonly: true });
    const schemaAfter = verified
      .query("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all();
    const columns = verified
      .query<{ name: string }, []>("PRAGMA table_info(sessions)")
      .all()
      .map((column) => column.name);
    const rows = verified
      .query<{ id: string }, []>("SELECT id FROM sessions ORDER BY id")
      .all()
      .map((row) => row.id);
    verified.close();
    expect(rows).toEqual(["legacy-dead", "legacy-live"]);
    expect(schemaAfter).toEqual(schemaBefore);
    expect(columns).not.toContain("anchor");
    expect(columns).not.toContain("scope");
  });
});
