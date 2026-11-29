import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  idFrom,
  runCli,
  type Fixture,
  withFixture,
} from "./helpers.ts";

function loopDatabase(fixture: Fixture): Database {
  return new Database(join(fixture.repo, ".maestro", "store.db"));
}

test("154 a stale-to-current search backfill runs once and then preserves current rows", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["version"])).exitCode).toBe(0);
    const database = loopDatabase(fixture);
    try {
      database.query("UPDATE search_index_state SET version = 0").run();
      database
        .query("INSERT INTO search_index(surface, entity_id, text) VALUES ('log', 'remove', 'remove sentinel')")
        .run();
    } finally {
      database.close();
    }

    expect((await runCli(fixture, ["version"])).exitCode).toBe(0);
    const afterRebuild = loopDatabase(fixture);
    try {
      expect(
        afterRebuild
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM search_index WHERE surface = 'log' AND entity_id = 'remove'",
          )
          .get()?.count,
      ).toBe(0);
      expect(
        afterRebuild
          .query<{ version: number }, []>("SELECT version FROM search_index_state")
          .get()?.version,
      ).toBe(1);
      afterRebuild
        .query("INSERT INTO search_index(surface, entity_id, text) VALUES ('log', 'keep', 'keep sentinel')")
        .run();
    } finally {
      afterRebuild.close();
    }

    expect((await runCli(fixture, ["version"])).exitCode).toBe(0);
    const stable = loopDatabase(fixture);
    try {
      expect(
        stable
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM search_index WHERE surface = 'log' AND entity_id = 'keep'",
          )
          .get()?.count,
      ).toBe(1);
    } finally {
      stable.close();
    }
  });
});

test("155 a stale search backfill version rebuilds exactly the next boot", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["version"])).exitCode).toBe(0);
    const database = loopDatabase(fixture);
    try {
      database.query("UPDATE search_index_state SET version = 0").run();
      database
        .query("INSERT INTO search_index(surface, entity_id, text) VALUES ('log', 'once', 'rebuild once')")
        .run();
    } finally {
      database.close();
    }

    expect((await runCli(fixture, ["version"])).exitCode).toBe(0);
    const afterRebuild = loopDatabase(fixture);
    try {
      expect(
        afterRebuild
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM search_index WHERE surface = 'log' AND entity_id = 'once'",
          )
          .get()?.count,
      ).toBe(0);
      expect(
        afterRebuild.query<{ version: number }, []>("SELECT version FROM search_index_state").get()
          ?.version,
      ).toBe(1);
      afterRebuild
        .query("INSERT INTO search_index(surface, entity_id, text) VALUES ('log', 'once', 'rebuild once')")
        .run();
    } finally {
      afterRebuild.close();
    }

    expect((await runCli(fixture, ["version"])).exitCode).toBe(0);
    const stable = loopDatabase(fixture);
    try {
      expect(
        stable
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM search_index WHERE surface = 'log' AND entity_id = 'once'",
          )
          .get()?.count,
      ).toBe(1);
    } finally {
      stable.close();
    }
  });
});

test("157 search still finds fresh native surfaces", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(
      await runCli(fixture, ["work", "add", "freshworktoken"]),
    );
    expect((await runCli(fixture, ["work", "note", work, "freshnotetoken"])).exitCode).toBe(0);
    expect(
      (
        await runCli(fixture, [
          "decision",
          "draft",
          "freshdecisiontoken",
          "--rationale",
          "fixture",
          "--work",
          work,
        ])
      ).exitCode,
    ).toBe(0);
    expect(
      (await runCli(fixture, ["hook", "record", "--event", "freshlogtoken"])).exitCode,
    ).toBe(0);

    for (const [term, expected] of [
      ["freshworktoken", work],
      ["freshnotetoken", work],
      ["freshdecisiontoken", "decision"],
      ["freshlogtoken", "hook.record"],
    ] satisfies Array<[string, string]>) {
      const result = await runCli(fixture, ["search", term]);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(expected);
    }
  });
});
