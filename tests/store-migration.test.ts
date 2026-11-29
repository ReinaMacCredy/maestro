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
  readdirSync(join(fixture.repo, ".maestro"))
    .filter((name) => name.startsWith(storeFile) && !name.endsWith("-wal") && !name.endsWith("-shm"))
    .sort();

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


test("534 the rebuild carries work and its notes into the typed record, and names every link it could not carry", async () => {
  await withFixture(async (fixture) => {
    await older(fixture, ["work", "add", "Build the exporter", "--kind", "feature", "--acceptance", "export runs"]);
    await older(fixture, ["work", "add", "Write the encoder", "--parent", "w1"]);
    await older(fixture, ["work", "note", "w1", "the encoder comes first"]);
    await older(fixture, ["work", "note", "w1", "checkpoint:\nstate: encoder half done\nnext: write the header\navoid: the old CSV lib"]);
    await older(fixture, ["work", "add", "Speed it up"]);
    await older(fixture, ["work", "note", "w3", "checkpoint: state: profiled\\nnext: cache rows"]);
    await older(fixture, ["work", "note", "w3", "failed: streaming rows broke the PDF"]);
    await older(fixture, ["work", "note", "w3", "Grant: edit src/export only (owner)"]);
    await older(fixture, ["work", "add", "Dropped idea"]);
    await older(fixture, ["work", "cancel", "w4", "--reason", "not needed"]);
    await older(fixture, ["work", "add", "In progress"]);
    await older(fixture, ["work", "start", "w5"]);
    await older(fixture, ["work", "done", "w2", "--check", "true"]);
    await older(fixture, ["work", "add", "Text close"]);
    await older(fixture, ["work", "done", "w6", "--evidence", "read the diff"]);
    await older(fixture, ["work", "add", "Checked with no evidence"]);
    await older(fixture, ["work", "done", "w7", "--check", "true"]);
    await older(fixture, ["work", "add", "Unlabelled checkpoint"]);
    await older(fixture, ["work", "note", "w8", "checkpoint: just a sentence"]);
    await older(fixture, ["work", "add", "Also in progress"]);
    await older(fixture, ["work", "start", "w9"]);
    const hand = new Database(olderPath(fixture));
    let orphanNote = 0;
    try {
      hand.exec("PRAGMA foreign_keys = OFF");
      hand.exec("UPDATE work SET evidence = '' WHERE id = 'w7'");
      hand.exec(
        "INSERT INTO work (id, title, kind, state, parent_id, created_at, updated_at) VALUES ('w10', 'Orphan child', 'task', 'open', 'w42', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
      );
      orphanNote = Number(
        hand.query("INSERT INTO work_notes (work_id, text, created_at) VALUES ('w77', 'a note with no work', '2026-01-01T00:00:00.000Z')").run().lastInsertRowid,
      );
      hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      hand.close();
    }

    const updated = await runCli(fixture, ["update"]);
    expect(updated.stderr).toContain("store rebuilt: ");

    const rebuilt = new Database(storePath(fixture));
    const before = new Database(olderPath(fixture));
    try {
      const work = Object.fromEntries(
        rebuilt.query<Record<string, string | null>, []>("SELECT * FROM work ORDER BY id").all().map((row) => [row.id, row]),
      );
      const pick = (id: string, keys: string[]) => Object.fromEntries(keys.map((key) => [key, work[id]?.[key] ?? null]));
      const shape = ["state", "parent_id", "proof", "proof_kind", "authority", "checkpoint_state", "checkpoint_next", "checkpoint_avoid"];
      expect(pick("w1", shape)).toEqual({
        state: "open", parent_id: null, proof: null, proof_kind: null, authority: null,
        checkpoint_state: "encoder half done", checkpoint_next: "write the header", checkpoint_avoid: "the old CSV lib",
      });
      expect(pick("w2", shape)).toEqual({
        state: "done", parent_id: "w1", proof: "check: true exited 0", proof_kind: "check", authority: null,
        checkpoint_state: null, checkpoint_next: null, checkpoint_avoid: null,
      });
      expect(pick("w3", shape)).toEqual({
        state: "open", parent_id: null, proof: null, proof_kind: null, authority: "edit src/export only (owner)",
        checkpoint_state: "profiled", checkpoint_next: "cache rows", checkpoint_avoid: null,
      });
      expect(pick("w4", ["state", "cancel_reason"])).toEqual({ state: "cancelled", cancel_reason: "not needed" });
      expect(work.w4?.cancelled_at).toBeTruthy();
      expect(pick("w5", ["state"])).toEqual({ state: "open" });
      expect(pick("w9", ["state"])).toEqual({ state: "open" });
      expect(pick("w6", ["state", "proof", "proof_kind"])).toEqual({ state: "done", proof: "read the diff", proof_kind: "text" });
      expect(pick("w7", ["state", "proof_kind"])).toEqual({ state: "done", proof_kind: "check" });
      expect(work.w7?.proof).toMatch(/^check: true \(exit 0, \d+ ms, commit none, no tree\)$/);
      expect(pick("w8", ["checkpoint_state", "checkpoint_next"])).toEqual({ checkpoint_state: "just a sentence", checkpoint_next: null });
      const checkpointAt = before
        .query<{ created_at: string }, []>("SELECT created_at FROM work_notes WHERE work_id = 'w1' AND text LIKE 'checkpoint:%'")
        .get()?.created_at;
      expect(work.w1?.checkpoint_at).toBe(checkpointAt ?? "missing");
      expect(pick("w10", ["parent_id", "title"])).toEqual({ parent_id: null, title: "Orphan child" });

      const notes = rebuilt.query<{ id: number; type: string; text: string }, []>("SELECT id, type, text FROM work_notes ORDER BY id").all();
      expect(notes.map((note) => note.type)).toEqual(["plain", "checkpoint", "checkpoint", "failed", "authority", "checkpoint"]);
      const olderNotes = before
        .query<{ id: number; text: string }, [number]>("SELECT id, text FROM work_notes WHERE id != ? ORDER BY id")
        .all(orphanNote);
      expect(notes.map(({ id, text }) => ({ id, text }))).toEqual(olderNotes);

      const meta = (key: string) => rebuilt.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;
      expect(JSON.parse(meta("migration.skipped") ?? "null")).toEqual([
        { table: "work", id: "w10", reason: "parent_id w42 has no work row; carried as NULL" },
        { table: "work_notes", id: orphanNote, reason: "work_id w77 has no work row; not carried" },
      ]);
      expect(JSON.parse(meta("migration.counts") ?? "{}")).toMatchObject({ work: 10, work_notes: 6 });
    } finally {
      rebuilt.close();
      before.close();
    }

    expect((await runCli(fixture, ["work", "show", "w3"])).stdout).toBe([
      "w3 [open] Speed it up",
      "acceptance: none recorded",
      "authority: edit src/export only (owner)",
      "checkpoint:",
      "  state: profiled",
      "  next: cache rows",
      "  avoid: none recorded",
      "failed checks: 1",
      "  1. failed: streaming rows broke the PDF",
      "close:",
      '  maestro work done w3 --check "<command>"   runs the command and records it; a check that fails leaves the work open',
      '  maestro work done w3 --proof "<text>"   records text when no command can show it',
    ].join("\n") + "\n");
    expect((await runCli(fixture, ["work", "show", "w2"])).stdout).toBe([
      "w2 [done] Write the encoder",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "proof: check: true exited 0",
      "checkpoint: none recorded",
      "parent: w1",
    ].join("\n") + "\n");
    const listed = (await runCli(fixture, ["work", "list"])).stdout;
    expect(listed).toContain("w1 [open] Build the exporter");
    expect(listed).toContain("w5 [open] In progress");
    expect(listed).not.toContain("w4");
    expect(listed).toContain("w9 [open] Also in progress");

    expect((await runCli(fixture, ["work", "done", "w5", "--proof", "finished after the rebuild"])).stdout).toBe("w5 done\n");
    expect((await runCli(fixture, ["work", "cancel", "w9", "--reason", "dropped after the rebuild"])).stdout)
      .toBe("w9 cancelled: dropped after the rebuild\n");
    expect((await runCli(fixture, ["work", "list", "--all"])).stdout).toContain("w5 [done] In progress\n");
    expect((await runCli(fixture, ["work", "show", "w9"])).stdout).toContain("w9 [cancelled] Also in progress\n");
  });
}, 90_000);


