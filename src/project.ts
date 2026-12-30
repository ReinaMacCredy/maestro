import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { assess, type Assessment } from "./evidence.ts";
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
type Review = {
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

function git(cwd: string, args: string[], noMatch = false): string {
  const r = Bun.spawnSync(["git", "--no-replace-objects", "--no-pager", ...args], {
    cwd,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" },
  });
  if (r.exitCode !== 0 && !(noMatch && r.exitCode === 1 && !r.stderr.length))
    throw new Fail("cannot read project snapshot", "run in a Git checkout with a valid commit and readable files");
  return r.stdout.toString();
}

function addSource(view: Review, source: Source) {
  if (view.sources.length >= 100 || source.excerpt.length > 2000) {
    const warning = "Excerpts truncated. Open the original sources for full context.";
    if (!view.limits.includes(warning)) view.limits.push(warning);
  }
  if (view.sources.length < 100) view.sources.push({ ...source, excerpt: source.excerpt.slice(0, 2000) });
}

function committed(root: string, view: Review) {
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
  const files = git(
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
      commit,
      "--",
      ...paths,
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
  const isPath =
    paths.some((ext) => target.endsWith(ext.slice(1))) &&
    !target.split("/").some((part) => !part || part === ".." || part === "." || /^\.maestro(-pack)?$/i.test(part)) &&
    !/[\\:]/.test(target) &&
    /^100(644|755) blob /.test(git(root, ["--literal-pathspecs", "ls-tree", "-z", commit, "--", target]));
  if (isPath) {
    const id = commit + ":" + target;
    if (Number(git(root, ["cat-file", "-s", id])) <= 1_000_000) {
      const content = git(root, ["cat-file", "blob", id]);
      if (!content.includes("\0")) addSource(view, { kind: kind(target), path: target, line: 1, excerpt: content });
    } else view.limits.push("Skipped a large file: " + target);
  }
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
    const path = file.slice(commit.length + 1);
    if (!file.startsWith(commit + ":")) throw new Fail("unexpected Git path", "check the repository configuration");
    if (Number(git(root, ["cat-file", "-s", file])) > 1_000_000) {
      view.limits.push("Skipped a large file: " + path);
      continue;
    }
    const lines = git(root, ["cat-file", "blob", file]).split(/\r?\n/);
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
  const lines = read(log).split("\n");
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    try {
      const op = JSON.parse(line);
      if (typeof op?.op !== "string") throw unavailable();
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
  for (const check of checks)
    if (matches.has(check.item) || topic.toLowerCase() === query)
      view.checks.push({ ...check, state: states.get(check.item) ?? "unknown" });
}

function render(view: Review, html: boolean, verify: boolean) {
  const esc = (s: string) => (html ? Bun.escapeHTML(s) : s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""));
  const heading = (s: string) => (html ? `<h2>${esc(s)}</h2>` : "\n" + esc(s));
  const line = (s: string) => (html ? `<p>${esc(s)}</p>` : esc(s));
  const card = (label: string, body: string) =>
    html ? `<details><summary>${esc(label)}</summary><pre>${esc(body)}</pre></details>` : esc(label + "\n" + body);
  const title = html
    ? `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Maestro · ${esc(view.target)}</title>
<style>
body{max-width:56rem;margin:auto;padding:clamp(16px,5vw,64px);color:#21332f;background:#f7f7f1;font:16px/1.55 system-ui;overflow-wrap:anywhere}
header{font:700 12px monospace;letter-spacing:.13em;color:#086653}h1{font:normal clamp(32px,6vw,54px) Georgia;margin:.35em 0}
h2{margin:1.6em 0 .5em;font-size:1.1em}p{margin:.45em 0;color:#455953}
details{background:white;border:1px solid #d5dfd9;border-radius:8px;margin:.5rem 0}
summary{cursor:pointer;padding:14px;color:#155745;font:600 14px/1.6 monospace}
summary:hover,details[open] summary{background:#e6f0eb}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:0 16px;font:14px/1.6 monospace}
</style><body><header>MAESTRO / PROJECT REVIEW</header><h1>${esc(view.target)}</h1>`
    : esc(view.target);
  const knowledge = [
    heading("Knowledge"),
    ...view.constraints.map((c) => line(`Local ${c.kind} · tracker.log:${c.line} · ${c.text}`)),
    ...view.sources.map((s) => card(`${s.kind} · ${s.path}:${s.line}`, s.excerpt)),
  ];
  if (!view.sources.length) knowledge.push(line("No matching sources in this search."));
  const evidence = [heading("Verification")];
  if (view.assessment) {
    if (view.policy) evidence.push(line("Policy · " + view.policy));
    evidence.push(line(view.requirement + " · " + view.assessment.reason));
    for (const c of view.assessment.cases) evidence.push(line(`${c.test} · ${c.result} · ${c.sources.join(", ")}`));
    for (const x of view.assessment.excluded) evidence.push(line(`Excluded run [${x.index}] · ${x.reason}`));
  } else evidence.push(line("No requirement assessed."));
  for (const c of view.checks)
    evidence.push(
      line(
        `tracker.log:${c.line} · #${c.item} · ${c.state} · ${c.time} · ${c.provenance} exit ${c.exit} · ${c.commit ?? "unknown revision"} · ${c.applicability}`,
      ),
    );
  return [
    title,
    line(`${view.commit} · ${view.platform}` + (view.topic ? " · local topic " + view.topic : "")),
    ...view.limits.map(line),
    ...(verify ? [...evidence, ...knowledge] : [...knowledge, ...evidence]),
    html ? "</body></html>" : "",
  ]
    .join("\n")
    .trim();
}

export async function projectReview(cwd: string, cmd: string, args: string[], options: Options) {
  const target = args[0]?.trim();
  const topic = options.topic as string | undefined;
  const requirement = options.require as string | undefined;
  const platform = (options.platform as string | undefined) ?? "all";
  const ref = (options.at as string | undefined) ?? "HEAD";
  if (
    !target ||
    args.length !== 1 ||
    !platform.trim() ||
    !ref ||
    [target, platform, ref, requirement ?? ""].some((s) => /[\x00-\x1f\x7f]/.test(s)) ||
    options.home ||
    options.by !== undefined ||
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
  const root = git(cwd, ["rev-parse", "--show-toplevel"]).trimEnd();
  const commit = git(root, ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]).trim();
  const view: Review = {
    target,
    commit,
    topic,
    platform,
    requirement,
    sources: [],
    constraints: [],
    checks: [],
    limits: [
      "Literal matches in committed text and history. Uncommitted files excluded. Review sources for authority and scope.",
      "Platform applies to evidence only. Source matches are leads and may be incomplete.",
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
  committed(root, view);
  if (topic) localTopic(root, view, topic);
  const draft = () =>
    [
      `# ${target}`,
      "",
      "Proposed · base " + commit,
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
  const text = options.json ? JSON.stringify(view) : options.draft ? draft() : render(view, !!options.html, cmd === "verify");
  return { text, exit: view.assessment?.exit ?? 0 };
}
