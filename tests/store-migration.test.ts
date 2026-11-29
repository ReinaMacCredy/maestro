import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { olderStoreFile, storeFile } from "../src/kernel/store.ts";
import {
  initializeGitRepository,
  runCli,
  runOlderCli,
  runTool,
  withFixture,
  type CliResult,
  type Fixture,
} from "./helpers.ts";

const olderPath = (fixture: Fixture) => join(realpathSync(fixture.repo), ".maestro", olderStoreFile);
const storePath = (fixture: Fixture) => join(realpathSync(fixture.repo), ".maestro", storeFile);
const sha256 = (path: string) => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");
const storeFiles = (fixture: Fixture) =>
  readdirSync(join(fixture.repo, ".maestro")).filter((name) => name.startsWith(storeFile)).sort();

async function older(fixture: Fixture, args: string[]): Promise<CliResult> {
  const result = await runOlderCli(fixture, args);
  expect({ args, code: result.exitCode, stderr: result.stderr }).toEqual({ args, code: 0, stderr: "" });
  return result;
}

async function seedOlderStore(fixture: Fixture): Promise<string> {
  await older(fixture, ["work", "add", "Build the exporter", "--kind", "feature", "--acceptance", "export runs"]);
  await older(fixture, ["work", "add", "Write the encoder", "--parent", "w1"]);
  await older(fixture, ["work", "note", "w1", "the encoder comes first"]);
  await older(fixture, ["decision", "add", "CSV is the first format", "--rationale", "the owner asked for it"]);
  await older(fixture, ["work", "done", "w2", "--evidence", "bun test encoder: 9 pass"]);
  const database = new Database(olderPath(fixture));
  database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  database.close();
  return sha256(olderPath(fixture));
}

function lastLine(text: string): { error: { code: string; message: string } } {
  return JSON.parse(text.trim().split("\n").at(-1) ?? "") as { error: { code: string; message: string } };
}

test("530 maestro update rebuilds a store the last generation-1 release wrote, and leaves the older file as found", async () => {
  await withFixture(async (fixture) => {
    const before = await seedOlderStore(fixture);

    const updated = await runCli(fixture, ["update"]);

    expect(updated.stderr).toContain(`store rebuilt: ${storePath(fixture)} from ${olderPath(fixture)}`);
    expect(lastLine(updated.stderr).error.code).toBe("SOURCE_RECORD_MISSING");
    expect(storeFiles(fixture)).toEqual([storeFile]);
    expect(sha256(olderPath(fixture))).toBe(before);

    const listed = await runCli(fixture, ["work", "list", "--all"]);
    expect({ code: listed.exitCode, stderr: listed.stderr }).toEqual({ code: 0, stderr: "" });
    expect(listed.stdout).toContain("w1 [open] Build the exporter");
    expect(listed.stdout).toContain("w2 [done] Write the encoder");
    const shown = await runCli(fixture, ["work", "show", "w1"]);
    expect(shown.stdout).toContain("acceptance: export runs");
    expect(shown.stdout).toContain("the encoder comes first");
    expect((await runCli(fixture, ["decision", "show", "d1"])).stdout).toContain("CSV is the first format");
    expect((await runCli(fixture, ["work", "add", "after the rebuild"])).stdout).toContain("w3");

    const rebuilt = new Database(storePath(fixture), { readonly: true });
    try {
      expect(rebuilt.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(2);
      const record = Object.fromEntries(
        rebuilt
          .query<{ key: string; value: string }, []>("SELECT key, value FROM meta WHERE key LIKE 'migration.%'")
          .all()
          .map((row) => [row.key, row.value]),
      );
      expect(record["migration.archive_path"]).toBe(olderPath(fixture));
      expect(record["migration.archive_sha256"]).toBe(before);
      expect(JSON.parse(record["migration.counts"] ?? "{}")).toMatchObject({ work: 2, work_notes: 1, decisions: 1 });
    } finally {
      rebuilt.close();
    }

    const again = await runCli(fixture, ["update"]);
    expect(again.stderr).not.toContain("store rebuilt");
    expect(sha256(olderPath(fixture))).toBe(before);
  });
}, 60_000);

test("531 a tree that is not the runtime installed for this HOME rebuilds no store", async () => {
  await withFixture(async (fixture) => {
    const before = await seedOlderStore(fixture);
    await mkdir(join(fixture.home, ".maestro", "runtime", "bin"), { recursive: true });

    const refused = await runCli(fixture, ["update"]);

    expect(refused.exitCode).toBe(1);
    expect(lastLine(refused.stderr).error.code).toBe("UPDATE_FOREIGN_RUNTIME");
    expect(refused.stderr).not.toContain("store rebuilt");
    expect(storeFiles(fixture)).toEqual([]);
    expect(sha256(olderPath(fixture))).toBe(before);
  });
}, 60_000);

test("532 the rebuilt store is ignored by git before it exists", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await writeFile(
      join(fixture.repo, ".maestro", ".gitignore"),
      "# maestro-ts:begin\nmaestro.db\nmaestro.db-*\nconfig\n# maestro-ts:end\n",
    );
    await seedOlderStore(fixture);
    const status = async () =>
      (await runTool(["git", "status", "--porcelain", "--untracked-files=all"], fixture.repo)).stdout;
    const before = await status();

    await runCli(fixture, ["update"]);

    expect(existsSync(storePath(fixture))).toBe(true);
    expect(await status()).toBe(before);
  });
}, 60_000);

test("533 a store that is being written is not rebuilt, and update can be run again", async () => {
  await withFixture(async (fixture) => {
    await seedOlderStore(fixture);
    const writer = new Database(olderPath(fixture));
    writer.exec("BEGIN IMMEDIATE");
    let held: CliResult;
    try {
      held = await runCli(fixture, ["update"]);
    } finally {
      writer.exec("ROLLBACK");
      writer.close();
    }
    expect(held.exitCode).toBe(1);
    expect(lastLine(held.stderr).error.code).toBe("STORE_BUSY");
    expect(storeFiles(fixture)).toEqual([]);

    const retried = await runCli(fixture, ["update"]);
    expect(retried.stderr).toContain("store rebuilt: ");
    expect(storeFiles(fixture)).toEqual([storeFile]);
  });
}, 60_000);
