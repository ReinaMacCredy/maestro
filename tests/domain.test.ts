import { test, expect } from "bun:test";
import { existsSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fixture, run, git, ok, spawnArgs } from "./helpers.ts";

function scenario() {
  const { repo, home } = fixture();
  const cli = (...args: string[]) => run(args, repo, home);
  const commit = (msg: string) => {
    git(repo, "add", ".");
    git(repo, "commit", "-qm", msg);
    return git(repo, "rev-parse", "HEAD");
  };
  const input = (kind: string, id: string, data: object, save = true) => {
    const s = spawnArgs(["record", "payments", kind, id, "--stdin", ...(save ? ["--save"] : [])], repo, home);
    const p = Bun.spawnSync(s.cmd, { cwd: s.cwd, env: s.env, stdin: Buffer.from(JSON.stringify(data)) });
    return { code: p.exitCode!, out: p.stdout.toString(), err: p.stderr.toString() };
  };
  const read = (...args: string[]) => JSON.parse(ok(cli("project", "payments", "--json", ...args)));
  // the handoffs of d7 that the page offers
  const packets = (at: string, trusted: string) => {
    const page = ok(cli("project", "payments", "--at", at, "--trusted", trusted, "--html"));
    const records = JSON.parse(page.match(/^const records=(.*);$/m)![1]!);
    return records.filter((r: any) => r.id === "d7" && r.packet).map((r: any) => r.packet);
  };
  return { cli, commit, input, read, repo, home, packets };
}
const protection = {
  title: "Prevent duplicates",
  body: "The service must prevent double charges.",
  rationale: "Clients share a gateway.",
  key: "dedup",
  mode: "must",
  sources: ["service.ts"],
};

test("project records round trip across all knowledge kinds with no tracker, no implicit approval, and no overwrite", () => {
  const { repo, home, read, input, cli, commit } = scenario();
  writeFileSync(join(repo, "service.ts"), "export const limit = 30");
  expect(ok(input("rule", "d7", protection, false))).toContain("Clients share");
  expect(existsSync(join(repo, "maestro"))).toBe(false);
  const file = ok(input("rule", "d7", protection));
  expect(readFileSync(file, "utf8")).toContain("The service must");
  expect(ok(input("rule", "d7", protection))).toBe(file);
  expect(input("rule", "d7", { ...protection, body: "changed" }).code).toBe(1);
  for (const k of ["principle", "goal", "decision", "architecture", "spec", "plan", "rationale"])
    ok(input(k, k, { title: k, body: "Why this exists", links: ["d7"] }));
  expect(read().knowledge).toHaveLength(8);
  expect(read().knowledge.every((x: any) => x.status === "proposed")).toBe(true);
  const a = commit("Adopt service protection");
  expect(read("--at", a, "--trusted", a).knowledge.every((x: any) => x.status === "accepted")).toBe(true);
  expect(ok(cli("why", "service.ts", "--json"))).toContain("Clients share");
  expect(ok(cli("project"))).toContain("payments");
  for (const words of ["double charges retry", "gateway-clients", "duplicate charges?"]) {
    const found = ok(cli("why", words));
    expect(found).toContain("payments/d7");
    expect(ok(cli("verify", words))).toContain("payments/d7");
    expect(found.includes("No project record has every word")).toBe(words.startsWith("double"));
  }
  expect(ok(cli("why", "charge logo colors today"))).toContain("No matching sources.");
  expect(existsSync(join(home, "maestro"))).toBe(false);
  expect(existsSync(join(repo, ".maestro"))).toBe(false);
  expect(input("rule", "../oops", protection).code).toBe(2);
  for (const [data, reason] of [
    [{ ...protection, mode: "should" }, "mode must be may, must, must-not or context"],
    [{ ...protection, reason: "x" }, 'unknown field "reason"'],
    [{ title: "x" }, "body must be"],
    [{ ...protection, sources: "service.ts" }, "sources must be a list"],
  ] as const)
    expect(input("rule", "d8", data).err).toContain(reason);
  expect(input("note", "d8", protection).err).toContain("kind must be one of principle");
  expect(input("observation", "d8", { title: "x", body: "y", test: "t" }).err).toContain("an observation needs");
  if (process.platform !== "win32") {
    const x = scenario();
    symlinkSync(x.home, join(x.repo, "maestro"));
    expect(x.input("rule", "d7", protection).code).toBe(1);
    expect(existsSync(join(x.home, "payments"))).toBe(false);
  }
}, 30000);

