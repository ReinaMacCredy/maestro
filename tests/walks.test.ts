import { test, expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync, readdirSync, utimesSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fixture, run, ok, read, logLines, idOf, git, FAIL_3, PASS, PRINT_CWD, trashOf } from "./helpers.ts";

const ID = /^a\d{6}-[abcdefghjkmnpqrstvwxyz23456789]{4}$/;

test("walk 1: loose work, a report with captures and a sub-agent report end in common's log and the Trash", () => {
  const { home, repo } = fixture();
  const store = join(repo, ".maestro");

  const report = ok(run(["new", "report", "tab flicker trên Windows", "--topic", "win-tab-flicker", "--dir"], repo, home));
  expect(report).not.toContain("\n");
  expect(dirname(dirname(report))).toBe(join(store, "topic", "win-tab-flicker"));
  expect(basename(report)).toBe("index.md");
  const id = idOf(report);
  expect(id).toMatch(ID);
  expect(basename(dirname(report))).toBe(`${id}-tab-flicker-tren-windows`);
  const text = read(report);
  expect(text).toContain("kind: report\nlife: ephemeral\nreader: Reina\nserves: win-tab-flicker\nstatus: waiting\ncreated: ");
  expect(text).toContain("---\n# tab flicker trên Windows\n");
  mkdirSync(join(dirname(report), "captures"));
  writeFileSync(join(dirname(report), "captures", "shot.png"), "png");
  mkdirSync(join(store, "topic", "win-tab-flicker", "scratch", "clone"), { recursive: true });
  writeFileSync(join(store, "topic", "win-tab-flicker", "scratch", "clone", "build.o"), "x".repeat(5000));

  const sub = ok(run(["new", "report", "dò nguyên nhân", "--topic", "win-tab-flicker", "--reader", "lead"], repo, home));
  expect(basename(sub)).toMatch(/^a\d{6}-[a-z0-9]{4}-do-nguyen-nhan\.md$/);
  expect(read(sub)).toContain("reader: lead\n");
  const subId = idOf(sub);

  expect(read(join(home, "maestro", "stores")).trim()).toBe(repo);

  const queue = ok(run(["queue"], repo, home));
  expect(queue.split("\n")[0]).toContain("Reina");
  expect(queue).toContain(`read  ${id}  tab flicker trên Windows  repo`);
  expect(queue).not.toContain(subId);
  expect(ok(run(["queue", "--reader", "lead"], repo, home))).toContain(subId);

  const refused = run(["done", id], repo, home);
  expect(refused.code).toBe(1);
  expect(refused.err).toMatch(/^maestro: .*--nothing/);
  expect(existsSync(report)).toBe(true);

  expect(run(["done", id, "--nothing", "--said", "read"], repo, home).code).toBe(0);
  expect(run(["done", subId, "--nothing"], repo, home).code).toBe(0);
  expect(existsSync(dirname(report))).toBe(false);
  expect(existsSync(sub)).toBe(false);
  const trash = trashOf(home);
  expect(read(join(trash, basename(dirname(report)), "captures", "shot.png"))).toBe("png");
  expect(existsSync(join(trash, basename(sub)))).toBe(true);
  if (process.platform === "linux") {
    const info = read(join(dirname(trash), "info", basename(sub) + ".trashinfo"));
    expect(info).toMatch(/^\[Trash Info\]\nPath=\/.*\nDeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\n$/);
    expect(decodeURIComponent(info.split("\n")[1]!.slice(5))).toBe(sub);
  }

  const log = logLines(join(store, "topic", "common", "tracker.log"));
  expect(log[0]).toMatchObject({ op: "open", title: "common", by: "tester" });
  expect(log[1]).toMatchObject({ op: "artifact.done", id, kind: "report", title: "tab flicker trên Windows", topic: "win-tab-flicker", files: 2, kept: [] });
  expect(log[1]!.commit).toBe(git(repo, "rev-parse", "HEAD"));
  expect(log[2]).toMatchObject({ op: "artifact.done", id: subId, files: 1 });
  expect(String(log[1]!.t)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  expect(ok(run(["show", "common", "--log"], repo, home))).toContain(id);

  expect(ok(run(["queue"], repo, home))).toContain("nothing waits on Reina");
  const sweep = ok(run(["sweep"], repo, home));
  const line = sweep.split("\n").find((l) => l.startsWith("win-tab-flicker"));
  expect(line).toContain("no tracker");
  expect(line).toContain("0 live");
  expect(line).toContain("scratch 5.0 KB");
  expect(readdirSync(join(store, "topic", "win-tab-flicker"))).toEqual(["scratch"]);
}, 30000);

test("walk 2: a headerless file is seen by sweep and adopted with --from", () => {
  const { home, repo } = fixture();
  const topic = join(repo, ".maestro", "topic", "x");
  ok(run(["new", "brief", "first brief", "--topic", "x"], repo, home));
  writeFileSync(join(topic, "notes.md"), "agent notes\nline two\n");
  const old = new Date(Date.now() - 3 * 86400_000);
  utimesSync(join(topic, "notes.md"), old, old);
  mkdirSync(join(topic, "dump"));
  writeFileSync(join(topic, "dump", "data.csv"), "a,b\n");

  const all = ok(run(["sweep"], repo, home));
  expect(all.split("\n").find((l) => l.startsWith("x "))).toContain("2 unregistered");
  const one = ok(run(["sweep", "x"], repo, home));
  expect(one).toMatch(/notes\.md\s+3d\s+21 B/);
  expect(one).toContain("dump");

  const adopted = ok(run(["new", "report", "agent notes", "--topic", "x", "--from", join(topic, "notes.md")], repo, home));
  expect(existsSync(join(topic, "notes.md"))).toBe(false);
  expect(basename(adopted)).toMatch(/^a\d{6}-[a-z0-9]{4}-agent-notes\.md$/);
  const text = read(adopted);
  expect(text.startsWith("---\nid: ")).toBe(true);
  expect(text).toContain("status: waiting\n");
  expect(text.endsWith("agent notes\nline two\n")).toBe(true);

  const again = run(["new", "report", "again", "--topic", "x", "--from", adopted], repo, home);
  expect(again.code).toBe(1);
  expect(again.err).toContain("already has a maestro header");

  const folder = ok(run(["new", "investigation", "csv dump", "--topic", "x", "--from", "dump"], topic, home));
  expect(read(join(dirname(folder), "dump", "data.csv"))).toBe("a,b\n");
  expect(read(folder)).toContain("reader: agent\n");

  const outside = run(["new", "report", "o", "--topic", "x", "--from", join(repo, ".gitignore")], repo, home);
  expect(outside.code).toBe(1);

  expect(ok(run(["sweep", "x"], repo, home))).toContain("no unregistered entries");
}, 30000);

test("walk 3: a tracker with items, a rule, a failing then passing check and the done rule", () => {
  const { home, repo } = fixture();
  const dir = join(repo, ".maestro", "topic", "rebuild");
  const tracker = ok(run(["new", "tracker", "Rebuild maestro", "--topic", "Rebuild", "--goal", "one entity", "--goal", "nothing loads by default"], repo, home));
  expect(tracker).toBe(join(dir, "tracker.md"));
  const second = run(["new", "tracker", "again", "--topic", "rebuild"], repo, home);
  expect(second.code).toBe(1);
  expect(second.err).toContain("already has a tracker");
  for (const f of ["tracker.log", "tracker.md"]) expect(run(["new", "report", "x", "--topic", "rebuild", "--from", join(dir, f)], repo, home).code).toBe(1);
  expect(existsSync(join(dir, "tracker.log"))).toBe(true);

  expect(ok(run(["item", "add", "core slice", "--topic", "rebuild"], repo, home))).toBe("1");
  expect(ok(run(["item", "add", "overview page", "--topic", "rebuild", "--owner", "agent"], dir, home))).toBe("2");
  ok(run(["rule", "maestro is independent of the editor", "--topic", "rebuild"], repo, home));
  ok(run(["item", "note", "1", "store resolution works", "--topic", "rebuild"], repo, home));
  ok(run(["item", "state", "1", "doing", "--topic", "rebuild"], repo, home));

  const forItem = ok(run(["new", "report", "core findings", "--topic", "rebuild", "--for", "1"], repo, home));
  expect(read(forItem)).toContain("serves: rebuild#1\n");
  expect(run(["new", "report", "x", "--topic", "rebuild", "--for", "9"], repo, home).code).toBe(1);

  const early = run(["item", "state", "1", "done", "--topic", "rebuild"], repo, home);
  expect(early.code).toBe(1);
  expect(early.err).toContain("maestro check 1");
  expect(early.err).toContain("--statement");

  const red = run(["check", "1", FAIL_3, "--topic", "rebuild"], repo, home);
  expect(red.code).toBe(1);
  expect(red.out).toContain("failing here");
  expect(ok(run(["queue"], repo, home))).toContain("red  rebuild#1  core slice  repo");
  expect(run(["item", "state", "1", "done", "--topic", "rebuild"], repo, home).code).toBe(1);

  const green = run(["check", "1", PRINT_CWD, "--topic", "rebuild"], repo, home);
  expect(green.code).toBe(0);
  expect(green.out.trim()).toBe(repo);
  expect(ok(run(["queue"], repo, home))).not.toContain("rebuild#1");
  ok(run(["item", "state", "1", "done", "--topic", "rebuild"], repo, home));

  ok(run(["check", "2", PASS, "--topic", "rebuild"], repo, home));
  writeFileSync(join(repo, "a.txt"), "a");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "move HEAD");
  expect(run(["item", "state", "2", "done", "--topic", "rebuild"], repo, home).code).toBe(1);
  ok(run(["item", "state", "2", "done", "--topic", "rebuild", "--statement", "seen in a Dev app screenshot"], repo, home));

  ok(run(["item", "add", "pack", "--topic", "rebuild"], repo, home));
  ok(run(["item", "state", "3", "waiting", "--topic", "rebuild", "--ask", "PC or cloud first?"], repo, home));
  expect(ok(run(["queue"], repo, home))).toContain("answer  rebuild#3  PC or cloud first?  repo");

  ok(run(["item", "add", "cloud", "--topic", "rebuild"], repo, home));
  ok(run(["item", "state", "4", "waiting", "--topic", "rebuild", "--ask", "which region?"], repo, home));
  const blank = run(["item", "state", "4", "doing", "--topic", "rebuild", "--answer", ""], repo, home);
  expect(blank.code).toBe(2);
  expect(blank.err).toContain('--answer "<your answer>"');
  expect(run(["item", "state", "4", "waiting", "--topic", "rebuild", "--answer", "eu"], repo, home).code).toBe(2);
  expect(run(["item", "state", "2", "open", "--topic", "rebuild", "--answer", "eu"], repo, home).err).toContain("item 2 is done, not waiting");
  expect(ok(run(["queue"], repo, home))).toContain("answer  rebuild#4  which region?  repo");
  ok(run(["item", "state", "4", "doing", "--topic", "rebuild", "--answer", "eu-west, it is closest"], repo, home));
  expect(ok(run(["queue"], repo, home))).not.toContain("rebuild#4");

  const log = logLines(join(dir, "tracker.log"));
  const checks = log.filter((l) => l.op === "check");
  expect(checks[0]).toMatchObject({ n: 1, cmd: FAIL_3, exit: 3, dirty: false });
  expect(checks[0]!.tail).toEqual(["failing here"]);
  expect(typeof checks[0]!.ms).toBe("number");
  const closes = log.filter((l) => l.op === "item.state" && l.state === "done");
  expect(closes[0]).toMatchObject({ n: 1, check: checks[1]!.commit });
  expect(closes[0]!.statement).toBeUndefined();
  expect(closes[1]).toMatchObject({ n: 2, statement: "seen in a Dev app screenshot" });
  expect(closes[1]!.check).toBeUndefined();
  expect(log.find((l) => l.op === "artifact.new")).toMatchObject({ kind: "report", title: "core findings", for: 1 });

  const md = read(tracker);
  expect(md).toMatch(/^---\nid: a\d{6}-[a-z0-9]{4}\nkind: tracker\nlife: living\n/);
  expect(md).toContain("# Rebuild maestro");
  expect(md).toContain("- one entity");
  expect(md).toContain("R1. maestro is independent of the editor");
  expect(md).toMatch(/#1 done +core slice/);
  expect(md).toContain("store resolution works");
  expect(md).toMatch(/#3 waiting +pack/);
  expect(md).toMatch(/#4 doing +cloud \(owner Reina\)\n    note: answer to "which region\?": eu-west, it is closest\n/);
  expect(md).toMatch(/#2 done +overview page/);
  const history = ok(run(["show", "rebuild", "--log"], repo, home));
  expect(history).toContain("item.state 3");
  expect(history.indexOf("item.state 3")).toBeLessThan(history.indexOf("item.add 1"));
}, 60000);

test("a tracker marks an item closed on a check never seen failing, and a check that failed then passed with nothing changed", () => {
  const { home, repo } = fixture();
  ok(run(["new", "tracker", "Signals", "--topic", "sig"], repo, home));
  for (const title of ["never red", "flipped", "worked on", "stated", "still open"]) ok(run(["item", "add", title, "--topic", "sig"], repo, home));
  const check = (n: string, cmd: string) => run(["check", n, cmd, "--topic", "sig"], repo, home);
  const done = (n: string, ...more: string[]) => ok(run(["item", "state", n, "done", "--topic", "sig", ...more], repo, home));

  check("1", PASS);
  done("1");
  check("2", FAIL_3);
  check("2", PASS);
  done("2");
  check("3", FAIL_3);
  writeFileSync(join(repo, "fix.txt"), "the change that made it pass");
  check("3", PASS);
  done("3");
  done("4", "--statement", "seen on screen");
  check("5", PASS);

  const md = read(join(repo, ".maestro", "topic", "sig", "tracker.md"));
  const under = (n: number) => md.slice(md.indexOf(`#${n} `), md.indexOf(`#${n + 1} `) > 0 ? md.indexOf(`#${n + 1} `) : md.length);
  const short = git(repo, "rev-parse", "HEAD").slice(0, 9);
  expect(under(1)).toContain("    signal: closed on a check never seen failing\n");
  expect(under(2)).toContain(`    signal: failed, then passed at ${short} with nothing changed in the tree\n`);
  expect(under(2)).not.toContain("never seen failing");
  for (const n of [3, 4, 5]) expect(under(n)).not.toContain("signal:");
}, 60000);
