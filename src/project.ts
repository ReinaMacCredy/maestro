import { render, replay, type Op } from "./tracker.ts";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { assess, type Assessment } from "./evidence.ts";
import { git, handoff, impact, load, review, scope, resolveCommit } from "./domain.ts";
import { plain, record, type Fact } from "./records.ts";
import { explorer } from "./explorer.ts";
import { localNotes } from "./notes.ts";
import { createHash } from "node:crypto";
import { Fail, topicSlug } from "./store.ts";

type Options = Record<string, string | boolean | string[] | undefined>;
type Source = { kind: "document" | "code" | "test" | "commit" | "local"; path: string; line: number; excerpt: string };
type Check = {
  item: number;
  line: number;
  state: string;
  exit: number;
  time: string;
  commit: string | null;
  provenance: string;
  applicability: string;
};
export type Review = ReturnType<typeof review> & {
  working: boolean;
  domains: string[];
  trusted?: string;
  history: { commit: string; time: string; title: string }[];
  platforms: string[];
  snapshot: string;
  target: string;
  commit: string;
  platform: string;
  topic?: string;
  requirement?: string;
  policy?: string;
  sources: Source[];
  checks: Check[];
  constraints: { line: number; kind: "goal" | "rule"; text: string }[];
  limits: string[];
  assessment?: Assessment;
};

function addSource(view: Review, source: Source) {
  if (view.sources.length >= 100 || source.excerpt.length > 2000) {
    const warning = "Excerpts truncated. Open the original sources for full context.";
    if (!view.limits.includes(warning)) view.limits.push(warning);
  }
  if (view.sources.length < 100) view.sources.push({ ...source, excerpt: source.excerpt.slice(0, 2000) });
}

