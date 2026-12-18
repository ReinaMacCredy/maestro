import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { olderStoreFile, storeFile } from "../src/kernel/store.ts";
import { assertTablesCarried } from "../src/plugins/migrate.ts";
import {
  checksBaseTree,
  closeFactsBaseTree,
  initializeGitRepository,
  runCli,
  runCliAt,
  runOlderCli,
  runOlderCliAt,
  runTool,
  runTreeCliAt,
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
    expect(listed.stdout).toContain("w2 [done, text] Write the encoder");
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
    await older(fixture, ["bundle", "open", "plan"]);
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
      "w2 [done, check] Write the encoder",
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
    expect((await runCli(fixture, ["work", "list", "--all"])).stdout).toContain("w5 [done, text] In progress\n");
    expect((await runCli(fixture, ["work", "show", "w9"])).stdout).toContain("w9 [cancelled] Also in progress\n");
  });
}, 90_000);


test("d931 maestro update carries the close facts of a check close, so a red check the older release closed reads as failed", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const head = (await runTool(["git", "rev-parse", "HEAD"], fixture.repo)).stdout.trim();
    await older(fixture, ["work", "add", "Closed red"]);
    await older(fixture, ["work", "add", "Closed green"]);
    await older(fixture, ["work", "add", "Closed by text"]);
    await older(fixture, ["work", "done", "w1", "--check", "exit 2"]);
    await older(fixture, ["work", "done", "w2", "--check", "true"]);
    await older(fixture, ["work", "done", "w3", "--evidence", "read the diff"]);
    const hand = new Database(olderPath(fixture));
    const ran = { command: "true", exitCode: 0, durationMs: 3, commit: head, clean: true };
    hand.query("INSERT INTO event_log (type, entity_type, entity_id, payload, created_at) VALUES ('work.done', 'work', 'w2', ?, ?)")
      .run(JSON.stringify({ proof: { kind: "check", ...ran }, proofKind: "check", text: "check: true", checks: [ran, { ...ran, command: ":" }], statement: "said by hand" }), new Date().toISOString());
    hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    hand.close();

    expect((await runCli(fixture, ["update"])).stderr).toContain("store rebuilt: ");
    expect((await runCli(fixture, ["work", "show", "w2"])).stdout).toContain(
      `\nchecks (run by maestro):\n  true (exit 0, 3 ms, commit ${head}, clean tree)\n  : (exit 0, 3 ms, commit ${head}, clean tree)\nstatement (the closer's own words): said by hand\n`,
    );
    expect((await runCli(fixture, ["work", "show", "w1"])).stdout).toContain("\nproof: ");

    expect((await runCli(fixture, ["work", "list", "--all"])).stdout).toBe(
      "w1 [done, check failed: exit 2] Closed red\nw2 [done, check] Closed green\nw3 [done, text] Closed by text\n",
    );
    expect((await runCli(fixture, ["work", "list"])).stdout)
      .toBe("3 done (1 by check, 1 with a failed check, 1 by text) not shown; maestro work list --all\n");
    const rebuilt = new Database(storePath(fixture), { readonly: true });
    try {
      expect(rebuilt.query("SELECT id, check_command, check_exit, done_commit FROM work ORDER BY id").all()).toEqual([
        { id: "w1", check_command: "exit 2", check_exit: 2, done_commit: head },
        { id: "w2", check_command: "true", check_exit: 0, done_commit: head },
        { id: "w3", check_command: null, check_exit: null, done_commit: null },
      ]);
    } finally {
      rebuilt.close();
    }
  });
}, 90_000);

