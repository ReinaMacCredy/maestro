import { test, expect } from "bun:test";
import { existsSync, mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, initRepo, run, ok, read, logLines, git, spawnArgs, PRINT_CWD } from "./helpers.ts";

test("a linked worktree resolves to the main checkout's store, and check runs in the worktree", () => {
  const { home, repo } = fixture();
  git(repo, "worktree", "add", "-q", join(repo, ".maestro", "worktree", "next"), "-b", "next");
  const wt = realpathSync(join(repo, ".maestro", "worktree", "next"));
  writeFileSync(join(wt, "b.txt"), "b");
  git(wt, "add", "b.txt");
  git(wt, "commit", "-q", "-m", "on next");

  const path = ok(run(["new", "tracker", "wt work", "--topic", "wt"], wt, home));
  expect(path).toBe(join(repo, ".maestro", "topic", "wt", "tracker.md"));
  expect(existsSync(join(wt, ".maestro"))).toBe(false);
  expect(read(join(home, "maestro", "stores")).trim()).toBe(repo);
  ok(run(["item", "add", "x", "--topic", "wt"], wt, home));

  const r = run(["check", "1", PRINT_CWD, "--topic", "wt"], wt, home);
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe(wt);
  const check = logLines(join(repo, ".maestro", "topic", "wt", "tracker.log")).find((l) => l.op === "check");
  expect(check!.commit).toBe(git(wt, "rev-parse", "HEAD"));
  expect(check!.commit).not.toBe(git(repo, "rev-parse", "HEAD"));
  ok(run(["item", "state", "1", "done", "--topic", "wt"], wt, home));
  expect(run(["item", "state", "1", "open", "--topic", "wt"], repo, home).code).toBe(0);
  expect(run(["item", "state", "1", "done", "--topic", "wt"], repo, home).code).toBe(1);
}, 30000);

test("N concurrent item add processes get N distinct numbers", async () => {
  const { home, repo } = fixture();
  ok(run(["new", "tracker", "race", "--topic", "race"], repo, home));
  const N = 16;
  const procs = Array.from({ length: N }, (_, i) => {
    const s = spawnArgs(["item", "add", `item ${i}`, "--topic", "race"], repo, home);
    return Bun.spawn(s.cmd, { cwd: s.cwd, env: s.env, stdout: "pipe", stderr: "pipe" });
  });
  const outs = await Promise.all(procs.map(async (p) => ({ code: await p.exited, out: (await new Response(p.stdout).text()).trim() })));
  expect(outs.every((o) => o.code === 0)).toBe(true);
  const numbers = outs.map((o) => Number(o.out)).sort((a, b) => a - b);
  expect(numbers).toEqual(Array.from({ length: N }, (_, i) => i + 1));
  const dir = join(repo, ".maestro", "topic", "race");
  expect(logLines(join(dir, "tracker.log")).filter((l) => l.op === "item.add").length).toBe(N);
  const md = read(join(dir, "tracker.md"));
  for (let n = 1; n <= N; n++) expect(md).toContain(`#${n} open`);
  expect(existsSync(join(dir, ".tracker.lock"))).toBe(false);
}, 60000);

test("queue reads every listed store plus the home store, and drops a store that is gone", () => {
  const { root, home, repo } = fixture();
  const other = initRepo(join(root, "other"));
  const outside = join(root, "outside");
  mkdirSync(outside);

  ok(run(["new", "decision", "pick a layout", "--topic", "ui"], repo, home));
  ok(run(["new", "prototype", "faux tabs", "--topic", "tabs"], other, home));
  ok(run(["new", "ref", "PC access", "--topic", "machine"], repo, home));
  ok(run(["new", "report", "home note", "--topic", "misc"], outside, home));
  expect(existsSync(join(home, "maestro", "topic", "machine"))).toBe(true);
  expect(existsSync(join(repo, ".maestro", "topic", "machine"))).toBe(false);
  expect(read(join(home, "maestro", "stores")).trim().split("\n")).toEqual([repo, other]);

  const q = ok(run(["queue"], outside, home)).split("\n");
  expect(q[0]).toMatch(/^waiting on Reina, computed \d{4}-.*, 3 stores$/);
  expect(q.some((l) => l.startsWith("decide ") && l.includes("pick a layout") && l.endsWith("  repo"))).toBe(true);
  expect(q.some((l) => l.startsWith("try ") && l.includes("faux tabs") && l.endsWith("  other"))).toBe(true);
  expect(q.some((l) => l.startsWith("read ") && l.includes("home note") && l.endsWith("  home"))).toBe(true);
  expect(q.some((l) => l.includes("PC access"))).toBe(false);

  renameSync(other, join(root, "moved"));
  const q2 = ok(run(["queue"], outside, home));
  expect(q2).toContain(", 2 stores");
  expect(q2).not.toContain("faux tabs");
  expect(read(join(home, "maestro", "stores")).trim()).toBe(repo);
}, 30000);
