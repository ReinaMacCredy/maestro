import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fixture, migrate, ok, read, run, type Fixture } from "./helpers.ts";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const SCHEMA = `
CREATE TABLE work (id TEXT PRIMARY KEY, title TEXT NOT NULL, state TEXT NOT NULL, parent_id TEXT, acceptance TEXT, proof TEXT, proof_kind TEXT,
  authority TEXT, checkpoint_state TEXT, checkpoint_next TEXT, checkpoint_avoid TEXT, checkpoint_at TEXT, cancelled_at TEXT, cancel_reason TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, stated_check TEXT, stated_exit INTEGER, check_command TEXT, check_exit INTEGER, done_commit TEXT);
CREATE TABLE work_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, work_id TEXT NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE decisions (id TEXT PRIMARY KEY, text TEXT NOT NULL, state TEXT NOT NULL, parent_id TEXT, work_id TEXT, supersedes_id TEXT, superseded_by_id TEXT,
  rationale TEXT, dissent TEXT, withdrawn_at TEXT, withdraw_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE topics (slug TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE topic_work (slug TEXT NOT NULL, work_id TEXT NOT NULL, PRIMARY KEY (slug, work_id));
CREATE TABLE memory (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, project TEXT, description TEXT NOT NULL, body TEXT NOT NULL,
  source TEXT NOT NULL, source_path TEXT NOT NULL, content_hash TEXT NOT NULL, recorded_at TEXT, state TEXT NOT NULL, supersedes_id TEXT,
  superseded_by_id TEXT, retired_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`;

type Row = Record<string, string | number | null>;

/** An old store.db in WAL mode, closed, as a sqlite backup of a live store leaves it: no -shm or -wal beside it. */
function oldStore(owner: string, rows: { work?: Row[]; notes?: Row[]; decisions?: Row[]; topicWork?: [string, string][]; memory?: Row[] }): string {
  mkdirSync(join(owner, ".maestro"), { recursive: true });
  const path = join(owner, ".maestro", "store.db");
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode=WAL");
  db.run(SCHEMA);
  const insert = (table: string, r: Row) => {
    const keys = Object.keys(r);
    db.query(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...Object.values(r));
  };
  for (const r of rows.work ?? []) insert("work", r);
  for (const r of rows.notes ?? []) insert("work_notes", r);
  for (const r of rows.decisions ?? []) insert("decisions", r);
  for (const [slug, work_id] of rows.topicWork ?? []) {
    db.query("INSERT OR IGNORE INTO topics (slug, created_at, updated_at) VALUES (?, ?, ?)").run(slug, ago(50), ago(50));
    insert("topic_work", { slug, work_id });
  }
  for (const r of rows.memory ?? []) insert("memory", r);
  db.close();
  return path;
}

const work = (id: string, title: string, state: string, updated: number, extra: Row = {}): Row => ({ id, title, state, created_at: ago(60), updated_at: ago(updated), ...extra });

function repoStore(f: Fixture): string {
  oldStore(f.repo, {
    work: [
      work("w1", "fresh open job", "open", 5, { acceptance: "the flicker is gone", checkpoint_state: "half built", checkpoint_next: "wire the timer", checkpoint_avoid: "the old path", checkpoint_at: ago(5) }),
      work("w2", "cold open job", "open", 40),
      work("w3", "finished job", "done", 20, { proof: "bun test green", proof_kind: "check", check_command: "bun test", check_exit: 0, done_commit: "abc123" }),
      work("w4", "dropped job", "cancelled", 30, { cancelled_at: ago(30), cancel_reason: "not needed" }),
      work("w5", "fresh open without checkpoint", "open", 10),
    ],
    notes: [
      { work_id: "w1", type: "plain", text: "first look at the zebrafish renderer", created_at: ago(6) },
      { work_id: "w3", type: "failed", text: "line one\nline two", created_at: ago(21) },
    ],
    decisions: [
      { id: "d1", text: "keep the quokka cache\nfor now", state: "superseded", superseded_by_id: "d2", rationale: "fast", created_at: ago(90), updated_at: ago(80) },
      { id: "d2", text: "drop the quokka cache", state: "locked", supersedes_id: "d1", dissent: "lead wanted it", created_at: ago(80), updated_at: ago(80) },
    ],
    topicWork: [["foo", "w1"], ["foo", "w3"], ["gone", "w2"]],
  });
  const topic = join(f.repo, ".maestro", "topic");
  mkdirSync(join(topic, "foo", "sub", "deep"), { recursive: true });
  writeFileSync(join(topic, "foo", "a.md"), "x".repeat(10));
  writeFileSync(join(topic, "foo", "big.bin"), "x".repeat(1000));
  writeFileSync(join(topic, "foo", "sub", "b.txt"), "x".repeat(20));
  writeFileSync(join(topic, "foo", "sub", "deep", "c.md"), "x".repeat(300));
  mkdirSync(join(topic, "bar"));
  writeFileSync(join(topic, "bar", "run.sh"), "x".repeat(7));
  const memories = join(f.root, "claude-memory");
  mkdirSync(memories);
  writeFileSync(join(memories, "note.md"), "- work in foo is done, not pushed\n- bar is released\n");
  mkdirSync(join(f.home, "maestro"));
  writeFileSync(join(f.home, "maestro", "sources"), memories + "\n");
  return f.repo;
}

