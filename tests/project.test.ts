import { test, expect } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, git, ok, run, spawnArgs, FAIL_3, PASS } from "./helpers.ts";

function project() {
  const { repo, home } = fixture();
  const commit = (message: string) => {
    git(repo, "add", ".");
    git(repo, "commit", "-qm", message);
    return git(repo, "rev-parse", "HEAD");
  };
  writeFileSync(join(repo, "D7.md"), "# Retry\nThe service prevents duplicate charges.\nSeveral clients share it.\n");
  writeFileSync(join(repo, "retry.test.ts"), "// retry protects both clients\n");
  const a = commit("Keep retry protection in the service");
  git(repo, "mv", "D7.md", "policy.md");
  writeFileSync(join(repo, "D12.md"), "# Retry\nMobile may coordinate retry.\n<script>alert(1)</script>\n");
  const b = commit("Allow mobile retry");
  return { repo, home, a, b, cli: (...args: string[]) => run(args, repo, home) };
}

test("why reads a pinned revision in both directions without a store or future sources", () => {
  const { cli, a, b, repo, home } = project();
  writeFileSync(join(repo, "D12.md"), "private draft");
  const old = ok(cli("why", "retry", "--at", a, "--json"));
  for (const text of [a, "D7.md", "Several clients", "retry.test.ts", "Keep retry protection"]) expect(old).toContain(text);
  for (const text of ["D12", "mobile", "policy.md", "private draft"]) expect(old).not.toContain(text);
  const now = ok(cli("why", "retry", "--at", "HEAD"));
  for (const text of [b, "policy.md", "Mobile may", "retry.test.ts"]) expect(now).toContain(text);
  expect(now).not.toContain("private draft");
  expect(ok(cli("why", "missing"))).toContain("No matching");
  expect(cli("why", "retry", "--at=--all").code).toBe(1);
  expect(cli("why", "retry", "--home").code).toBe(2);
  expect(cli("why", "retry", "extra").code).toBe(2);
  expect(existsSync(join(home, "maestro"))).toBe(false);
  expect(existsSync(join(repo, ".maestro"))).toBe(false);
  expect(run(["why", "retry"], home, home).code).toBe(1);
}, 30000);

test("topic evidence preserves failures after closure, redacts output and leaves broken records and registry untouched", () => {
  const { cli, repo, home } = project();
  const dir = dirname(ok(cli("new", "tracker", "Retry", "--topic", "pay", "--goal", "Keep charges unique")));
  const topic = (...args: string[]) => cli(...args, "--topic", "pay");
  ok(topic("item", "add", "Retry"));
  ok(topic("rule", "Never charge twice"));
  ok(topic("check", "1", PASS));
  ok(topic("item", "state", "1", "done"));
  expect(topic("check", "1", FAIL_3).code).toBe(1);
  const file = join(dir, "tracker.log");
  const before = readFileSync(file, "utf8") + '{"op":';
  writeFileSync(file, before);
  writeFileSync(join(dir, "note.md"), "retry from local investigation");
  mkdirSync(join(dir, "scratch"));
  writeFileSync(join(dir, "scratch", "note.md"), "retry hidden");
  const registry = join(home, "maestro", "stores");
  writeFileSync(registry, "offline-volume\n");
  const result = ok(topic("verify", "retry", "--json"));
  expect(JSON.parse(result).checks.map((x: { exit: number }) => x.exit)).toEqual([0, 3]);
  for (const t of ["done", "incomplete", "local investigation", "unverified", "Never charge twice", "Keep charges unique"])
    expect(result).toContain(t);
  for (const t of ["failing here", "retry hidden"]) expect(result).not.toContain(t);
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(readFileSync(registry, "utf8")).toBe("offline-volume\n");
  expect(topic("why", "retry", "--at", "HEAD").code).toBe(2);
  expect(cli("why", "retry", "--topic", "../pay").code).toBe(2);
  if (process.platform !== "win32") {
    symlinkSync(home, join(repo, ".maestro", "topic", "escape"));
    expect(cli("why", "retry", "--topic", "escape").code).toBe(1);
  }
}, 30000);

test("why finds decisions kept in any local topic, newest first, without publishing them", () => {
  const { cli, repo, home } = project();
  const dir = dirname(ok(cli("new", "tracker", "Brand", "--topic", "brand")));
  const topic = (...args: string[]) => cli(...args, "--topic", "brand");
  ok(topic("item", "add", "Logo"));
  const log = join(dir, "tracker.log");
  const note = (t: string, text: string) =>
    appendFileSync(log, JSON.stringify({ t: t + "T10:00:00+07:00", by: "x", op: "item.note", n: 1, text }) + "\n");
  note("2026-12-31", "Reina picked mark 04A; it replaces the Cassiopeia logo");
  note("2026-12-26", "Reina picked the Cassiopeia logo");
  mkdirSync(join(repo, ".maestro", "topic", "nav"));
  writeFileSync(
    join(repo, ".maestro", "topic", "nav", "DECISIONS.md"),
    "# Phone\n\n## Sign-in\n- 2026-12-24 One tap on the old device,\n  after the QR scan.\n- 2026-12-24 Unrelated pick.\n\nretry.test.ts keeps the 30 s delay for slow gateways.\n",
  );
  mkdirSync(join(repo, ".maestro", "old", "shipped"), { recursive: true });
  writeFileSync(join(repo, ".maestro", "old", "shipped", "tracker.md"), "Closed with the Orion logo rejected.\n");
  mkdirSync(join(dir, "scratch"));
  writeFileSync(join(dir, "scratch", "note.md"), "logo hidden");

  const logo = ok(cli("why", "brand logo"));
  expect(logo.indexOf("mark 04A")).toBeGreaterThan(-1);
  expect(logo.indexOf("mark 04A")).toBeLessThan(logo.indexOf("Reina picked the Cassiopeia"));
  expect(logo).not.toContain("hidden");
  expect(ok(cli("why", "orion logo"))).toContain("Orion logo rejected");
  const scan = ok(cli("why", "QR sign-in"));
  expect(scan).toContain("One tap on the old device,");
  expect(scan).not.toContain("Unrelated pick");
  const close = ok(cli("why", "desktop QR sign-in scan?"));
  expect(close).toContain("One tap on the old device,");
  expect(close).toContain("closest");
  expect(close).not.toContain("Unrelated pick");
  expect(close).not.toContain("No requirement assessed.");
  expect(ok(cli("why", "missing sign-in elsewhere"))).toContain("No matching sources.");
  mkdirSync(join(repo, "tests"));
  git(repo, "mv", "retry.test.ts", "tests/retry.test.ts");
  git(repo, "commit", "-qm", "Move");
  expect(ok(cli("why", "tests/retry.test.ts"))).toContain("30 s delay");
  const wt = join(repo, ".maestro", "worktree", "other");
  git(repo, "worktree", "add", "--detach", wt, "HEAD");
  expect(ok(run(["why", "brand logo"], wt, home))).toContain("mark 04A");
  for (const flags of [["--at", "HEAD"], ["--html"], ["--draft"]]) expect(ok(cli("why", "brand logo", ...flags))).not.toContain("04A");
  expect(ok(cli("verify", "brand logo"))).not.toContain("04A");
}, 30000);