test("scoped history preserves independent obligations, conflicts, draft and private handoff boundaries", () => {
  const { read, input, commit, cli, repo, packets } = scenario();
  writeFileSync(join(repo, "service.ts"), "v1");
  ok(input("rule", "d7", protection));
  const a = commit("Start payments");
  ok(
    input("decision", "d12", {
      title: "Mobile",
      body: "Mobile may coordinate",
      key: "coord",
      mode: "may",
      platform: "mobile",
      links: ["d7"],
    }),
  );
  const b = commit("Mobile permission");
  ok(input("plan", "p3", { title: "Future", body: "PRIVATE-PROPOSAL", platform: "web" }));
  const m = read("--trusted", b, "--platform", "mobile");
  expect(m.knowledge.map((x: any) => x.id)).toEqual(["d12", "d7"]);
  expect(m.knowledge[0].mode).toBe("may");
  expect(JSON.stringify(read("--at", a))).not.toContain("Mobile may");
  expect(cli("project", "payments", "--at", a, "--trusted", b).code).toBe(1);
  const packet = JSON.stringify(packets(b, b));
  expect(packet).toContain("limitations");
  for (const needle of ["Mobile", "d12", "PRIVATE-PROPOSAL", "service.ts"]) expect(packet).not.toContain(needle);
  ok(input("rule", "other", { ...protection, body: "Delegate to clients.", platform: "mobile" }));
  const c = commit("Disagree on mobile");
  expect(read("--trusted", c, "--platform", "mobile").knowledge.find((x: any) => x.id === "d7").status).toBe("conflict");
  expect(read("--trusted", c, "--platform", "web").knowledge.find((x: any) => x.id === "d7").status).toBe("accepted");
  ok(input("rule", "replacement", { ...protection, platform: "mobile", replaces: ["d7", "other"] }));
  const d = commit("Resolve on mobile only");
  expect(packets(d, d)).toEqual([]);
  expect(read("--trusted", d, "--platform", "mobile").knowledge.find((x: any) => x.id === "d7").status).toBe("superseded");
  expect(read("--trusted", d, "--platform", "web").knowledge.find((x: any) => x.id === "d7").status).toBe("accepted");
}, 30000);

test("Lean maps behavior, Fast compares like runs, Robust retains counterexamples, Learn preserves decisions", () => {
  const { input, read, commit, repo, cli } = scenario();
  writeFileSync(join(repo, "service.ts"), "v1");
  ok(input("rule", "d7", protection));
  ok(input("goal", "g2", { title: "Latency", body: "Bound waiting time" }));
  const a = commit("Baseline");
  const run = {
    title: "Replay",
    body: "One web replay",
    links: ["d7"],
    test: "repeat",
    platform: "web",
    runner: "mac",
    commit: a,
    count: 1,
    outcome: "fail",
    elapsedMs: 710,
    firstFailureMs: 500,
    source: "CI/184",
    condition: "warm",
  };
  ok(input("observation", "before", run));
  ok(input("observation", "after", { ...run, elapsedMs: 700, firstFailureMs: 200 }));
  expect(input("observation", "setup", { ...run, outcome: "setup_error", count: 0, runner: "other" }).code).toBe(2);
  ok(input("observation", "setup", { ...run, firstFailureMs: undefined, outcome: "setup_error", count: 0, runner: "other" }));
  ok(
    input("experiment", "learn", {
      title: "Ordering",
      body: "Keep the regression check",
      links: ["before", "after"],
      hypothesis: "Earlier feedback",
      revisit: "When the runner changes",
    }),
  );
  const v = read("--platform", "web").verification;
  expect(v.lean.find((x: any) => x.id === "d7").tests).toEqual(["repeat"]);
  expect(v.lean.find((x: any) => x.id === "g2").tests).toEqual([]);
  expect(v.fast[0].firstFailureMs).toBe(-300);
  expect(v.fast[0].elapsedMs).toBe(-10);
  expect(v.robust.map((x: any) => x.outcome).sort()).toEqual(["fail", "fail", "setup_error"]);
  expect(v.learn[0].revisit).toContain("runner");
  expect(ok(cli("verify", "payments", "--platform", "web"))).toContain("Keep the regression check");
  const html = ok(cli("project", "payments", "--html"));
  for (const label of ["Knowledge", "Verification", "History", "Preview handoff", "Review diff", "Lean", "Fast", "Robust", "Learn"])
    expect(html).toContain(label);
  const b = commit("Keep results");
  expect(read("--at", b).verification.robust[0].applicability).toBe("historical");
}, 30000);

