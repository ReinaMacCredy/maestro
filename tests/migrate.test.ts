import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { fixture, initRepo, migrate, ok, read, run, type Fixture } from "./helpers.ts";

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
  const out = ok(migrate([], repo, f.home));
  expect(snapshot(f.root)).toEqual(before);
  expect(out).toContain("dry run");
  expect(out).toContain(join(repo, ".maestro", "old", "work.md"));
  expect(out).toContain("w1 fresh open job");
  expect(out).not.toContain("w2 cold open job");
  expect(out).toContain("items exported 5, items carried 2, decisions exported 2");
  expect(out).toContain("topic rows written 2");
  const older = ok(migrate(["--since", ago(45).slice(0, 10)], repo, f.home));
  expect(older).toContain("w2 cold open job");
  expect(older).toContain("items carried 3");
  expect(snapshot(f.root)).toEqual(before);
});

test("--apply exports every item and decision, carries fresh open items into common, lists topic folders, and skips the data a second time", () => {
  const f = fixture();
  const repo = repoStore(f);
  const db = snapshot(join(repo, ".maestro"));
  ok(migrate(["--apply"], repo, f.home));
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
  const again = ok(migrate(["--apply"], repo, f.home));
  expect(again).toContain(`data already exported to ${old}; skipped`);
  expect(snapshot(f.root)).toEqual(after);
});

test("after migration the CLI shows the carried items and finds old records", () => {
  const f = fixture();
  const repo = repoStore(f);
  ok(migrate(["--apply"], repo, f.home));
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

test("the Hub run, outside a repository or with --home, turns own facts into machine refs, exports gone and retired ones, registers surviving sources once, and exports work and decisions", () => {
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
  const dry = ok(migrate([], f.root, f.home));
  expect(snapshot(f.root)).toEqual(before);
  expect(dry).toContain("facts turned into refs 2, facts with a missing source 1, source directories registered 1");

  ok(migrate(["--home", "--apply"], f.repo, f.home));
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
  expect(ok(migrate(["--apply"], f.root, f.home))).toContain(`data already exported to ${join(hub, "old")}; skipped`);
  expect(readdirSync(machine).length).toBe(2);
});

test("it takes no directory or bad date, fails on a store that predates store.db, and with no old store still cleans up", () => {
  const f = fixture();
  expect(migrate([f.repo], f.repo, f.home).code).toBe(2);
  expect(migrate(["--since", "last week"], f.repo, f.home).code).toBe(2);
  const script = join(f.repo, ".claude", "hooks", "maestro-record.ts");
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, HOOK_SCRIPT);
  const broken = join(f.repo, ".codex", "hooks.json");
  mkdirSync(dirname(broken), { recursive: true });
  writeFileSync(broken, "{ not json");
  const none = ok(migrate(["--apply"], f.repo, f.home));
  expect(none).toContain(`no old store at ${join(f.repo, ".maestro", "store.db")}; nothing to export`);
  expect(none).toContain(`moved to Trash: ${script}`);
  expect(none).toContain(`left alone: ${broken} does not parse as JSON`);
  expect(read(broken)).toBe("{ not json");
  expect(existsSync(script)).toBe(false);
  mkdirSync(join(f.repo, ".maestro"), { recursive: true });
  writeFileSync(join(f.repo, ".maestro", "maestro.db"), "");
  const before = snapshot(f.root);
  const older = migrate(["--apply"], f.repo, f.home);
  expect(older.code).toBe(1);
  expect(older.err).toContain("predates store.db");
  expect(older.err).toContain("maestro migrate");
  expect(snapshot(f.root)).toEqual(before);
});

/** What 0.131.0 wrote (install.ts hookSource and writeHarnessWiring; the Claude form is the settings.json the upgrade rehearsal printed). */
const HOOK_SCRIPT = `#!/usr/bin/env bun
const raw = await Bun.stdin.text();
const input = raw.trim() ? JSON.parse(raw) : {};
const event = typeof input.hook_event_name === "string" ? input.hook_event_name : "SessionStart";
const child = Bun.spawn(["maestro", "hook", "record", "--event", event], {
  cwd: typeof input.cwd === "string" ? input.cwd : process.cwd(),
  stdin: new TextEncoder().encode(raw),
  stdout: "pipe",
  stderr: "pipe",
});
const [stdout, stderr, exitCode] = await Promise.all([
  new Response(child.stdout).text(),
  new Response(child.stderr).text(),
  child.exited,
]);
if (stdout) process.stdout.write(stdout);
if (stderr) process.stderr.write(stderr);
process.exitCode = exitCode;
`;
const CLAUDE_HOOK = { type: "command", command: 'bun "${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/maestro-record.ts"', statusMessage: "Loading maestro state" };
const CODEX_HOOK = { type: "command", command: "bun .codex/hooks/maestro-record.ts", statusMessage: "Loading maestro state" };
const oldHooks = (h: object) => ({ SessionStart: [{ hooks: [h] }], UserPromptSubmit: [{ hooks: [h] }] });

function writeJson(path: string, value: unknown): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
  return path;
}