/** Every file under dir with its size and mtime, to prove nothing changed; Bun's own transpiler cache (HOME/Library on macOS, HOME/.bun on Windows) is not the script's doing. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.name === "Library" || e.name === ".bun") continue;
      if (e.isDirectory()) walk(p);
      else {
        const s = statSync(p);
        out.push(`${relative(dir, p)} ${s.size} ${s.mtimeMs}`);
      }
    }
  };
  walk(dir);
  return out.sort();
}

test("a dry run prints what it would write and writes nothing, not even beside store.db", () => {
  const f = fixture();
  const repo = repoStore(f);
  const before = snapshot(f.root);
  const out = ok(migrate([repo], f.root, f.home));
  expect(snapshot(f.root)).toEqual(before);
  expect(out).toContain("dry run");
  expect(out).toContain(join(repo, ".maestro", "old", "work.md"));
  expect(out).toContain("w1 fresh open job");
  expect(out).not.toContain("w2 cold open job");
  expect(out).toContain("items exported 5, items carried 2, decisions exported 2");
  expect(out).toContain("topic rows written 2");
  const older = ok(migrate([repo, "--since", ago(45).slice(0, 10)], f.root, f.home));
  expect(older).toContain("w2 cold open job");
  expect(older).toContain("items carried 3");
  expect(snapshot(f.root)).toEqual(before);
});

test("--apply exports every item and decision, carries fresh open items into common, lists topic folders, and refuses a second time", () => {
  const f = fixture();
  const repo = repoStore(f);
  const db = snapshot(join(repo, ".maestro"));
  ok(migrate([repo, "--apply"], f.root, f.home));
  const old = join(repo, ".maestro", "old");
  const workMd = read(join(old, "work.md"));
  for (const id of ["w1", "w2", "w3", "w4", "w5"]) expect(workMd).toContain(`## ${id} `);
  expect(workMd).toMatch(/## w1 open \(still open at export\) fresh open job/);
  expect(workMd).toMatch(/## w3 done finished job/);
  expect(workMd).toContain("done_commit: abc123");
  expect(workMd).toContain("cancel_reason: not needed");
  expect(workMd).toContain("first look at the zebrafish renderer");
  expect(workMd).toContain("line one\n    line two");
  const decisions = read(join(old, "decisions.md"));
  expect(decisions).toMatch(/## d1 superseded keep the quokka cache/);
  expect(decisions).toContain("- text: keep the quokka cache\n    for now");
  expect(decisions).not.toContain("- text: drop");
  expect(decisions).toContain("superseded_by_id: d2");
  expect(decisions).toContain("dissent: lead wanted it");
  expect(read(join(old, "topic-folders.tsv")).trim().split("\n")).toEqual([
    "name\tnewest_days\tkeep_bytes\tgo_bytes\topen_work\tnot_pushed",
    "bar\t0\t7\t0\t-\tno",
    "foo\t0\t30\t1300\tw1\tyes",
  ]);
  const tracker = read(join(repo, ".maestro", "topic", "common", "tracker.md"));
  expect(tracker).toContain("#1 open    w1 fresh open job (owner Reina)");
  expect(tracker).toContain("note: checkpoint: half built; next: wire the timer; avoid: the old path");
  expect(tracker).toContain("#2 open    w5 fresh open without checkpoint");
  expect(tracker).not.toContain("w2");
  expect(read(join(f.home, "maestro", "stores")).trim()).toBe(repo);
  for (const line of db) expect(snapshot(join(repo, ".maestro"))).toContain(line);

  const after = snapshot(f.root);
  const again = migrate([repo, "--apply"], f.root, f.home);
  expect(again.code).toBe(1);
  expect(again.err).toContain("work.md already exists");
  expect(snapshot(f.root)).toEqual(after);
});

test("after migration the CLI shows the carried items and finds old records", () => {
  const f = fixture();
  const repo = repoStore(f);
  ok(migrate([repo, "--apply"], f.root, f.home));
  const common = ok(run(["show", "common"], repo, f.home));
  expect(common).toContain("w1 fresh open job");
  expect(common).toContain("w5 fresh open without checkpoint");
  const found = ok(run(["search", "quokka cache"], f.root, f.home));
  expect(found).toContain("decisions.md");
  expect(found).toContain("drop the quokka cache");
  expect(ok(run(["search", "zebrafish"], f.root, f.home))).toContain("work.md");
});

const fact = (slug: string, source: string, state: string, source_path: string, extra: Row = {}): Row => ({
  id: `m-${slug}`, slug, kind: "fact", description: `about ${slug}`, body: `body of ${slug} with a wombat`, source, source_path,
  content_hash: "h", state, created_at: ago(100), updated_at: ago(50), ...extra,
});

test("--hub turns own facts into machine refs, exports gone and retired ones, registers surviving sources once, and exports work and decisions", () => {
  const f = fixture();
  const hub = join(f.home, "maestro");
  const memA = join(f.root, "projects", "a", "memory");
  const memB = join(f.root, "projects", "b", "memory");
  mkdirSync(memA, { recursive: true });
  mkdirSync(memB, { recursive: true });
  for (const p of [join(memA, "one.md"), join(memA, "two.md"), join(memB, "three.md")]) writeFileSync(p, "x\n");
  oldStore(hub, {
    work: [work("w1", "hub open job", "open", 2)],
    decisions: [{ id: "d1", text: "hub decision on otters", state: "locked", created_at: ago(9), updated_at: ago(9) }],
    memory: [
      fact("pc-layout", "buffer", "active", "/nowhere/a.md"),
      fact("codex-note", "codex-adhoc", "active", "/nowhere/b.md", { description: "" }),
      fact("old-buffer", "buffer", "retracted", "/nowhere/c.md", { retired_reason: "wrong" }),
      fact("mirror-one", "claude-auto", "active", join(memA, "one.md")),
      fact("mirror-two", "claude-auto", "active", join(memA, "two.md")),
      fact("mirror-three", "claude-auto", "active", join(memB, "three.md")),
      fact("mirror-gone", "claude-auto", "active", join(memB, "gone.md")),
      fact("mirror-old", "claude-auto", "superseded", join(memA, "one.md"), { superseded_by_id: "m-mirror-one" }),
    ],
  });
  writeFileSync(join(hub, "sources"), memB);
  const before = snapshot(f.root);
  const dry = ok(migrate([hub, "--hub"], f.root, f.home));
  expect(snapshot(f.root)).toEqual(before);
  expect(dry).toContain("facts turned into refs 2, facts with a missing source 1, source directories registered 1");

  ok(migrate([hub, "--hub", "--apply"], f.root, f.home));
  const machine = join(hub, "topic", "machine");
  const refs = readdirSync(machine).map((n) => read(join(machine, n)));
  expect(refs.length).toBe(2);
  const pc = refs.find((t) => t.includes("# about pc-layout"))!;
  expect(pc).toMatch(/^---\nid: a\d{6}-[a-z0-9]{4}\nkind: ref\nlife: living\nreader: all\nserves: machine\nstatus: open\n/);
  expect(pc).toContain("owner: Reina\n");
  expect(pc).toContain("body of pc-layout with a wombat");
  expect(refs.some((t) => t.includes("# codex-note\n"))).toBe(true);
  expect(read(join(hub, "sources")).split("\n").filter(Boolean)).toEqual([memB, memA]);
  const memory = read(join(hub, "old", "memory.md"));
  expect(memory).toMatch(/## mirror-gone active, source gone/);
  expect(memory).toMatch(/## old-buffer retracted/);
  expect(memory).toMatch(/## mirror-old superseded/);
  for (const slug of ["pc-layout", "codex-note", "mirror-one", "mirror-two", "mirror-three"]) expect(memory).not.toContain(`## ${slug} `);
  expect(read(join(hub, "old", "work.md"))).toContain("## w1 open (still open at export) hub open job");
  expect(read(join(hub, "old", "decisions.md"))).toContain("hub decision on otters");
  expect(existsSync(join(hub, "topic", "common"))).toBe(false);

  expect(ok(run(["show", "machine", "--home"], f.root, f.home))).toContain("about pc-layout");
  expect(ok(run(["search", "otters"], f.root, f.home))).toContain("decisions.md");
  expect(ok(run(["search", "wombat"], f.root, f.home))).toContain("about pc-layout");
  const again = migrate([hub, "--hub", "--apply"], f.root, f.home);
  expect(again.code).toBe(1);
  expect(readdirSync(machine).length).toBe(2);
});

test("it refuses a missing target, a target without store.db, and --hub on anything but HOME/maestro", () => {
  const f = fixture();
  expect(migrate([], f.root, f.home).code).toBe(2);
  expect(migrate(["--apply"], f.root, f.home).code).toBe(2);
  expect(migrate([f.repo], f.root, f.home).err).toContain("no old store");
  oldStore(f.repo, {});
  const wrong = migrate([f.repo, "--hub", "--apply"], f.root, f.home);
  expect(wrong.code).toBe(1);
  expect(wrong.err).toContain(join(f.home, "maestro"));
  expect(existsSync(join(f.repo, ".maestro", "old"))).toBe(false);
});
