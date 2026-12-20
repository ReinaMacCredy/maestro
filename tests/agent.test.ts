import { expect, test } from "bun:test";
import { existsSync, symlinkSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, run, ok, read, idOf, logLines, FAIL_3 } from "./helpers.ts";

function setup() {
  const { repo, home } = fixture();
  const cli = (...args: string[]) => run(args, repo, home);
  const tracker = ok(cli("new", "tracker", "Trial", "--topic", "t"));
  const dir = dirname(tracker);
  const log = join(dir, "tracker.log");
  const topic = (...args: string[]) => cli(...args, "--topic", "t");
  expect(ok(topic("item", "add", "First"))).toBe("1");
  return { cli, topic, tracker, dir, log, repo, home };
}

test("surplus words fail before a command runs or writes", () => {
  const { cli, topic, log } = setup();
  const file = ok(topic("new", "brief", "Keep"));
  const id = idOf(file);
  const before = read(log);
  for (const args of [["check", "1", "echo", "oops"], ["item", "add", "fix", "it"], ["item", "note", "1", "a", "b"], ["item", "state", "1", "doing", "more"], ["rule", "a", "b"]]) {
    const r = topic(...args);
    expect(r.code).toBe(2);
    expect(r.err).toContain("maestro " + args[0]);
  }
  for (const args of [["done", id, id, "--nothing"], ["show", "t", "b"], ["promote", id, "b"], ["refresh", id, "a", "b"], ["queue", "a"], ["sweep", "t", "b"], ["overview", "a"], ["help", "a"]])
    expect(cli(...args).code).toBe(2);
  expect(read(log)).toBe(before);
  expect(existsSync(file)).toBe(true);
});

test("check records pipeline failures and warns only for a real pipeline without bash", () => {
  const { topic, log, repo, home } = setup();
  const win = process.platform === "win32";
  const command = win ? 'bun -e "process.exit(3)" | bun --version' : "false | tail -5";
  const r = topic("check", "1", command);
  if (!win && Bun.which("bash")) {
    expect(r.code).toBe(1);
    expect(logLines(log).at(-1)!.exit).toBe(1);
    expect(r.err).not.toContain("last command");
  } else expect(r.err).toContain("last command");
  if (!win) {
    for (const tool of ["sh", "git", "bun"]) symlinkSync(Bun.which(tool)!, join(home, tool));
    const check = (cmd: string) => run(["check", "1", cmd, "--topic", "t"], repo, home, { PATH: home });
    expect(check("false | true").err.match(/last command/g)).toHaveLength(1);
    expect(ok(check('echo "|" || echo foo'))).toBe("|");
    expect(check("echo '|' || echo foo").err).not.toContain("last command");
  }
});

test("close protects unfinished work and every live ephemeral artifact", () => {
  const { topic, cli, log, tracker } = setup();
  const close = () => cli("done", "t", "--close", "--nothing");
  for (let n = 2; n <= 6; n++) ok(topic("item", "add", "Task " + n));
  ok(topic("item", "state", "2", "doing"));
  ok(topic("item", "state", "3", "waiting"));
  const before = read(log);
  const r = close();
  expect(r.code).toBe(1);
  for (const word of ["6", "First", "Task 2", "Task 3", "Task 5", "item state", "done", "--statement", "dropped"]) expect(r.err).toContain(word);
  expect(r.err).not.toContain("Task 6");
  expect(read(log)).toBe(before);
  for (let n = 1; n <= 6; n++) ok(topic("item", "state", String(n), "dropped"));
  const file = ok(topic("new", "report", "Pending"));
  writeFileSync(file, read(file).replace("status: waiting", "status: ready"));
  expect(close().code).toBe(1);
  expect(existsSync(file) && existsSync(tracker)).toBe(true);
}, 30000);

test("owner consent is required case-insensitively and recorded verbatim", () => {
  const { cli, topic, log } = setup();
  const file = ok(topic("new", "report", "Review", "--reader", "REINA"));
  const id = idOf(file);
  const before = read(log);
  for (const flags of [[], ["--said", " "]]) {
    const r = cli("done", id, "--nothing", ...flags);
    expect(r.code).toBe(1);
    expect(r.err).toContain("ask Reina");
    expect(read(log)).toBe(before);
    expect(existsSync(file)).toBe(true);
  }
  ok(cli("done", id, "--nothing", "--said", "read it"));
  expect(logLines(log).at(-1)).toMatchObject({ op: "artifact.done", said: "read it" });
  expect(ok(cli("show", "t", "--log"))).toContain('said "read it"');
});

