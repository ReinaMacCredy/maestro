import { Fail } from "./store.ts";
import { type Fact, parseRecord, plain, slugOk } from "./records.ts";
import { createHash } from "node:crypto";

export function git(cwd: string, args: string[], noMatch = false): string {
  const r = Bun.spawnSync(["git", "--no-replace-objects", "--no-pager", ...args], {
    cwd,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" },
  });
  if (r.exitCode !== 0 && !(noMatch && r.exitCode === 1 && !r.stderr.length))
    throw new Fail("cannot read project snapshot", "run in a Git checkout with a valid commit and readable files");
  return r.stdout.toString();
}
export const resolveCommit = (root: string, ref: string) =>
  git(root, ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]).trim();
function tracked(root: string, commit: string) {
  const rows = git(root, ["ls-tree", "-rz", commit, "--", "maestro/"]).split("\0");
  const map = new Map<string, string>();
  for (const row of rows) {
    const m = /^100(?:644|755) blob ([a-f0-9]+)\t(maestro\/[a-z0-9-]+\/[a-z0-9-]+\.md)$/.exec(row);
    if (m) map.set(m[2]!, m[1]!);
  }
  return map;
}
export function load(root: string, commit: string, working: boolean, trusted: string | undefined, limits: string[]) {
  const blobs = tracked(root, commit);
  if (
    trusted &&
    (!/^[0-9a-f]+$/.test(trusted) ||
      trusted.length !== commit.length ||
      resolveCommit(root, trusted) !== trusted ||
      git(root, ["merge-base", trusted, commit]).trim() !== trusted)
  )
    throw new Fail("trust must come from the selected history", "pin a full reviewed ancestor commit");
  const approved = trusted ? tracked(root, trusted) : new Map<string, string>();
  const paths = working
    ? new Set(
        git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "maestro/"])
          .split("\0")
          .filter((p) => /^maestro\/[a-z0-9-]+\/[a-z0-9-]+\.md$/.test(p)),
      )
    : blobs.keys();
  const facts: Fact[] = [];
  for (const path of paths) {
    try {
      const blob = blobs.get(path);
      const pinned =
        blob && Number(git(root, ["cat-file", "-s", blob])) <= 1000000 ? git(root, ["cat-file", "blob", blob]) : undefined;
      const raw = working ? plain(root, path) : pinned;
      if (!raw) throw Error();
      const e = parseRecord(path, raw);
      const same = pinned !== undefined && raw.replaceAll("\r\n", "\n") === pinned.replaceAll("\r\n", "\n");
      const version = same ? blob! : "local:" + createHash("sha256").update(raw).digest("hex");
      const status =
        e.kind === "observation"
          ? "reported"
          : e.kind === "experiment"
            ? "experiment"
            : approved.get(path) === version
              ? "accepted"
              : "proposed";
      facts.push({ ...e, path, version, status });
    } catch {
      limits.push("Unreadable or unrecognized record: " + path);
    }
  }
  if (trusted) {
    for (const [path, version] of approved) {
      if (facts.some((f) => f.path === path && f.version === version)) continue;
      try {
        if (Number(git(root, ["cat-file", "-s", version])) > 1000000) throw Error();
        const e = parseRecord(path, git(root, ["cat-file", "blob", version]));
        if (e.kind === "observation" || e.kind === "experiment") continue;
        facts.push({ ...e, path, version, status: "accepted", reviewedBase: trusted });
        limits.push("Changed or missing in candidate. Retaining reviewed base for " + path);
      } catch {
        limits.push("Unreadable reviewed record: " + path);
      }
    }
  }
  return facts.sort((a, b) => a.path.localeCompare(b.path));
}

export function scope(facts: Fact[], platform: string, limits: string[]): Fact[] {
  if (platform === "all") {
    const platforms = [...new Set(facts.map((f) => f.platform).filter((p): p is string => !!p && p !== "all"))];
    const statuses = new Map<string, Set<string>>();
    const warnings: string[] = [];
    for (const p of ["", ...platforms]) {
      for (const f of scope(facts, p, p || !platforms.length ? warnings : [])) {
        const values = statuses.get(f.path + ":" + f.version) ?? new Set<string>();
        values.add(f.status);
        statuses.set(f.path + ":" + f.version, values);
      }
    }
    limits.push(...new Set(warnings));
    return facts.map((f) => {
      const values = statuses.get(f.path + ":" + f.version)!;
      if (values.size === 1) return { ...f, status: [...values][0]! };
      limits.push("Status varies by platform for " + f.path + ". Select --platform before relying on this record.");
      return { ...f, status: "partial" };
    });
  }
  const active = facts
    .filter((f) => !f.platform || f.platform === "all" || f.platform === platform)
    .map((f) => ({ ...f }));
  const id = (f: Fact) => f.domain + "/" + f.id;
  const map = new Map(active.map((f) => [id(f), f]));
  const accepted = active.filter((f) => f.status === "accepted");
  for (const f of accepted) map.set(id(f), f);
  for (const f of active)
    for (const link of [...(f.links ?? []), ...(f.replaces ?? [])]) {
      if (!map.has(f.domain + "/" + link)) limits.push("Unresolved link from " + id(f) + " in this scope");
    }
  const reaches = (a: Fact, b: Fact, seen = new Set<string>()): boolean => {
    if (seen.has(id(a))) return false;
    seen.add(id(a));
    return (a.replaces ?? []).some((key) => {
      const next = map.get(a.domain + "/" + key);
      return next !== undefined && accepted.includes(next) && !!a.key && a.key === next.key && (next === b || reaches(next, b, seen));
    });
  };
  for (const f of accepted) if (reaches(f, f)) f.status = "conflict";
  for (const f of accepted) {
    if (f.status === "conflict") continue;
    for (const g of accepted) {
      if (g.status === "conflict" || !reaches(g, f)) continue;
      f.status = "superseded";
    }
  }
  const current = accepted.filter((f) => f.status === "accepted" && f.key);
  for (const a of current)
    for (const b of current) {
      if (a === b || a.domain !== b.domain || a.key !== b.key) continue;
      if (a.body === b.body && a.mode === b.mode) continue;
      a.status = "conflict";
    }
  return active;
}