function sources(root: string, view: Review, references: string[], whole: boolean) {
  const { target, commit } = view;
  const paths = [
    "*.md",
    "*.mdx",
    "*.rst",
    "*.txt",
    "*.adoc",
    "*.ts",
    "*.tsx",
    "*.js",
    "*.jsx",
    "*.py",
    "*.rs",
    "*.go",
    "*.luau",
    "*.lua",
    "*.swift",
    "*.java",
    "*.kt",
    "*.rb",
    "*.cs",
    "*.cpp",
    "*.c",
    "*.h",
    "*.sh",
    "*.yml",
    "*.yaml",
  ];
  const files = whole
    ? []
    : git(
        root,
        [
          "grep",
          "--no-color",
          "--no-textconv",
          "-l",
          "-z",
          "-I",
          "-F",
          "-i",
          "-e",
          target,
          ...(view.working ? [] : [commit]),
          "--",
          ...paths,
          ":(exclude)maestro/*/*.md",
          ":(exclude).maestro/**",
          ":(exclude).maestro-pack/**",
        ],
        true,
      )
        .split("\0")
        .filter(Boolean);
  const kind = (p: string) =>
    /\.(mdx?|txt|rst|adoc)$/i.test(p) ? "document" : /(^|[./_-])(tests?|specs?)([./_-]|$)/i.test(p) ? "test" : "code";
  const query = target.toLowerCase();
  const safePath = (path: string) =>
    paths.some((ext) => path.endsWith(ext.slice(1))) &&
    !path.split("/").some((part) => !part || part === ".." || part === "." || /^\.maestro(-pack)?$/i.test(part)) &&
    !/[\\:]/.test(path) &&
    !path.startsWith("maestro/");
  const exists = (path: string) =>
    safePath(path) && /^100(644|755) blob /.test(git(root, ["--literal-pathspecs", "ls-tree", "-z", commit, "--", path]));
  const isPath = exists(target);
  const read = (path: string) => {
    try {
      if (view.working) return plain(root, path);
      const id = commit + ":" + path;
      if (Number(git(root, ["cat-file", "-s", id])) <= 1_000_000) return git(root, ["cat-file", "blob", id]);
    } catch {}
    view.limits.push("File unavailable, unsafe or over 1 MB: " + path);
    return "";
  };
  if (whole) {
    const docs = git(root, ["ls-tree", "-rz", "--name-only", commit, "--", "README.md", "ARCHITECTURE.md", "CONTRIBUTING.md", "docs/"])
      .split("\0")
      .filter((p) => p.endsWith(".md") || p.endsWith(".mdx"));
    references.push(...docs.slice(0, 25));
    if (docs.length > 25) view.limits.push("Showing the first 25 project documents.");
  }
  for (const ref of new Set([...(isPath ? [target] : []), ...references])) {
    if (view.sources.length >= 100) {
      view.limits.push("More references exist.");
      break;
    }
    const [path, anchor] = ref.split("#");
    if (!path || !exists(path)) {
      view.limits.push("Unresolved source: " + ref);
      continue;
    }
    const content = read(path);
    if (!content || content.includes("\0")) continue;
    const lines = content.split(/\r?\n/);
    const n = anchor
      ? /^L[1-9]\d*$/.test(anchor)
        ? Number(anchor.slice(1)) - 1
        : lines.findIndex(
            (l) =>
              l
                .replace(/^#+\s*/, "")
                .toLowerCase()
                .replaceAll(" ", "-") === anchor,
          )
      : 0;
    if (n < 0 || n >= lines.length) {
      view.limits.push("Unresolved anchor: " + ref);
      continue;
    }
    addSource(view, { kind: kind(path), path, line: n + 1, excerpt: lines.slice(n, n + 30).join("\n") });
  }
  if (whole) return;
  const history = git(root, [
    "--literal-pathspecs",
    "log",
    "--no-show-signature",
    "--no-notes",
    "--format=%H%x00%B%x00",
    "-n",
    "11",
    ...(isPath ? [commit, "--", target] : ["-i", "-F", "--grep=" + target, commit, "--"]),
  ]);
  const records = history.split("\0");
  for (let i = 0; i + 1 < records.length; i += 2) {
    if (i >= 20) {
      view.limits.push("Only the first 10 matching commits shown.");
      break;
    }
    addSource(view, { kind: "commit", path: records[i]!.trim(), line: 1, excerpt: records[i + 1]!.trim() });
  }
  for (const file of files) {
    if (view.sources.length >= 100) {
      view.limits.push("More matching files exist.");
      break;
    }
    const path = view.working ? file : file.slice(commit.length + 1);
    if (!safePath(path)) continue;
    const lines = read(path).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]!.toLowerCase().includes(query)) continue;
      const start = Math.max(0, i - 2);
      addSource(view, { kind: kind(path), path, line: start + 1, excerpt: lines.slice(start, i + 3).join("\n") });
      i += 2;
      if (view.sources.length >= 100) {
        view.limits.push("Source limit reached.");
        break;
      }
    }
  }
}