test("d931 a generation-2 store the base release wrote gains the close facts once, backfilled from the newest close in its event log", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const head = (await runTool(["git", "rev-parse", "HEAD"], fixture.repo)).stdout.trim();
    const tree = await closeFactsBaseTree();
    for (const args of [
      ["work", "add", "Checked green"],
      ["work", "add", "Closed red before a red check blocked"],
      ["work", "done", "w1", "--check", "true"],
      ["work", "done", "w2", "--proof", "read it"],
    ]) {
      const result = await runTreeCliAt(fixture, tree, fixture.repo, args);
      expect({ args, code: result.exitCode }).toEqual({ args, code: 0 });
    }
    const columns = () => {
      const database = new Database(storePath(fixture), { readonly: true });
      try {
        return {
          names: database.query<{ name: string }, []>("PRAGMA table_info(work)").all().map((column) => column.name),
          sql: database.query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE name = 'work'").get()?.sql,
        };
      } finally {
        database.close();
      }
    };
    const hand = new Database(storePath(fixture));
    try {
      const proof = { kind: "check", command: "exit 2", exitCode: 2, durationMs: 4, commit: head, clean: true };
      hand.query("INSERT INTO event_log (type, entity_type, entity_id, payload, created_at) VALUES ('work.done', 'work', 'w2', ?, ?)")
        .run(JSON.stringify({ proof, proofKind: "check", text: "check: exit 2" }), new Date().toISOString());
      hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      hand.close();
    }
    expect(columns().names).not.toContain("verdict_at");

    const listed = await runCli(fixture, ["work", "list", "--all"]);
    expect({ code: listed.exitCode, stderr: listed.stderr }).toEqual({ code: 0, stderr: "" });
    expect(listed.stdout).toBe("w1 [done, check] Checked green\nw2 [done, check failed: exit 2] Closed red before a red check blocked\n");
    const migrated = columns();
    expect(migrated.names.slice(-10)).toEqual([
      "stated_check", "stated_exit", "check_command", "check_exit", "done_commit", "verdict", "verdict_text", "verdict_at", "checks", "statement",
    ]);
    expect((await runCli(fixture, ["work", "list", "--all"])).stdout).toBe(listed.stdout);
    expect(columns()).toEqual(migrated);
    const database = new Database(storePath(fixture), { readonly: true });
    try {
      expect(database.query("SELECT id, check_command, check_exit, done_commit FROM work ORDER BY id").all()).toEqual([
        { id: "w1", check_command: "true", check_exit: 0, done_commit: head },
        { id: "w2", check_command: "exit 2", check_exit: 2, done_commit: head },
      ]);
    } finally {
      database.close();
    }
  });
}, 90_000);