test("working sources and revision history use actual inputs, not just HEAD", () => {
  const { repo, cli, commit, input } = scenario();
  writeFileSync(join(repo, "service.ts"), "retry old");
  ok(input("rule", "d7", protection));
  const a = commit("Protect payments");
  writeFileSync(join(repo, "service.ts"), "retry revised");
  expect(ok(cli("why", "retry"))).toContain("retry revised");
  expect(ok(cli("why", "retry", "--at", a))).not.toContain("retry revised");
  const b = commit("Tune retries");
  const view = JSON.parse(ok(cli("project", "payments", "--at", b, "--json")));
  expect(view.history.some((e: any) => e.commit === a)).toBe(true);
  expect(view.sources.some((s: any) => s.excerpt.includes("retry revised"))).toBe(true);
}, 30000);

test("legacy drift and damaged logs remain readable without appending to a torn line", () => {
  const { repo, cli, read } = scenario();
  ok(cli("new", "tracker", "Payments", "--topic", "payments"));
  ok(cli("item", "add", "Refund", "--topic", "payments"));
  const dir = join(repo, ".maestro", "topic", "payments");
  const log = join(dir, "tracker.log");
  const raw = readFileSync(log, "utf8") + '{"op":"item';
  writeFileSync(log, raw);
  expect(cli("item", "note", "1", "new", "--topic", "payments").code).toBe(1);
  expect(readFileSync(log, "utf8")).toBe(raw);
  writeFileSync(join(dir, "tracker.md"), "private marker");
  const result = JSON.stringify(read("--topic", "payments"));
  expect(result).toContain("tracker.md differs");
  expect(result).not.toContain("private marker");
  expect(result).toContain("incomplete");
});

test("project landing shows existing documentation and referenced code", () => {
  const { repo, cli, input, commit } = scenario();
  writeFileSync(join(repo, "README.md"), "Project guide");
  writeFileSync(join(repo, "service.ts"), "original implementation");
  commit("docs");
  expect(ok(cli("project"))).toContain("Project guide");
  ok(input("rule", "d7", protection));
  expect(ok(cli("project"))).toContain("original implementation");
});

test("a candidate cannot remove an approved obligation by revising or deleting its file", () => {
  const { repo, input, commit, read, cli, packets } = scenario();
  ok(input("rule", "d7", protection));
  const a = commit("Approve obligation");
  const path = join(repo, "maestro/payments/d7.md");
  writeFileSync(path, readFileSync(path, "utf8").replace(protection.body, "Clients may skip protection."));
  const b = commit("Propose weaker rule");
  const facts = read("--at", b, "--trusted", a).knowledge;
  expect(facts.find((f: any) => f.status === "accepted")?.body).toBe(protection.body);
  expect(facts.find((f: any) => f.status === "proposed")?.body).toContain("skip");
  expect(packets(b, a)).toEqual([]);
  git(repo, "mv", "maestro/payments/d7.md", "archived.md");
  const c = commit("Move rule");
  expect(read("--at", c, "--trusted", a).knowledge[0].body).toBe(protection.body);
  expect(ok(cli("why", "d7", "--trusted", a))).toContain("reviewed base");
}, 30000);

test("all-platform review reports missing common links once, even without platform-specific records", () => {
  const { input, read } = scenario();
  ok(input("decision", "retry", { title: "Retry", body: "Retry once", links: ["missing"] }));
  const warnings = () => read().limits.filter((l: string) => l.startsWith("Unresolved link from payments/retry"));
  expect(warnings()).toHaveLength(1);
  for (const platform of ["web", "mobile"]) {
    ok(input("goal", platform, { title: platform, body: "Keep retry behavior", platform }));
  }
  expect(warnings()).toHaveLength(1);
});