export function handoff(f: Fact, commit: string, platform: string) {
  if (f.reviewedBase || f.status !== "accepted") return;
  return {
    commit,
    platform: platform === "all" ? (f.platform ?? "all") : platform,
    excerpt: f.body,
    mode: f.mode ?? "context",
    limitations: [
      "Only this excerpt was selected. Other permissions, obligations, implementation and verification remain undetermined.",
    ],
  };
}

export function review(facts: Fact[], commit: string, dirty: boolean) {
  const knowledge = facts.filter((f) => f.kind !== "observation" && f.kind !== "experiment");
  const robust = facts
    .filter((f) => f.kind === "observation")
    .map((f) => ({
      ...f,
      applicability:
        f.outcome === "setup_error"
          ? "setup error"
          : !f.count || f.outcome === "skipped"
            ? "not run"
            : f.commit !== commit
              ? "historical"
              : dirty
                ? "working tree unverified"
                : "matching commit, reported only",
    }));
  const learn = facts.filter((f) => f.kind === "experiment");
  const lean = knowledge.map((f) => {
    const runs = robust.filter(
      (r) => r.domain === f.domain && r.links?.includes(f.id) && r.count && ["pass", "fail"].includes(r.outcome!),
    );
    return {
      domain: f.domain,
      id: f.id,
      tests: [...new Set(runs.map((r) => r.test!))],
      counterexamples: runs.filter((r) => r.outcome === "fail").map((r) => r.id),
    };
  });
  const fast = learn.flatMap((e) => {
    const [a, b] = e.links?.map((key) => robust.find((r) => r.id === key && r.domain === e.domain)) ?? [];
    if (
      !a ||
      !b ||
      !a.condition ||
      !a.count ||
      !b.count ||
      !["pass", "fail"].includes(a.outcome!) ||
      a.elapsedMs === undefined ||
      b.elapsedMs === undefined ||
      a.commit !== b.commit ||
      a.platform !== b.platform ||
      a.runner !== b.runner ||
      a.test !== b.test ||
      a.count !== b.count ||
      a.condition !== b.condition ||
      a.outcome !== b.outcome
    )
      return [];
    return [
      {
        domain: e.domain,
        id: e.id,
        baseline: a.id,
        candidate: b.id,
        elapsedMs: b.elapsedMs - a.elapsedMs,
        firstFailureMs: a.firstFailureMs !== undefined && b.firstFailureMs !== undefined ? b.firstFailureMs - a.firstFailureMs : null,
      },
    ];
  });
  return { knowledge, verification: { lean, fast, robust, learn } };
}
export function impact(root: string, from: string, to: string, domain: string, platform: string) {
  if (!slugOk(domain) || !from || !to)
    throw new Fail("choose a domain and two revisions", "maestro impact --domain payments --from A --to B", 2);
  const limits: string[] = [];
  const before = resolveCommit(root, from),
    after = resolveCommit(root, to);
  const set = (sha: string) =>
    new Map(
      scope(
        load(root, sha, false, undefined, limits).filter((f) => f.domain === domain),
        platform,
        limits,
      ).map((f) => [f.id, f]),
    );
  const a = set(before),
    b = set(after);
  const added = [...b.keys()].filter((k) => !a.has(k)),
    removed = [...a.keys()].filter((k) => !b.has(k));
  const changed = [...a.keys()].filter((k) => b.has(k) && a.get(k)!.version !== b.get(k)!.version);
  const unchanged = [...a.keys()].filter((k) => a.get(k)!.version === b.get(k)?.version);
  const files = git(root, ["diff", "--no-ext-diff", "--no-textconv", "--name-only", "--no-renames", "-z", before, after, "--"]).split(
    "\0",
  );
  const touched = new Set([...added, ...removed, ...changed]);
  const records = [...a.values(), ...b.values()];
  for (const f of records) if (f.sources?.some((path) => files.includes(path.split("#")[0]!))) touched.add(f.id);
  for (let size = -1; size !== touched.size;) {
    size = touched.size;
    for (const f of records) if ([...(f.links ?? []), ...(f.replaces ?? [])].some((k) => touched.has(k))) touched.add(f.id);
  }
  limits.push("Only declared links and source paths were checked. Review changes before inferring policy.");
  return { domain, platform, from: before, to: after, added, removed, changed, unchanged, affected: [...touched], limits };
}