/** The hook scripts and hook files an old install leaves in root; claude is the .claude/settings.json to write. */
function oldWiring(root: string, claude: unknown): { scripts: string[]; settings: string; codex: string } {
  const scripts = [join(root, ".claude", "hooks", "maestro-record.ts"), join(root, ".codex", "hooks", "maestro-record.ts")];
  for (const s of scripts) {
    mkdirSync(dirname(s), { recursive: true });
    writeFileSync(s, HOOK_SCRIPT);
  }
  return { scripts, settings: writeJson(join(root, ".claude", "settings.json"), claude), codex: writeJson(join(root, ".codex", "hooks.json"), { hooks: oldHooks(CODEX_HOOK) }) };
}

/** The lines between the header and the counts line, with the dry run's verbs put in the past. */
function acts(out: string): string[] {
  const past: [RegExp, string][] = [[/^would move to Trash/, "moved to Trash"], [/^would move /, "moved "], [/^would remove /, "removed "], [/^would write /, "wrote "], [/^would carry /, "carried "], [/^would make /, "made "], [/^would add /, "added "]];
  return out.split("\n").slice(1, -1).map((l) => past.reduce((s, [re, to]) => s.replace(re, to), l));
}

test("in a repository it moves the hook scripts to the Trash and takes the old hooks and the AGENTS.md block out, keeping every foreign hook and key", () => {
  const f = fixture();
  oldStore(f.repo, { work: [work("w1", "a job", "open", 1)] });
  const claude = {
    permissions: { allow: ["Bash(bun test)"] },
    hooks: {
      SessionStart: [{ hooks: [CLAUDE_HOOK, { type: "command", command: "echo mine" }] }],
      UserPromptSubmit: [{ matcher: "", hooks: [{ type: "command", command: "say hi", timeout: 5 }] }, { hooks: [CLAUDE_HOOK] }],
      Stop: [{ hooks: [{ type: "prompt", prompt: "check the work" }] }],
    },
    model: "opus",
  };
  const w = oldWiring(f.repo, claude);
  const agents = join(f.repo, "AGENTS.md");
  const claudeMd = join(f.repo, "CLAUDE.md");
  writeFileSync(agents, "# Rules\n\nbe brief\n\n<!-- maestro:begin -->\nold mirror\n<!-- maestro:end -->\n");
  writeFileSync(claudeMd, "<!-- maestro:begin -->\nonly maestro\n<!-- maestro:end -->\n");
  const before = snapshot(f.root);
  const dry = ok(migrate([], f.repo, f.home));
  expect(snapshot(f.root)).toEqual(before);
  for (const line of [
    `would move to Trash: ${w.scripts[0]}`, `would move to Trash: ${w.scripts[1]}`,
    `would remove 2 maestro hook handlers from ${w.settings}`,
    `would move to Trash: ${w.codex}, which holds only maestro hooks`,
    `would remove the maestro block from ${agents}`,
    `would move to Trash: ${claudeMd}, which holds only the maestro block`,
  ])
    expect(dry.split("\n")).toContain(line);

  const done = ok(migrate(["--apply"], f.repo, f.home));
  expect(acts(done)).toEqual(acts(dry));
  expect(done.split("\n").at(-1)).toContain("moved to Trash 4, hook handlers removed 4, blocks removed 2");
  const kept = JSON.parse(read(w.settings));
  expect(Object.keys(kept)).toEqual(["permissions", "hooks", "model"]);
  expect(kept).toEqual({
    permissions: { allow: ["Bash(bun test)"] },
    hooks: {
      SessionStart: [{ hooks: [{ type: "command", command: "echo mine" }] }],
      UserPromptSubmit: [{ matcher: "", hooks: [{ type: "command", command: "say hi", timeout: 5 }] }],
      Stop: [{ hooks: [{ type: "prompt", prompt: "check the work" }] }],
    },
    model: "opus",
  });
  for (const p of [...w.scripts, w.codex, claudeMd]) expect(existsSync(p)).toBe(false);
  expect(readdirSync(join(f.home, ".Trash")).sort()).toEqual(["CLAUDE.md", "hooks.json", "maestro-record.ts", "maestro-record.ts 2"]);
  expect(read(join(f.home, ".Trash", "maestro-record.ts"))).toBe(HOOK_SCRIPT);
  expect(read(agents)).toBe("# Rules\n\nbe brief\n");
  expect(existsSync(join(f.repo, ".maestro", "old", "work.md"))).toBe(true);

  const after = snapshot(f.root);
  const again = ok(migrate(["--apply"], f.repo, f.home));
  expect(again).toContain("; skipped");
  expect(again).not.toContain("Trash:");
  expect(snapshot(f.root)).toEqual(after);
});