test("535 the rebuild carries decisions into the four stored states, drops the retired columns, and names every link it could not carry", async () => {
  await withFixture(async (fixture) => {
    await older(fixture, ["work", "add", "Pick a format"]);
    await older(fixture, ["decision", "add", "CSV is the first format", "--rationale", "the owner asked for it", "--work", "w1"]);
    await older(fixture, ["decision", "add", "JSON is the second format"]);
    await older(fixture, ["decision", "draft", "Parquet replaces JSON", "--supersedes", "d2", "--dissent", "JSON is simpler"]);
    await older(fixture, ["decision", "lock", "d3"]);
    await older(fixture, ["decision", "draft", "Compress the export", "--parent", "d1"]);
    await older(fixture, ["decision", "draft", "Stream large exports"]);
    await older(fixture, ["decision", "withdraw", "d5", "--reason", "a duplicate of d4"]);
    await older(fixture, ["decision", "draft", "Ask about retention", "--needs-owner"]);
    const hand = new Database(olderPath(fixture));
    try {
      hand.exec("PRAGMA foreign_keys = OFF");
      hand.exec("UPDATE decisions SET review_at = '2027-01-01' WHERE id = 'd4'");
      hand.exec(
        `INSERT INTO decisions (id, text, state, parent_id, work_id, created_at, updated_at)
         VALUES ('d7', 'Linked to a lost card', 'draft', 'd1', 'w99', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      );
      hand.exec(
        `INSERT INTO decisions (id, text, state, supersedes_id, superseded_by_id, created_at, updated_at)
         VALUES ('d8', 'Replaces a lost ruling', 'superseded', 'd78', 'd79', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      );
      hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      hand.close();
    }

    const updated = await runCli(fixture, ["update"]);
    expect(updated.stderr).toContain("store rebuilt: ");

    const rebuilt = new Database(storePath(fixture));
    const before = new Database(olderPath(fixture));
    try {
      const columns = rebuilt.query<{ name: string }, []>("PRAGMA table_info(decisions)").all().map((column) => column.name);
      expect(columns).not.toContain("needs_owner");
      expect(columns).not.toContain("review_at");
      expect(
        rebuilt
          .query(
            `SELECT id, state, parent_id, work_id, supersedes_id, superseded_by_id, withdraw_reason, withdrawn_at IS NOT NULL AS withdrawn
             FROM decisions ORDER BY id`,
          )
          .all(),
      ).toEqual([
        { id: "d1", state: "locked", parent_id: null, work_id: "w1", supersedes_id: null, superseded_by_id: null, withdraw_reason: null, withdrawn: 0 },
        { id: "d2", state: "superseded", parent_id: null, work_id: null, supersedes_id: null, superseded_by_id: "d3", withdraw_reason: null, withdrawn: 0 },
        { id: "d3", state: "locked", parent_id: null, work_id: null, supersedes_id: "d2", superseded_by_id: null, withdraw_reason: null, withdrawn: 0 },
        { id: "d4", state: "waiting", parent_id: "d1", work_id: null, supersedes_id: null, superseded_by_id: null, withdraw_reason: null, withdrawn: 0 },
        { id: "d5", state: "withdrawn", parent_id: null, work_id: null, supersedes_id: null, superseded_by_id: null, withdraw_reason: "a duplicate of d4", withdrawn: 1 },
        { id: "d6", state: "waiting", parent_id: null, work_id: null, supersedes_id: null, superseded_by_id: null, withdraw_reason: null, withdrawn: 0 },
        { id: "d7", state: "waiting", parent_id: "d1", work_id: null, supersedes_id: null, superseded_by_id: null, withdraw_reason: null, withdrawn: 0 },
        { id: "d8", state: "superseded", parent_id: null, work_id: null, supersedes_id: null, superseded_by_id: null, withdraw_reason: null, withdrawn: 0 },
      ]);
      const carried = "id, text, rationale, dissent, created_at, updated_at, withdrawn_at";
      expect(rebuilt.query(`SELECT ${carried} FROM decisions ORDER BY id`).all())
        .toEqual(before.query(`SELECT ${carried} FROM decisions ORDER BY id`).all());
      const meta = (key: string) => rebuilt.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;
      expect(JSON.parse(meta("migration.skipped") ?? "null")).toEqual([
        { table: "decisions", id: "d7", reason: "work_id w99 has no work row; carried as NULL" },
        { table: "decisions", id: "d8", reason: "supersedes_id d78 has no decision row; carried as NULL" },
        { table: "decisions", id: "d8", reason: "superseded_by_id d79 has no decision row; carried as NULL" },
      ]);
      expect(JSON.parse(meta("migration.counts") ?? "{}")).toMatchObject({ decisions: 8 });
    } finally {
      rebuilt.close();
      before.close();
    }

    expect((await runCli(fixture, ["decision", "show", "d6"])).stdout).toBe("d6 [waiting] Ask about retention\n");
    expect((await runCli(fixture, ["decision", "show", "d4"])).stdout).toBe("d4 [waiting] Compress the export\nparent: d1\n");
    expect((await runCli(fixture, ["decision", "list", "--state", "waiting"])).stdout).toBe(
      "d4 [waiting] Compress the export\nd6 [waiting] Ask about retention\nd7 [waiting] Linked to a lost card\n",
    );
    expect((await runCli(fixture, ["decision", "lock", "d6"])).stdout).toBe("d6 [locked] Ask about retention\n");
    expect((await runCli(fixture, ["decision", "add", "After the rebuild"])).stdout).toBe("d9 [locked] After the rebuild\n");
  });
}, 90_000);