test("d934 a store the release before R3 wrote gains the checks and statement columns once, reads its closes as before, and closes with several checks", async () => {
  await withFixture(async (fixture) => {
    const tree = await checksBaseTree();
    const base = (args: string[]) => runTreeCliAt(fixture, tree, fixture.repo, args);
    for (const args of [
      ["work", "add", "Checked"],
      ["work", "add", "Texted"],
      ["work", "add", "Open"],
      ["work", "done", "w1", "--check", "true"],
      ["work", "done", "w2", "--proof", "read it"],
    ]) {
      const result = await base(args);
      expect({ args, code: result.exitCode }).toEqual({ args, code: 0 });
    }
    const reads = [["work", "list", "--all"], ["work", "show", "w1"], ["work", "show", "w2"]];
    const before = await Promise.all(reads.map(async (args) => (await base(args)).stdout));
    const names = () => {
      const database = new Database(storePath(fixture), { readonly: true });
      try {
        return database.query<{ name: string }, []>("PRAGMA table_info(work)").all().map((column) => column.name);
      } finally {
        database.close();
      }
    };
    expect(names()).not.toContain("checks");

    expect(await Promise.all(reads.map(async (args) => (await runCli(fixture, args)).stdout))).toEqual(before);
    const migrated = names();
    expect(migrated.slice(-2)).toEqual(["checks", "statement"]);
    const closed = await runCli(fixture, ["work", "done", "w3", "--check", "true", "--check", ":", "--proof", "said"]);
    expect({ code: closed.exitCode, stderr: closed.stderr }).toEqual({ code: 0, stderr: "" });
    expect((await runCli(fixture, ["work", "show", "w3"])).stdout).toMatch(
      /\nchecks \(run by maestro\):\n  true \(exit 0, \d+ ms, commit none, no tree\)\n  : \(exit 0, \d+ ms, commit none, no tree\)\nstatement \(the closer's own words\): said\n/,
    );
    expect(names()).toEqual(migrated);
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


function tree(root: string): Record<string, string> {
  if (!existsSync(root)) return {};
  const found: Record<string, string> = {};
  const walk = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`);
      else found[`${prefix}${entry.name}`] = sha256(path);
    }
  };
  walk(root, "");
  return found;
}

test("536 the rebuild carries bundles into topics, copies their folders beside any topic file, and names what it could not carry", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await writeFile(
      join(fixture.repo, ".maestro", ".gitignore"),
      "# maestro-ts:begin\nmaestro.db\nmaestro.db-*\nconfig\n# maestro-ts:end\n",
    );
    const maestro = join(realpathSync(fixture.repo), ".maestro");
    const bundles = join(maestro, "bundle");
    const topics = join(maestro, "topic");
    await older(fixture, ["work", "add", "Build the importer"]);
    await older(fixture, ["bundle", "open", "importer", "--work", "w1"]);
    await writeFile(join(bundles, "importer", "demo.html"), "<html></html>");
    await mkdir(join(bundles, "importer", "captures"));
    await writeFile(join(bundles, "importer", "captures", "a.txt"), "capture\n");
    await older(fixture, ["bundle", "open", "exporter"]);
    await writeFile(join(bundles, "exporter", "SPEC.md"), "# SPEC exporter\n");
    await older(fixture, ["bundle", "close", "exporter"]);
    await rm(join(bundles, "exporter"), { recursive: true });
    await older(fixture, ["bundle", "open", "clash"]);
    await writeFile(join(bundles, "clash", "NOTES.md"), "bundle notes\n");
    await older(fixture, ["bundle", "open", "ghost", "--work", "w1"]);
    await rm(join(bundles, "ghost"), { recursive: true });
    await mkdir(join(topics, "clash"), { recursive: true });
    await writeFile(join(topics, ".gitignore"), "*\n");
    await writeFile(join(topics, "clash", "NOTES.md"), "topic notes\n");
    await writeFile(join(topics, "clash", "SPEC.md"), "topic spec\n");
    await writeFile(join(topics, "clash", "bundle.SPEC.md"), "an older copy\n");
    const hand = new Database(olderPath(fixture));
    let closedAt = "";
    try {
      hand.exec("UPDATE bundles SET directory = '/nowhere/' || id");
      hand.exec("INSERT INTO bundle_work (bundle_id, work_id) VALUES ('importer', 'w77')");
      closedAt = hand
        .query<{ created_at: string }, []>("SELECT created_at FROM event_log WHERE type = 'bundle.close' AND entity_id = 'exporter'")
        .get()?.created_at ?? "missing";
      hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      hand.close();
    }
    const bundleTree = tree(bundles);
    const status = async () => (await runTool(["git", "status", "--porcelain", "--untracked-files=all"], fixture.repo)).stdout;
    const statusBefore = await status();

    const updated = await runCli(fixture, ["update"]);
    expect(updated.stderr).toContain("store rebuilt: ");
    expect(updated.stderr).toContain("\nskipped: 4 rows named in meta migration.skipped\n");

    const expectedSkipped = [
      { table: "bundles", id: "clash", reason: "SPEC.md: topic/clash/SPEC.md and topic/clash/bundle.SPEC.md both differ from it; not copied" },
      { table: "bundles", id: "ghost", reason: "no folder at .maestro/bundle/ghost and no snapshot; not carried" },
      { table: "bundle_work", id: "ghost", reason: "bundle ghost was not carried; link to w1 not carried" },
      { table: "bundle_work", id: "importer", reason: "work_id w77 has no work row; not carried" },
    ];
    const rebuilt = new Database(storePath(fixture), { readonly: true });
    const before = new Database(olderPath(fixture), { readonly: true });
    try {
      expect(rebuilt.query("SELECT slug, closed_at, created_at, updated_at FROM topics ORDER BY slug").all()).toEqual(
        before
          .query("SELECT id AS slug, CASE WHEN state = 'archived' THEN ? END AS closed_at, created_at, updated_at FROM bundles WHERE id != 'ghost' ORDER BY id")
          .all(closedAt),
      );
      expect(rebuilt.query("SELECT spec_snapshot, notes_snapshot, verify_snapshot, decisions_snapshot FROM topics WHERE slug = 'exporter'").get()).toEqual(
        before.query("SELECT spec AS spec_snapshot, notes AS notes_snapshot, verify AS verify_snapshot, NULL AS decisions_snapshot FROM bundles WHERE id = 'exporter'").get(),
      );
      expect(rebuilt.query("SELECT spec_snapshot FROM topics WHERE slug = 'exporter'").get()).toEqual({ spec_snapshot: "# SPEC exporter\n" });
      expect(rebuilt.query("SELECT slug, work_id FROM topic_work").all()).toEqual([{ slug: "importer", work_id: "w1" }]);
      const meta = (key: string) => rebuilt.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;
      expect(JSON.parse(meta("migration.skipped") ?? "null")).toEqual(expectedSkipped);
      expect(JSON.parse(meta("migration.counts") ?? "{}")).toMatchObject({ topics: 3, topic_work: 1 });
    } finally {
      rebuilt.close();
      before.close();
    }

    const importer = tree(join(bundles, "importer"));
    expect(Object.keys(importer).sort()).toEqual(["NOTES.md", "SPEC.md", "VERIFY.md", "captures/a.txt", "demo.html"]);
    expect(tree(join(topics, "importer"))).toEqual(importer);
    expect(existsSync(join(topics, "exporter"))).toBe(false);
    expect(readFileSync(join(topics, "clash", "NOTES.md"), "utf8")).toBe("topic notes\n");
    expect(readFileSync(join(topics, "clash", "bundle.NOTES.md"), "utf8")).toBe("bundle notes\n");
    expect(readFileSync(join(topics, "clash", "SPEC.md"), "utf8")).toBe("topic spec\n");
    expect(readFileSync(join(topics, "clash", "bundle.SPEC.md"), "utf8")).toBe("an older copy\n");
    expect(tree(bundles)).toEqual(bundleTree);
    expect(await status()).toBe(statusBefore);
    const topicTree = tree(topics);

    expect((await runCli(fixture, ["work", "show", "w1"])).stdout).toContain(
      "checkpoint: none recorded\ntopic: importer\n  SPEC.md\n  VERIFY.md\ntopic check: 0 of 1 VERIFY rows have a result\n",
    );
    expect((await runCli(fixture, ["topic", "show", "exporter"])).stdout).toStartWith(
      `exporter [closed] ${join(topics, "exporter")}\n--- SPEC.md\n# SPEC exporter\n--- NOTES.md\n# NOTES — exporter`,
    );
    expect((await runCli(fixture, ["topic", "list"])).stdout).toBe(
      "clash  5 files [open]\nexporter  no folder [closed]\nimporter  5 files [open] work: w1\n",
    );

    const again = await runCli(fixture, ["update"]);
    expect(again.stderr).not.toContain("store rebuilt");
    expect(tree(topics)).toEqual(topicTree);

    for (const suffix of ["", "-wal", "-shm"]) await rm(`${storePath(fixture)}${suffix}`, { force: true });
    const rerun = await runCli(fixture, ["update"]);
    expect(rerun.stderr).toContain("store rebuilt: ");
    expect(tree(topics)).toEqual(topicTree);
    expect(tree(bundles)).toEqual(bundleTree);
    const second = new Database(storePath(fixture), { readonly: true });
    try {
      expect(JSON.parse(second.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'migration.skipped'").get()?.value ?? "null"))
        .toEqual(expectedSkipped);
    } finally {
      second.close();
    }
  });
}, 90_000);

async function writeBufferFact(directory: string, name: string, fields: string[], body: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${name}.md`), ["---", `name: ${name}`, ...fields, "---", "", body, ""].join("\n"));
}

test("537 the rebuild carries memory facts into the three states and keys a Claude project buffer of a checkout to its repository", async () => {
  await withFixture(async (fixture) => {
    const room = join(fixture.home, "maestro");
    await mkdir(room, { recursive: true });
    const checkout = join(fixture.root, "app-repo");
    await initializeGitRepository(checkout);
    const projects = join(fixture.home, ".claude", "projects");
    const own = join(projects, realpathSync(checkout).replace(/[^A-Za-z0-9]/g, "-"), "memory");
    const global = join(projects, "-Users-x", "memory");
    const fact = (description: string, type: string, modified: string, extra: string[] = []) =>
      [`description: ${description}`, ...extra, "metadata:", `  type: ${type}`, `  modified: ${modified}`];
    await writeBufferFact(global, "first-take", fact("Ask forks in prose", "feedback", "2026-06-01T00:00:00.000Z"), "Body one.");
    await writeBufferFact(global, "ask-early", fact("Ask before a destructive step", "feedback", "2026-06-02T00:00:00.000Z"), "Body two.");
    await writeBufferFact(global, "old-rule", fact("Squash every zebra commit", "feedback", "2026-06-03T00:00:00.000Z"), "Body three.");
    await writeBufferFact(own, "app-ships-weekly", fact("The app ships weekly", "project", "2026-06-04T00:00:00.000Z"), "Body four.");
    await writeBufferFact(
      global,
      "second-take",
      fact("Ask forks with cards", "feedback", "2026-06-05T00:00:00.000Z", ["supersedes: first-take"]),
      "Body five.",
    );
    const from = ["--from", global, "--from", own];
    for (const args of [["memory", "ingest", ...from], ["memory", "retract", "old-rule", "--reason", "no longer true"]]) {
      const result = await runOlderCliAt(fixture, room, args);
      expect({ args, code: result.exitCode }).toEqual({ args, code: 0 });
    }
    expect((await runOlderCliAt(fixture, room, ["room", "mark"], { MAESTRO_ROOM_SCAFFOLD: "1" })).exitCode).toBe(0);
    const hubOlder = join(room, ".maestro", olderStoreFile);
    const hubStore = join(room, ".maestro", storeFile);
    const hand = new Database(hubOlder);
    hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    hand.close();

    const updated = await runCli(fixture, ["update"]);
    expect(updated.stderr).toContain(`store rebuilt: ${hubStore} from ${hubOlder}`);

    const carried = "id, slug, kind, description, body, source, source_path, content_hash, recorded_at, supersedes_id, superseded_by_id, retired_reason, created_at, updated_at";
    const rebuilt = new Database(hubStore);
    const before = new Database(hubOlder, { readonly: true });
    try {
      expect(rebuilt.query(`SELECT ${carried} FROM memory ORDER BY id`).all()).toEqual(before.query(`SELECT ${carried} FROM memory_facts ORDER BY id`).all());
      expect(rebuilt.query("SELECT id, slug, state, project, superseded_by_id, retired_reason FROM memory ORDER BY id").all()).toEqual([
        { id: "m1", slug: "first-take", state: "superseded", project: null, superseded_by_id: "m5", retired_reason: null },
        { id: "m2", slug: "ask-early", state: "active", project: null, superseded_by_id: null, retired_reason: null },
        { id: "m3", slug: "old-rule", state: "retracted", project: null, superseded_by_id: null, retired_reason: "no longer true" },
        { id: "m4", slug: "app-ships-weekly", state: "active", project: realpathSync(checkout), superseded_by_id: null, retired_reason: null },
        { id: "m5", slug: "second-take", state: "active", project: null, superseded_by_id: null, retired_reason: null },
      ]);
      const counts = rebuilt.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'migration.counts'").get()?.value;
      expect(JSON.parse(counts ?? "{}")).toMatchObject({ memory: 5 });
      expect(before.query("SELECT value FROM meta WHERE key = 'kind'").get()).toEqual({ value: "room" });
      expect(rebuilt.query("SELECT value FROM meta WHERE key = 'kind'").get()).toEqual({ value: "hub" });
    } finally {
      rebuilt.close();
      before.close();
    }

    expect((await runCli(fixture, ["memory", "list", "--all"])).stdout).toBe([
      "m4 [active] app-ships-weekly (project): The app ships weekly",
      "m2 [active] ask-early (feedback): Ask before a destructive step",
      "m1 [superseded] first-take (feedback): Ask forks in prose",
      "m3 [retracted] old-rule (feedback): Squash every zebra commit",
      "m5 [active] second-take (feedback): Ask forks with cards",
    ].join("\n") + "\n");
    expect((await runCli(fixture, ["memory", "show", "app-ships-weekly"])).stdout).toContain(`\nproject: ${realpathSync(checkout)}\n`);
    expect((await runCliAt(fixture, checkout, ["brief", "--session"])).stdout.split("\n"))
      .toContain("project memory (1): app-ships-weekly; maestro memory show <slug>");
    expect((await runCliAt(fixture, room, ["brief", "--session"])).stdout).toContain("\nHub: this store is the Hub's. ");
    expect(JSON.parse((await runCli(fixture, ["search", "zebra", "--json"])).stdout).data.matches).toEqual([]);
    expect(JSON.parse((await runCli(fixture, ["search", "destructive", "--json"])).stdout).data.matches)
      .toContainEqual(expect.objectContaining({ id: "m2", kind: "memory", store: "hub" }));

    const again = await runCliAt(fixture, room, ["memory", "ingest", ...from, "--json"]);
    const refused = Object.fromEntries(
      (JSON.parse(again.stdout).data.actions as Array<{ action: string; reason: string; slug: string }>)
        .filter((action) => action.action === "refused")
        .map((action) => [action.slug, action.reason]),
    );
    expect(refused).toEqual({ "first-take": "superseded: m1 was superseded by m5", "old-rule": "retracted: m3 (no longer true)" });
    expect((await runCli(fixture, ["update"])).stderr).not.toContain("store rebuilt");
  });
}, 90_000);

function searchRows(path: string): Array<{ surface: string; entity_id: string; text: string }> {
  const database = new Database(path);
  try {
    return database
      .query<{ surface: string; entity_id: string; text: string }, []>(
        "SELECT surface, entity_id, text FROM search_index ORDER BY surface, entity_id, text",
      )
      .all();
  } finally {
    database.close();
  }
}

test("538 the rebuilt search index equals the index the new verbs build for the same records, with no event-log rows (d925 R1)", async () => {
  const records = async (fixture: Fixture, run: (cwd: string, args: string[]) => Promise<CliResult>, closeWith: string[]) => {
    const room = join(fixture.home, "maestro");
    await mkdir(room, { recursive: true });
    const buffer = join(fixture.home, ".claude", "projects", "-Users-x", "memory");
    await writeBufferFact(buffer, "kept-rule", ["description: Keep the archive", "metadata:", "  type: feedback", "  modified: 2026-06-01T00:00:00.000Z"], "Body kept.");
    await writeBufferFact(buffer, "dropped-rule", ["description: Drop the zebra", "metadata:", "  type: feedback", "  modified: 2026-06-02T00:00:00.000Z"], "Body dropped.");
    for (const [cwd, args] of [
      [fixture.repo, ["work", "add", "Build the exporter", "--acceptance", "export runs"]],
      [fixture.repo, ["work", "add", "Write the encoder", "--parent", "w1"]],
      [fixture.repo, ["work", "note", "w1", "the encoder comes first"]],
      [fixture.repo, ["decision", "add", "CSV is the first format", "--rationale", "the owner asked for it"]],
      [fixture.repo, ["work", "done", "w2", ...closeWith]],
      [room, ["memory", "ingest", "--from", buffer]],
      [room, ["memory", "retract", "dropped-rule", "--reason", "no longer true"]],
    ] as const) {
      const result = await run(cwd, [...args]);
      expect({ args, code: result.exitCode }).toEqual({ args, code: 0 });
    }
    return [join(realpathSync(fixture.repo), ".maestro", storeFile), join(realpathSync(room), ".maestro", storeFile)];
  };

  const rebuilt = await withFixture(async (fixture) => {
    await records(fixture, (cwd, args) => runOlderCliAt(fixture, cwd, args), ["--evidence", "bun test encoder: 9 pass"]);
    for (const older of [olderPath(fixture), join(fixture.home, "maestro", ".maestro", olderStoreFile)]) {
      const hand = new Database(older);
      hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      expect(hand.query("SELECT count(*) AS count FROM search_index WHERE surface = 'log'").get()).not.toEqual({ count: 0 });
      hand.close();
    }
    expect((await runCli(fixture, ["update"])).stderr.match(/store rebuilt: /g)).toHaveLength(2);
    return [searchRows(storePath(fixture)), searchRows(join(fixture.home, "maestro", ".maestro", storeFile))];
  });
  const written = await withFixture(async (fixture) => {
    const paths = await records(fixture, (cwd, args) => runCliAt(fixture, cwd, args), ["--proof", "bun test encoder: 9 pass"]);
    return paths.map(searchRows);
  });

  expect(rebuilt).toEqual(written);
  expect(rebuilt[1]).toEqual([{ surface: "memory", entity_id: "m1", text: "kept-rule Keep the archive Body kept." }]);
  expect(rebuilt[0]?.map((row) => row.surface)).toEqual(["decision", "note", "work", "work"]);
}, 90_000);


const carriedTypes = [
  "work.add", "work.start", "work.note", "work.done", "work.cancel",
  "decision.draft", "decision.lock", "decision.supersede", "decision.withdraw",
  "bundle.open", "bundle.close", "bundle.handoff", "bundle.save",
  "memory.ingest", "memory.kind", "memory.render", "memory.retract",
];

test("539 the rebuild carries the event log by type, seeds every id counter above the older store's ids, carries the identity and meta, and keeps the older file's mode", async () => {
  await withFixture(async (fixture) => {
    const room = join(fixture.home, "maestro");
    await mkdir(room, { recursive: true });
    const buffer = join(fixture.home, ".claude", "projects", "-Users-x", "memory");
    await writeBufferFact(buffer, "kept-rule", ["description: Keep the archive", "metadata:", "  type: feedback", "  modified: 2026-06-01T00:00:00.000Z"], "Body kept.");
    await writeBufferFact(buffer, "dropped-rule", ["description: Drop the zebra", "metadata:", "  type: feedback", "  modified: 2026-06-02T00:00:00.000Z"], "Body dropped.");
    for (const [args, env] of [
      [["room", "mark"], { MAESTRO_ROOM_SCAFFOLD: "1" }],
      [["work", "add", "Build the exporter"]],
      [["work", "add", "Write the encoder", "--parent", "w1"]],
      [["work", "start", "w2"]],
      [["work", "note", "w1", "the encoder comes first"]],
      [["work", "done", "w2", "--evidence", "bun test encoder: 9 pass"]],
      [["work", "add", "Dropped idea"]],
      [["work", "cancel", "w3", "--reason", "not needed"]],
      [["work", "add", "Waits on the exporter"]],
      [["work", "block", "w4", "--by", "w1"]],
      [["work", "unblock", "w4", "--by", "w1"]],
      [["decision", "add", "CSV is the first format"]],
      [["decision", "draft", "Parquet replaces CSV", "--supersedes", "d1"]],
      [["decision", "lock", "d2"]],
      [["decision", "draft", "Stream large exports"]],
      [["decision", "withdraw", "d3", "--reason", "not needed"]],
      [["bundle", "open", "exporter", "--work", "w1"]],
      [["memory", "ingest", "--from", buffer]],
      [["memory", "retract", "dropped-rule", "--reason", "no longer true"]],
      [["hook", "record", "--event", "SessionStart"]],
      [["lesson", "file", "the export broke", "--target", "WORKFLOW.md", "--expected", "a passing export", "--why", "no check", "--evidence", "w1"]],
      [["plugin", "disable", "policy-proof"]],
      [["plugin", "enable", "policy-proof"]],
    ] as Array<[string[], Record<string, string>?]>) {
      const result = await runOlderCliAt(fixture, room, args, env);
      expect({ args, code: result.exitCode, stderr: result.stderr }).toEqual({ args, code: 0, stderr: "" });
    }
    const hubOlder = join(room, ".maestro", olderStoreFile);
    const hubStore = join(room, ".maestro", storeFile);
    const identity = { singleton: 1, identity: "room-4f2a", root: room, store_path: hubOlder, created_at: "2026-08-30T00:00:00.000Z" };
    const hand = new Database(hubOlder);
    try {
      hand.exec("INSERT INTO event_log (type, entity_type, entity_id, payload, created_at) VALUES ('slp.dispatch', 'work', 'w1', '{}', '2026-08-30T00:00:00.000Z')");
      hand.exec("INSERT INTO event_log (type, entity_type, entity_id, payload, created_at) VALUES ('bundle.save', 'bundle', 'export', '{}', '2026-08-30T00:00:01.000Z')");
      hand.exec("CREATE TABLE slp_decisions (id TEXT PRIMARY KEY, text TEXT NOT NULL)");
      hand.exec("INSERT INTO slp_decisions VALUES ('d108', 'an early ruling'), ('d165', 'the last ruling')");
      hand.exec("CREATE TABLE slp_links (id INTEGER PRIMARY KEY, work_id TEXT NOT NULL)");
      hand.exec("INSERT INTO slp_links (work_id) VALUES ('w744')");
      hand.exec("CREATE TABLE slp_facts (id TEXT PRIMARY KEY)");
      hand.exec("INSERT INTO slp_facts VALUES ('m40'), ('m7x')");
      hand.exec("INSERT OR REPLACE INTO id_counters (prefix, value) VALUES ('w', 30)");
      hand.exec("CREATE TABLE team_store_identity (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), identity TEXT NOT NULL, root TEXT NOT NULL, store_path TEXT NOT NULL, created_at TEXT NOT NULL)");
      hand.query("INSERT INTO team_store_identity VALUES (?, ?, ?, ?, ?)").run(identity.singleton, identity.identity, identity.root, identity.store_path, identity.created_at);
      hand.exec("INSERT INTO meta (key, value) VALUES ('owner.timezone', 'UTC'), ('migration.at', '2020-01-01T00:00:00.000Z')");
      hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      hand.close();
    }
    chmodSync(hubOlder, 0o600);
    const before = sha256(hubOlder);

    const updated = await runCli(fixture, ["update"]);
    expect(updated.stderr).toContain(`store rebuilt: ${hubStore} from ${hubOlder}`);
    expect(sha256(hubOlder)).toBe(before);
    expect(statSync(hubStore).mode & 0o777).toBe(0o600);

    const columns = "id, type, entity_type, entity_id, session_id, payload, created_at";
    const rebuilt = new Database(hubStore);
    const older = new Database(hubOlder, { readonly: true });
    let highestCarried = 0;
    try {
      const types = older.query<{ type: string }, []>("SELECT DISTINCT type FROM event_log ORDER BY type").all().map((row) => row.type);
      expect(types.filter((type) => !carriedTypes.includes(type))).toEqual(expect.arrayContaining([
        "hook.record", "lesson.file", "plugin.disable", "plugin.enable", "slp.dispatch", "work.block", "work.unblock",
      ]));
      const carried = older
        .query(`SELECT ${columns} FROM event_log WHERE type IN (${carriedTypes.map(() => "?").join(", ")}) ORDER BY id`)
        .all(...carriedTypes) as Array<{ id: number }>;
      expect(carried.length).toBeGreaterThan(10);
      expect(rebuilt.query(`SELECT ${columns} FROM event_log ORDER BY id`).all()).toEqual(carried);
      highestCarried = carried.at(-1)?.id ?? 0;
      expect(() => rebuilt.run("UPDATE event_log SET type = 'changed'")).toThrow("event log is append-only");
      expect(() => rebuilt.run("DELETE FROM event_log")).toThrow("event log is append-only");
      expect(() => rebuilt.query("INSERT OR REPLACE INTO event_log (id, type, payload, created_at) VALUES (?, 'changed', '{}', 'now')").run(highestCarried))
        .toThrow("event log is append-only");

      const meta = Object.fromEntries(
        rebuilt.query<{ key: string; value: string }, []>("SELECT key, value FROM meta").all().map((row) => [row.key, row.value]),
      );
      expect(JSON.parse(meta["store.identity"] ?? "null")).toEqual(identity);
      expect(meta["owner.timezone"]).toBe("UTC");
      expect(meta.kind).toBe("hub");
      expect(meta["migration.at"]).not.toBe("2020-01-01T00:00:00.000Z");
      expect(JSON.parse(meta["migration.counts"] ?? "{}")).toEqual({
        work: 4,
        work_notes: 1,
        decisions: 3,
        topics: 1,
        topic_work: 1,
        memory: 2,
        event_log: carried.length,
        id_counters: 3,
        meta: 3,
        search_index: 9,
        search_index_state: 1,
      });
      expect(rebuilt.query("SELECT prefix, value FROM id_counters ORDER BY prefix").all()).toEqual([
        { prefix: "d", value: 165 },
        { prefix: "m", value: 40 },
        { prefix: "w", value: 30 },
      ]);
    } finally {
      rebuilt.close();
      older.close();
    }

    const created = async (args: string[]) => {
      const result = await runCliAt(fixture, room, [...args, "--json"]);
      expect({ code: result.exitCode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
      return JSON.parse(result.stdout).data;
    };
    expect((await created(["work", "add", "after the rebuild"])).work.id).toBe("w31");
    expect((await created(["decision", "draft", "after the rebuild"])).decision.id).toBe("d166");
    await writeBufferFact(buffer, "new-rule", ["description: A new rule", "metadata:", "  type: feedback", "  modified: 2026-06-03T00:00:00.000Z"], "Body new.");
    expect((await created(["memory", "ingest", "--from", buffer])).actions)
      .toContainEqual(expect.objectContaining({ action: "promoted", id: "m41", slug: "new-rule" }));
    const after = new Database(hubStore, { readonly: true });
    try {
      const next = after.query<{ id: number; type: string }, [string]>("SELECT id, type FROM event_log WHERE entity_id = ? ORDER BY id").get("w31");
      expect(next?.type).toBe("work.add");
      expect(next?.id ?? 0).toBeGreaterThan(highestCarried);
    } finally {
      after.close();
    }
    expect(sha256(hubOlder)).toBe(before);
  });
}, 120_000);

test("540 a fresh store holds the four records, the event log, the counters, meta and the search index, and every table it holds has a rebuild rule", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["work", "list"])).exitCode).toBe(0);
    const fresh = new Database(storePath(fixture), { readonly: true });
    try {
      const objects = fresh
        .query<{ name: string; sql: string | null; type: string }, []>("SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'trigger') ORDER BY type, name")
        .all()
        .filter((row) => !row.name.startsWith("sqlite_") && !/^search_index_(config|content|data|docsize|idx)$/.test(row.name))
        .map((row) => `${/^create virtual table/i.test(row.sql ?? "") ? "virtual table" : row.type} ${row.name}`);
      expect(objects).toEqual([
        "table decisions",
        "table event_log",
        "table id_counters",
        "table memory",
        "table meta",
        "virtual table search_index",
        "table search_index_state",
        "table topic_work",
        "table topics",
        "table work",
        "table work_notes",
        "trigger event_log_no_delete",
        "trigger event_log_no_replace",
        "trigger event_log_no_update",
        "trigger search_decision_insert",
        "trigger search_decision_update",
        "trigger search_note_insert",
        "trigger search_work_insert",
        "trigger search_work_update",
      ]);
      expect(() => assertTablesCarried(fresh)).not.toThrow();
    } finally {
      fresh.close();
    }
  });
});

test("541 a table a plugin declares that no rule carries and no list names fails the rebuild", () => {
  const database = new Database(":memory:");
  try {
    for (const table of ["work", "work_notes", "decisions", "topics", "topic_work", "memory", "event_log", "id_counters", "meta", "search_index_state"]) {
      database.exec(`CREATE TABLE ${table} (id TEXT)`);
    }
    database.exec("CREATE VIRTUAL TABLE search_index USING fts5(text)");
    expect(() => assertTablesCarried(database)).not.toThrow();
    database.exec("CREATE TABLE widgets (id TEXT PRIMARY KEY)");
    expect(() => assertTablesCarried(database)).toThrow(/^widgets: declared by a plugin, yet no rule in src\/plugins\/migrate\.ts carries it/);
  } finally {
    database.close();
  }
});

test("542 an older store with no id_counters table still seeds the counters from its other tables", async () => {
  await withFixture(async (fixture) => {
    await older(fixture, ["work", "add", "Build the exporter"]);
    await older(fixture, ["decision", "add", "CSV is the first format"]);
    const hand = new Database(olderPath(fixture));
    try {
      hand.exec("DROP TABLE id_counters");
      hand.exec("CREATE TABLE slp_decisions (id TEXT PRIMARY KEY)");
      hand.exec("INSERT INTO slp_decisions VALUES ('d50')");
      hand.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      hand.close();
    }

    expect((await runCli(fixture, ["update"])).stderr).toContain("store rebuilt: ");
    expect((await runCli(fixture, ["decision", "draft", "after the rebuild"])).stdout).toStartWith("d51 [waiting] ");
    expect((await runCli(fixture, ["work", "add", "after the rebuild", "--json"])).stdout).toContain('"id":"w2"');
  });
}, 60_000);