test("Explorer escapes repository text and a proposed decision never writes a file", () => {
  const { cli, b, repo } = project();
  const html = ok(cli("why", "retry", "--html"));
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>alert(1)");
  expect(html).toContain("<details");
  const draft = ok(cli("why", "retry", "--draft"));
  for (const t of [b, "Proposed", "Rationale", "Verification", "D12.md"]) expect(draft).toContain(t);
  expect(git(repo, "status", "--porcelain")).toBe("");
  expect(cli("why", "retry", "--json", "--html").code).toBe(2);
}, 30000);

test("verify requires independent input, exact scope and observed tests, distinguishing conflict from failure", () => {
  const { repo, home, a, b, cli } = project();
  const args = ["verify", "retry", "--at", "HEAD", "--platform", "web", "--require", "duplicate", "--json"];
  expect(cli(...args).code).toBe(3);
  const definition = { id: "duplicate", target: "retry", platform: "web", runner: "mac", cases: ["repeat"] };
  const pin = (value: unknown) => {
    writeFileSync(join(repo, "definition.json"), JSON.stringify(value));
    return git(repo, "hash-object", "-w", "definition.json");
  };
  const policy = pin(definition);
  const pass = {
    policy,
    id: "duplicate",
    target: "retry",
    platform: "web",
    runner: "mac",
    commit: b,
    test: "repeat",
    count: 1,
    outcome: "pass",
    source: "CI/42",
  };
  const fail = { ...pass, outcome: "fail" };
  const check = (runs: unknown[], trusted: string | null = policy) => {
    const s = spawnArgs([...args, "--stdin", ...(trusted ? ["--policy", trusted] : [])], repo, home);
    const r = Bun.spawnSync(s.cmd, {
      cwd: s.cwd,
      env: s.env,
      stdin: Buffer.from(JSON.stringify({ definition: { ...definition, cases: ["smoke"] }, runs })),
    });
    return [r.exitCode, JSON.parse(r.stdout.toString()).assessment.reason];
  };
  expect(check([pass], null)).toEqual([3, "definition_missing"]);
  expect(check([{ ...pass, policy: a }])).toEqual([3, "applicable_evidence_missing"]);
  expect(check([{ ...pass, test: "smoke" }])).toEqual([3, "applicable_evidence_missing"]);
  expect(check([pass])).toEqual([0, "passed"]);
  expect(check([fail])).toEqual([4, "requirement_failed"]);
  expect(check([fail, pass])).toEqual([3, "evidence_conflict"]);
  for (const change of [
    { commit: a },
    { platform: "mobile" },
    { runner: "other" },
    { count: 0 },
    { outcome: "setup_error" },
    { test: "smoke" },
    { source: "" },
  ])
    expect(check([{ ...pass, ...change }])).toEqual([3, "applicable_evidence_missing"]);
  const two = pin({ ...definition, cases: ["repeat", "missing"] });
  expect(check([{ ...fail, policy: two }], two)).toEqual([4, "requirement_failed"]);
}, 30000);

test("a file query follows references back to rationale and history, with worktrees isolated from HOME", () => {
  const { repo, home, cli } = project();
  writeFileSync(join(repo, "handler.ts"), "export const delay = 30;\n");
  writeFileSync(join(repo, "note.md"), "Keep billing independent. [source](handler.ts)\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Keep billing independent of UI");
  const snapshot = ok(cli("why", "handler.ts"));
  for (const text of ["delay = 30", "note.md", "Keep billing independent of UI"]) expect(snapshot).toContain(text);
  const dir = dirname(ok(cli("new", "tracker", "Payments", "--topic", "pay")));
  writeFileSync(join(dir, "review.md"), "handler.ts from the main topic");
  const wt = join(repo, ".maestro", "worktree", "other");
  git(repo, "worktree", "add", "--detach", wt, "HEAD");
  writeFileSync(join(wt, "handler.ts"), "private change");
  const result = ok(run(["why", "handler.ts", "--topic", "pay"], wt, home));
  expect(result).toContain("from the main topic");
  expect(result).toContain("private change");
  expect(ok(run(["why", "handler.ts", "--at", "HEAD"], wt, home))).not.toContain("private change");
  expect(cli("why", "handler.ts", "--topic", "machine").code).toBe(2);
}, 30000);
