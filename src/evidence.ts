import { Fail } from "./store.ts";

type RecordValue = Record<string, unknown>;
function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export type Assessment = {
  exit: number;
  reason: string;
  cases: { test: string; result: string; sources: string[] }[];
  excluded: { index: number; reason: string }[];
};

export async function assess(
  target: string,
  platform: string,
  commit: string,
  id: string,
  stdin: boolean,
  policy: string | undefined,
  d: unknown,
): Promise<Assessment> {
  const cases: Assessment["cases"] = [];
  const excluded: Assessment["excluded"] = [];
  const result = (exit: number, reason: string) => ({ exit, reason, cases, excluded });
  if (!policy) return result(3, "definition_missing");
  const invalid = () => new Fail("invalid evidence packet", "supply JSON with runs on stdin", 2);
  let packet: unknown = { runs: [] };
  try {
    if (stdin) packet = JSON.parse(await Bun.stdin.text());
  } catch {
    throw invalid();
  }
  if (!record(packet) || !Array.isArray(packet.runs)) throw invalid();
  if (
    !record(d) ||
    d.id !== id ||
    d.target !== target ||
    d.platform !== platform ||
    typeof d.runner !== "string" ||
    !d.runner.trim() ||
    !Array.isArray(d.cases) ||
    !d.cases.length ||
    !d.cases.every((t) => typeof t === "string" && t.trim()) ||
    new Set(d.cases).size !== d.cases.length
  )
    return result(3, "definition_missing");

  const outcomes = new Map<string, Map<string, string[]>>();
  for (const test of d.cases) outcomes.set(test, new Map());
  for (const [index, r] of packet.runs.entries()) {
    if (!record(r)) throw invalid();
    const mismatch = Object.entries({ target, platform, commit, id, policy, runner: d.runner }).find(([k, v]) => r[k] !== v);
    const observed = typeof r.test === "string" ? outcomes.get(r.test) : undefined;
    if (
      mismatch ||
      !observed ||
      !Number.isSafeInteger(r.count) ||
      Number(r.count) < 1 ||
      typeof r.source !== "string" ||
      !r.source.trim() ||
      (r.outcome !== "pass" && r.outcome !== "fail")
    ) {
      excluded.push({
        index,
        reason: mismatch?.[0] ?? (!observed ? "test" : r.outcome === "setup_error" ? "setup_error" : "no_observation"),
      });
      continue;
    }
    const sources = observed.get(r.outcome) ?? [];
    sources.push(r.source);
    observed.set(r.outcome, sources);
  }
  for (const [test, seen] of outcomes) {
    const status = seen.size > 1 ? "conflict" : seen.has("fail") ? "fail" : seen.has("pass") ? "pass" : "missing";
    cases.push({ test, result: status, sources: [...seen.values()].flat() });
  }
  if (cases.some((c) => c.result === "fail")) return result(4, "requirement_failed");
  if (cases.some((c) => c.result === "conflict")) return result(3, "evidence_conflict");
  if (cases.some((c) => c.result === "missing")) return result(3, "applicable_evidence_missing");
  return result(0, "passed");
}