test("the Hub run clears the machine: maestro skill links, Hub files, runtime and legacy shim go to the Trash, OWNER.md to old/, the registry once every repository has moved", () => {
  const f = fixture();
  const hub = join(f.home, "maestro");
  const names = ["maestro-topic", "maestro-coach", "maestro-council", "maestro-design", "maestro-questionnaire", "maestro-work", "maestro-verify"];
  for (const n of names) {
    mkdirSync(join(hub, "skills", n), { recursive: true });
    writeFileSync(join(hub, "skills", n, "SKILL.md"), "x\n");
    for (const tool of [".claude", ".codex"]) {
      mkdirSync(join(f.home, tool, "skills"), { recursive: true });
      symlinkSync(join(hub, "skills", n), join(f.home, tool, "skills", n));
    }
  }
  mkdirSync(join(f.root, "mine"));
  symlinkSync(join(f.root, "mine"), join(f.home, ".claude", "skills", "mine"));
  mkdirSync(join(f.home, ".codex", "skills", "own"));
  const hubFiles = ["AGENTS.md", "CLAUDE.md", "ANTI_PATTERN.md", "IDENTITY.md", "PRINCIPLES.md", "WORKFLOW.md"];
  for (const n of [...hubFiles, "OWNER.md", "notes.md"]) writeFileSync(join(hub, n), `${n}\n`);
  const gone = join(f.root, "deleted-repo");
  writeFileSync(join(hub, "registry"), `${gone}\n${f.repo}\n`);
  const w = oldWiring(hub, { hooks: oldHooks(CLAUDE_HOOK), permissions: { deny: ["Agent", "Task"] } });
  chmodSync(w.settings, 0o600);
  oldStore(hub, { work: [work("w1", "hub job", "open", 1)] });
  oldStore(f.repo, { work: [work("w2", "repo job", "open", 1)] });
  const dot = join(f.home, ".maestro");
  mkdirSync(join(dot, "runtime", "bin"), { recursive: true });
  mkdirSync(join(dot, "runtime", "src", "kernel"), { recursive: true });
  mkdirSync(join(dot, "source"));
  writeFileSync(join(dot, "source.json"), `{"path":"${join(dot, "source")}"}\n`);
  writeFileSync(join(dot, "other"), "x\n");
  const bin = join(f.home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  const shim = `#!/usr/bin/env bun\nawait import("${pathToFileURL(join(dot, "runtime", "bin", "maestro.ts")).href}");\n`;
  writeFileSync(join(bin, "maestro"), shim);
  writeFileSync(join(bin, "maestro-legacy"), shim);

  const before = snapshot(f.root);
  const dry = ok(migrate([], f.root, f.home));
  expect(snapshot(f.root)).toEqual(before);
  const done = ok(migrate(["--apply"], f.root, f.home));
  expect(acts(done)).toEqual(acts(dry));
  expect(readdirSync(join(f.home, ".claude", "skills"))).toEqual(["mine"]);
  expect(readdirSync(join(f.home, ".codex", "skills"))).toEqual(["own"]);
  expect(readdirSync(hub).sort()).toEqual([".claude", ".codex", ".maestro", "notes.md", "old", "registry", "topic"]);
  expect(read(join(hub, "old", "OWNER.md"))).toBe("OWNER.md\n");
  expect(existsSync(join(hub, "old", "work.md"))).toBe(true);
  expect(JSON.parse(read(w.settings))).toEqual({ permissions: { deny: ["Agent", "Task"] } });
  if (process.platform !== "win32") expect(statSync(w.settings).mode & 0o777).toBe(0o600);
  expect(existsSync(w.codex)).toBe(false);
  expect(readdirSync(dot).sort()).toEqual(["other", "runtime", "source", "source.json"]);
  expect(readdirSync(bin).sort()).toEqual(["maestro", "maestro-legacy"]);
  for (const p of [join(dot, "runtime"), join(dot, "source.json"), join(bin, "maestro-legacy")]) expect(done).toContain(`kept ${p}, which the old CLI needs until every repository above is migrated`);
  expect(done).toContain(`still to migrate: ${f.repo}`);
  expect(done).not.toContain(`still to migrate: ${gone}`);
  expect(read(join(hub, "registry"))).toContain(f.repo);
  const trash = readdirSync(join(f.home, ".Trash"));
  for (const n of [...names, `${names[0]} 2`, "skills", ...hubFiles]) expect(trash).toContain(n);
  for (const n of ["runtime", "source.json", "maestro-legacy"]) expect(trash).not.toContain(n);

  ok(migrate(["--apply"], f.repo, f.home));
  writeFileSync(join(hub, "OWNER.md"), "a new owner file\n");
  const again = ok(migrate(["--apply"], f.root, f.home));
  expect(again).toContain(`data already exported to ${join(hub, "old")}; skipped`);
  expect(again).toContain(`moved to Trash: ${join(hub, "registry")}`);
  for (const p of [join(dot, "runtime"), join(dot, "source.json"), join(bin, "maestro-legacy")]) expect(again).toContain(`moved to Trash: ${p}`);
  expect(readdirSync(dot).sort()).toEqual(["other", "source"]);
  expect(readdirSync(bin)).toEqual(["maestro"]);
  expect(again).toContain(`left alone: ${join(hub, "OWNER.md")}, because ${join(hub, "old", "OWNER.md")} already exists`);
  expect(read(join(hub, "OWNER.md"))).toBe("a new owner file\n");
  expect(read(join(hub, "old", "OWNER.md"))).toBe("OWNER.md\n");
});

test("--all runs every listed repository, reports a gone one, goes on past a failing one, and runs the Hub last", () => {
  const f = fixture();
  const hub = join(f.home, "maestro");
  const a = initRepo(join(f.root, "a"));
  const b = initRepo(join(f.root, "b"));
  const c = initRepo(join(f.root, "c"));
  const gone = join(f.root, "gone");
  oldStore(a, { work: [work("w1", "job in a", "open", 1)] });
  oldStore(c, { work: [work("w1", "job in c", "open", 1)] });
  mkdirSync(join(b, ".maestro"));
  writeFileSync(join(b, ".maestro", "maestro.db"), "");
  mkdirSync(hub);
  writeFileSync(join(hub, "registry"), `${a}\n${gone}\n`);
  writeFileSync(join(hub, "stores"), `${c}\n`);
  mkdirSync(join(f.home, ".local", "bin"), { recursive: true });
  writeFileSync(join(f.home, ".local", "bin", "maestro-legacy"), "#!/bin/sh\necho mine\n");
  const runtime = join(f.home, ".maestro", "runtime");
  mkdirSync(join(runtime, "src", "kernel"), { recursive: true });

  const before = snapshot(f.root);
  const dry = ok(migrate(["--all"], f.root, f.home));
  expect(snapshot(f.root)).toEqual(before);
  const at = (s: string, text: string) => text.indexOf(s);
  expect(at(`dry run on ${a}`, dry)).toBeGreaterThanOrEqual(0);
  expect(at(`gone, skipped: ${gone}`, dry)).toBeGreaterThan(at(`dry run on ${a}`, dry));
  expect(at(`dry run on ${c}`, dry)).toBeGreaterThan(at(`gone, skipped: ${gone}`, dry));
  expect(at(`dry run on ${hub}`, dry)).toBeGreaterThan(at(`dry run on ${c}`, dry));
  expect(dry).toContain(`would move to Trash: ${join(hub, "registry")}`);
  expect(dry).toContain(`would move to Trash: ${runtime}`);
  expect(dry.split("\n").at(-1)).toContain("items exported 2, items carried 2");

  writeFileSync(join(hub, "registry"), `${a}\n${gone}\n${b}\n`);
  const r = migrate(["--all", "--apply"], f.root, f.home);
  expect(r.code).toBe(1);
  expect(r.err).toContain(b);
  expect(r.err).toContain("predates store.db");
  for (const repo of [a, c]) expect(read(join(repo, ".maestro", "old", "work.md"))).toContain("## w1 open");
  expect(existsSync(join(b, ".maestro", "old"))).toBe(false);
  expect(r.out).toContain(`migrating ${hub}`);
  expect(r.out).toContain(`no old store at ${join(hub, ".maestro", "store.db")}; nothing to export`);
  expect(r.out).toContain(`still to migrate: ${b}`);
  expect(read(join(hub, "registry"))).toContain(b);
  expect(read(join(f.home, ".local", "bin", "maestro-legacy"))).toBe("#!/bin/sh\necho mine\n");
  expect(existsSync(runtime)).toBe(true);
  expect(r.out).toContain(`kept ${runtime}, which the old CLI needs until every repository above is migrated`);
});

test("a runtime that holds this maestro stays while the shim runs it, and goes once the install line has replaced the shim", () => {
  const f = fixture();
  const dot = join(f.home, ".maestro");
  const runtime = join(dot, "runtime");
  mkdirSync(join(runtime, "src"), { recursive: true });
  writeFileSync(join(runtime, "src", "cli.ts"), "// this maestro\n");
  writeFileSync(join(dot, "source.json"), "{}\n");
  const bin = join(f.home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  const shim = join(bin, "maestro");
  writeFileSync(shim, `#!/usr/bin/env bun\nawait import("${pathToFileURL(join(runtime, "bin", "maestro.ts")).href}");\n`);
  mkdirSync(join(f.home, "maestro"));
  writeFileSync(join(f.home, "maestro", "registry"), `${f.repo}\n`);

  const done = ok(migrate(["--apply"], f.root, f.home));
  expect(existsSync(runtime)).toBe(true);
  expect(done).toContain(`kept ${runtime}: it holds this maestro, which ${shim} still runs; the install line replaces that shim: curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh`);
  expect(done).not.toContain(`kept ${runtime}, which the old CLI needs`);
  expect(done).toContain(`kept ${join(dot, "source.json")}, which the old CLI needs until every repository above is migrated`);

  mkdirSync(join(f.repo, ".maestro", "old"), { recursive: true });
  writeFileSync(join(f.repo, ".maestro", "old", "work.md"), "# exported\n");
  expect(ok(migrate(["--apply"], f.root, f.home))).toContain(`moved to Trash: ${join(dot, "source.json")}`);
  expect(existsSync(runtime)).toBe(true);
  writeFileSync(shim, "#!/bin/sh\nexec bun '/x/.maestro/source/bin/maestro.ts' \"$@\"\n");
  expect(ok(migrate(["--apply"], f.root, f.home))).toContain(`moved to Trash: ${runtime}`);
  expect(existsSync(runtime)).toBe(false);
});