test("generated tracker warns about overwrites below the title", () => {
  expect(read(setup().tracker)).toMatch(/# Trial\nGenerated from tracker.log.*overwritten.*maestro item, rule and check/);
});

test("show lists the newest plain entries and counts the rest", () => {
  const { dir, cli } = setup();
  const loose = join(dir, "..", "loose");
  mkdirSync(loose);
  for (let n = 1; n <= 21; n++) {
    const file = join(loose, n + ".txt");
    writeFileSync(file, "abc");
    utimesSync(file, 100000000 + n, 100000000 + n);
  }
  const shown = ok(cli("show", "loose"));
  expect(shown).toContain("21 entries without a maestro header");
  expect(shown.split("\n")[2]).toMatch(/21.txt.*1973.*3 B/);
  expect(shown).not.toMatch(/^1\.txt/m);
  expect(shown).toEndWith("1 more");
});

test("tracker lists live artifact fields and points to loose files", () => {
  const { dir, cli, topic } = setup();
  const id = idOf(ok(topic("new", "report", "Findings")));
  writeFileSync(join(dir, "plain"), "x");
  const shown = ok(cli("show", "t"));
  expect(shown).toContain(id + "  report  waiting  Reina  Findings");
  expect(shown).toContain("1 entry without a maestro header: maestro sweep t");
});

test("topic names rank first across open and closed folders with a five-hit cap", () => {
  const { cli, dir } = setup();
  for (let n = 1; n <= 6; n++) {
    const folder = join(dir, "..", "red-blue-" + n);
    mkdirSync(folder);
    utimesSync(folder, n, n);
  }
  ok(cli("new", "tracker", "Trial", "--topic", "blue-red"));
  ok(cli("done", "blue-red", "--close", "--nothing"));
  const hits = ok(cli("search", "blue", "red")).split("\n");
  expect(hits[0]).toContain("blue-red  tracker, 0 artifacts, 0 files");
  expect(hits[0]).toEndWith(join("old", "blue-red"));
  expect(hits[1]).toContain("red-blue-6");
  expect(hits[4]).toContain("red-blue-3");
  expect(hits.join("\n")).not.toContain("red-blue-2");
  expect(ok(cli("search", "red-blue-6"))).toContain("no tracker");
  expect(ok(cli("search", "red", "--limit", "1"))).toContain("more hits; add words or --limit");
});

test("queue includes ready status while sweep still counts it", () => {
  const { topic, cli } = setup();
  const path = ok(topic("new", "report", "Review", "--reader", "lead"));
  writeFileSync(path, read(path).replace("status: waiting", "status: ready"));
  expect(ok(cli("queue", "--reader", "lead"))).toContain(idOf(path) + "  Review  repo  ready");
  expect(ok(cli("sweep", "t"))).toContain("1 not waited on");
});

test("compact tracker file keeps full latest notes and points to history", () => {
  const { topic, tracker, log } = setup();
  const long = "z".repeat(240);
  ok(topic("item", "note", "1", long));
  const page = read(tracker);
  expect(page).not.toContain("## Log");
  expect(page).toContain(long);
  expect(page.trim()).toEndWith(logLines(log).length + " log lines: maestro show t --log");
});

test("tracker views replay the log, show one item in full or expand all items", () => {
  const { cli, topic, tracker } = setup();
  const id = idOf(tracker);
  const long = "x".repeat(230);
  ok(topic("item", "note", "1", "before"));
  ok(topic("item", "note", "1", long));
  ok(topic("item", "state", "1", "waiting", "--ask", "Ready?"));
  expect(topic("check", "1", FAIL_3).code).toBe(1);
  ok(topic("item", "add", "Second"));
  ok(topic("item", "state", "2", "done", "--statement", "verified"));
  ok(topic("new", "brief", "Linked", "--for", "1"));
  ok(topic("new", "report", "Other", "--for", "2"));
  writeFileSync(tracker, read(tracker) + "\n## Log\nstale");
  const short = ok(cli("show", "t"));
  expect(ok(cli("show", id))).toBe(short);
  for (const text of ["# Trial", "Ready?", "exit 3", "Linked", "Other", "1 done", "x".repeat(200) + "…", "maestro show t --log"]) expect(short).toContain(text);
  for (const text of ["stale", "before", long, "Second"]) expect(short).not.toContain(text);
  const one = ok(cli("show", "t", "1"));
  expect(one).toMatch(/\d{4}-\d\d-\d\d.*before/);
  for (const text of [long, "Ready?", "failing here", "Linked"]) expect(one).toContain(text);
  expect(one).not.toContain("Other");
  expect(ok(cli("show", "t", "2"))).toContain("verified");
  const all = ok(cli("show", "t", "--all"));
  expect(all).toContain(long);
  expect(all).toContain("Second");
  const history = ok(cli("show", "t", "--log"));
  expect(history).toContain("before");
  expect(history.indexOf(long)).toBeLessThan(history.indexOf("before"));
});

test("search finds superseded notes before and after close", () => {
  const { topic, cli, tracker } = setup();
  ok(topic("item", "note", "1", "lost quokka"));
  ok(topic("item", "note", "1", "latest lost quokka " + "q".repeat(150)));
  ok(topic("item", "note", "1", "replaced"));
  ok(topic("item", "state", "1", "dropped"));
  expect(read(tracker)).not.toContain("quokka");
  const current = () => {
    const match = ok(cli("search", "replaced"));
    expect(match.split("\n")).toHaveLength(1);
    expect(match).toEndWith("tracker.md");
  };
  current();
  const hit = ok(cli("search", "lost quokka"));
  expect(hit).toContain("latest lost quokka");
  expect(hit.split("  ")[2]).toHaveLength(120);
  expect(hit).toEndWith("maestro show t --log");
  expect(ok(cli("search", "lost replaced"))).toContain("tracker history");
  ok(cli("done", "t", "--close", "--nothing"));
  current();
  const closed = ok(cli("search", "lost quokka"));
  expect(closed).toContain("latest lost quokka");
  expect(closed).toEndWith(join("old", "t", "tracker.log"));
});

test("show counts file-only topics and --all lists them", () => {
  const { dir, cli } = setup();
  const loose = join(dir, "..", "plain");
  mkdirSync(loose);
  writeFileSync(join(loose, "a"), "x");
  const shown = ok(cli("show"));
  expect(shown).not.toContain("plain");
  expect(shown).toEndWith("1 more topics hold only files: maestro show --all");
  expect(ok(cli("show", "--all"))).toContain("plain");
});

test("sweep bounds topics and entries by size and totals the rest", () => {
  const { dir, cli } = setup();
  for (let n = 1; n <= 22; n++) {
    const folder = join(dir, "..", "plain-" + n);
    mkdirSync(folder);
    writeFileSync(join(folder, "a"), "x".repeat(n));
    writeFileSync(join(dir, "file-" + n), "x".repeat(n));
  }
  const shown = ok(cli("sweep"));
  expect(shown.split("\n")[2]).toStartWith("plain-22 ");
  expect(shown).toEndWith("3 more topics, 6 B total: maestro sweep --limit 23");
  expect(ok(cli("sweep", "--all"))).toContain("18 more topics");
  expect(ok(cli("sweep", "--all", "--limit", "7"))).toContain("16 more topics");
  const entries = ok(cli("sweep", "t"));
  expect(entries.split("\n")[2]).toStartWith("file-22 ");
  expect(entries).toEndWith("2 more entries, 3 B total: maestro sweep t --limit 22");
  expect(ok(cli("sweep", "t", "--limit", "22"))).toMatch(/^file-1 +/m);
  expect(cli("sweep", "--limit", "0").code).toBe(2);
});

test("item note and state print one confirmation line with a bounded title", () => {
  const { topic } = setup();
  expect(ok(topic("rule", "Keep it"))).toBe("R1");
  expect(ok(topic("item", "add", "a\nb" + "x".repeat(90)))).toBe("2");
  expect(ok(topic("item", "state", "1", "doing"))).toBe("#1 doing First");
  expect(ok(topic("item", "note", "1", "progress"))).toBe("#1 doing First");
  expect(ok(topic("item", "note", "2", "progress"))).toBe("#2 open a b" + "x".repeat(77));
});
