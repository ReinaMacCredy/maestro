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
  for (const word of ["6", "First", "Task 2", "Task 3", "Task 5", "item state", "done", "dropped"]) expect(r.err).toContain(word);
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
});

test("generated tracker warns about overwrites below the title", () => {
  expect(read(setup().tracker)).toMatch(/# Trial\nGenerated from tracker.log.*overwritten.*maestro item, rule and check/);
});