function localTopic(root: string, view: Review, topic: string) {
  const common = resolve(root, git(root, ["rev-parse", "--git-common-dir"]).trimEnd());
  let dir = dirname(common);
  const unavailable = () => new Fail("cannot read this local topic safely", "select an existing project topic without links");
  for (const part of [".maestro", "topic", topic]) {
    dir = join(dir, part);
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw unavailable();
  }
  view.limits.push("Current local topic only. Legacy checks are unverified reports, independent of item state.");
  const read = (path: string) => {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16_000_000) throw unavailable();
    const fd = openSync(path, "r");
    try {
      const opened = fstatSync(fd);
      if (opened.dev !== stat.dev || opened.ino !== stat.ino || !opened.isFile()) throw unavailable();
      return readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  };
  const query = view.target.toLowerCase();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "scratch" || entry.name.startsWith(".") || entry.name === "tracker.md") continue;
    const name = entry.isDirectory() ? entry.name + "/index.md" : entry.name;
    if (!name.endsWith(".md")) continue;
    const file = join(dir, name);
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    const lines = read(file).split(/\r?\n/);
    const n = lines.findIndex((line) => line.toLowerCase().includes(query));
    if (n !== -1)
      addSource(view, {
        kind: "local",
        path: name,
        line: Math.max(1, n - 1),
        excerpt: lines.slice(Math.max(0, n - 2), n + 3).join("\n"),
      });
  }
  const log = join(dir, "tracker.log");
  if (!lstatSync(log, { throwIfNoEntry: false })) return;
  const states = new Map<number, string>();
  const matches = new Set<number>();
  const checks: Check[] = [];
  const ops: Op[] = [];
  const lines = read(log).split("\n");
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    try {
      const op = JSON.parse(line);
      if (typeof op?.op !== "string") throw unavailable();
      ops.push(op);
      const n = op.n;
      if (op.op === "item.add") states.set(n, "open");
      if (op.op === "item.state" && typeof op.state === "string") states.set(n, op.state);
      if (op.op === "open" && Array.isArray(op.goals)) {
        for (const text of op.goals) {
          if (typeof text !== "string") throw unavailable();
          view.constraints.push({ line: index + 1, kind: "goal", text });
        }
      }
      if (op.op === "rule" && typeof op.text === "string") view.constraints.push({ line: index + 1, kind: "rule", text: op.text });
      const value = op.op === "item.add" ? op.title : op.op === "item.note" ? op.text : undefined;
      if (typeof value === "string" && value.toLowerCase().includes(query)) {
        if (Number.isInteger(n)) matches.add(n);
        addSource(view, { kind: "local", path: "tracker.log", line: index + 1, excerpt: value });
      }
      if (op.op === "check") {
        if (!Number.isSafeInteger(n) || !Number.isInteger(op.exit) || typeof op.t !== "string") throw unavailable();
        checks.push({
          item: n,
          line: index + 1,
          state: "unknown",
          exit: op.exit,
          time: op.t,
          commit: typeof op.commit === "string" ? op.commit : null,
          provenance: op.remote ? "remote" : "local",
          applicability: op.commit !== view.commit ? "historical or unknown" : op.dirty ? "dirty" : "unverified",
        });
      }
    } catch {
      view.limits.push("Tracker history incomplete at line " + (index + 1));
    }
  }
  try {
    const state = ops.find((o) => o.op === "open")?.owner != null ? replay(topic, ops) : null;
    if (!state || read(join(dir, "tracker.md")) !== render(state, ops))
      view.limits.push("tracker.md differs from tracker.log or cannot be compared. Check before refreshing.");
  } catch {
    view.limits.push("Cannot compare tracker.md with tracker.log.");
  }
  for (const check of checks)
    if (matches.has(check.item) || topic.toLowerCase() === query)
      view.checks.push({ ...check, state: states.get(check.item) ?? "unknown" });
}

