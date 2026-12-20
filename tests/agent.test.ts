import { expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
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