export async function projectReview(cwd: string, cmd: string, args: string[], options: Options) {
  const root = git(cwd, ["rev-parse", "--show-toplevel"]).trimEnd();
  if (!root || options.home || options.by !== undefined)
    throw new Fail("project commands need a Git checkout", "omit --home and --by", 2);
  if (cmd === "record") {
    if (!options.stdin) throw new Fail("record needs JSON on stdin", "maestro record <domain> <kind> <id> --stdin", 2);
    return { text: await record(root, args, !!options.save), exit: 0 };
  }
  if (cmd === "impact") {
    if (args.length) throw new Fail("impact takes flags only", "maestro impact --from A --to B --domain payments", 2);
    const diff = impact(
      root,
      String(options.from ?? ""),
      String(options.to ?? ""),
      String(options.domain ?? ""),
      String(options.platform ?? "all"),
    );
    return { text: JSON.stringify(diff, null, options.json ? 0 : 2), exit: 0 };
  }
  const whole = cmd === "project" && !args.length;
  const target = whole ? "All domains" : args[0]?.trim();
  const topic = options.topic as string | undefined;
  const requirement = options.require as string | undefined;
  const platform = (options.platform as string | undefined) ?? "all";
  const ref = (options.at as string | undefined) ?? "HEAD";
  if (
    !target ||
    args.length > 1 ||
    !platform.trim() ||
    !ref ||
    [target, platform, ref, requirement ?? ""].some((s) => /[\x00-\x1f\x7f]/.test(s)) ||
    (options.share !== undefined && (!options.json || !options.at || topic !== undefined || whole)) ||
    [options.html, options.json, options.draft].filter(Boolean).length > 1 ||
    (topic !== undefined && (options.at !== undefined || topic === "machine" || !topic || topicSlug(topic) !== topic)) ||
    (requirement !== undefined && !requirement.trim()) ||
    ((options.stdin || options.policy !== undefined) && !requirement)
  )
    throw new Fail(
      "choose one project query and one output format",
      `maestro ${cmd} "retry" [--at HEAD | --topic payments] [--json | --html]`,
      2,
    );
  const commit = resolveCommit(root, ref);
  const working = options.at === undefined;
  const limits: string[] = [];
  const trusted = options.trusted as string | undefined;
  const all = load(root, commit, working, trusted, limits);
  const domains = [...new Set(all.map((f) => f.domain))];
  const search = target.toLowerCase();
  const matched =
    cmd === "project" && !whole
      ? all.filter((f) => f.domain === target)
      : all.filter(
          (f) =>
            whole ||
            f.domain === target ||
            f.domain + "/" + f.id === target ||
            f.id === target ||
            f.sources?.some((p) => p.split("#")[0] === target) ||
            [f.title, f.body, f.rationale, f.key, f.test].some((s) => s?.toLowerCase().includes(search)),
        );
  const selected = new Set(matched.map((f) => f.domain));
  const relevant = all.filter((f) => selected.has(f.domain));
  const facts = scope(relevant, platform, limits);
  const result = review(facts, commit, working);
  if (options.share !== undefined) {
    const pick = result.knowledge.find((f) => f.domain === target && f.id === options.share);
    const packet = pick && handoff(pick, commit, platform);
    if (!packet || limits.some((l) => l.startsWith("Unreadable")))
      throw new Fail("no accepted excerpt in scope", "select a reviewed record with --at and --trusted");
    return { exit: 0, text: JSON.stringify(packet) };
  }
  const history = selected.size
    ? git(root, [
        "--literal-pathspecs",
        "log",
        "--no-show-signature",
        "--no-notes",
        "--format=%H%x00%aI%x00%s",
        "-n",
        "50",
        commit,
        "--",
        ...[...selected].map((d) => "maestro/" + d + "/"),
      ])
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((row) => {
          const [hash, time, ...title] = row.split("\0");
          return { commit: hash!, time: time!, title: title.join(" ") };
        })
    : [];
  const view: Review = {
    ...result,
    working,
    domains: whole ? domains : [...selected],
    trusted,
    history,
    platforms: [...new Set(relevant.flatMap((f) => (f.platform ? [f.platform] : [])))],
    snapshot: commit,
    target,
    commit,
    topic,
    platform,
    requirement,
    sources: [],
    constraints: [],
    checks: [],
    limits: [
      ...limits,
      working
        ? "Working tree: tracked files and local project records. Uncommitted edits are proposals."
        : "Pinned Git snapshot. Uncommitted files excluded.",
      "Source matches are leads. Check their authority and scope. History shows up to 50 domain commits.",
    ],
  };
  if (requirement) {
    const policy = options.policy as string | undefined;
    let definition: unknown;
    if (policy !== undefined) {
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(policy) || policy.length !== commit.length)
        throw new Fail("policy must be a full Git blob ID", "pin a policy from a trusted revision", 2);
      view.policy = policy;
      if (git(root, ["cat-file", "-t", policy]).trim() === "blob" && Number(git(root, ["cat-file", "-s", policy])) <= 65536) {
        try {
          definition = JSON.parse(git(root, ["cat-file", "blob", policy]));
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
    }
    view.assessment = await assess(target, platform, commit, requirement, !!options.stdin, policy, definition);
    view.limits.push("Conditional on the supplied definition and runs. Caller must verify their authority and origin.");
  }
  sources(
    root,
    view,
    facts.flatMap((f) => f.sources ?? []),
    whole,
  );
  if (working) {
    view.snapshot =
      "working:" +
      createHash("sha256")
        .update(JSON.stringify([commit, facts.map((f) => f.version), view.sources]))
        .digest("hex");
    if (view.assessment && git(root, ["status", "--porcelain", "--untracked-files=normal"]).length) {
      view.assessment = { exit: 3, reason: "applicable_evidence_missing", cases: [], excluded: [] };
      view.limits.push("Working tree changes prevent certification. Use --at for the tested commit.");
    }
  }
  if (topic) localTopic(root, view, topic);
  // a page or a draft gets passed on, so private notes enter those only through --topic
  else if (cmd === "why" && working && !options.html && !options.draft) view.sources.unshift(...localNotes(root, target, view.limits));
  const draft = () =>
    [
      `# ${target}`,
      "",
      "Proposed · base " + commit,
      view.snapshot,
      ...view.knowledge.map((f) => [f.path, f.version, f.status].join(" · ")),
      "",
      "## Decision",
      "",
      "## Rationale",
      "",
      "## Alternatives and scope",
      "",
      "## Verification",
      "",
      "## Sources to review",
      ...view.sources.filter((s) => s.kind !== "local").map((s) => "    " + JSON.stringify([s.path, s.line])),
      "",
      "Review sources, authority and scope before adopting this proposal.",
    ].join("\n");
  const text = options.json
    ? JSON.stringify(view)
    : options.draft
      ? draft()
      : options.html
        ? explorer(view, cmd === "verify")
        : summary(view, cmd === "verify");
  return { text, exit: view.assessment?.exit ?? 0 };
}

function summary(v: Review, verify: boolean) {
  const records = (entries: Fact[]) =>
    entries.flatMap((f) => [
      `\n${f.domain}/${f.id} · ${f.kind} · ${f.platform ?? "all"} · ${f.status} · ${f.mode ?? "context"} · ${f.path}`,
      f.title,
      f.body,
      ...(
        [
          "reviewedBase",
          "key",
          "hypothesis",
          "test",
          "count",
          "commit",
          "condition",
          "elapsedMs",
          "firstFailureMs",
          "method",
          "observedAt",
          "replaces",
          "rationale",
          "alternatives",
          "owner",
          "limitations",
          "revisit",
          "outcome",
          "runner",
          "source",
          "applicability",
          "links",
          "sources",
        ] as const
      ).flatMap((k) => (f[k] ? [k + " · " + f[k]] : [])),
    ]);
  const section = (title: string, lines: string[]) => (verify || lines.length ? [title, ...lines] : []);
  const knowledge = section("\nKnowledge", [...records(v.knowledge), ...v.constraints.map((c) => c.kind + " · " + c.text)]);
  const { lean, fast, robust, learn } = v.verification;
  const evidence = section("\nVerification", [
    ...(v.assessment ? [JSON.stringify(v.assessment)] : verify ? ["No requirement assessed."] : []),
    ...section("Lean", lean.map((l) => l.domain + "/" + l.id + " · " + (l.tests.join(", ") || "no recorded test"))),
    ...section("Fast", fast.map((f) => JSON.stringify(f))),
    ...section("Robust", records(robust)),
    ...section("Learn", records(learn)),
    ...v.checks.map(
      (c) =>
        `tracker.log:${c.line} #${c.item} · ${c.state} · ${c.time} · ${c.provenance} exit ${c.exit} · ${c.commit ?? "unknown revision"} · ${c.applicability}`,
    ),
  ]);
  return [
    v.target + " · " + v.commit + " · " + v.platform,
    v.snapshot,
    ...v.limits,
    ...(verify ? [...evidence, ...knowledge] : [...knowledge, ...evidence]),
    ...section("\nHistory", v.history.map((h) => h.commit + " " + h.title)),
    ...section("\nSources", v.sources.map((s) => s.kind + " · " + s.path + ":" + s.line + "\n" + s.excerpt)),
    !v.sources.length && !v.knowledge.length ? "No matching sources." : "",
  ]
    .join("\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}
