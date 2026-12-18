import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Fail, KINDS, findArtifact, formatHeader, isId, newId, ownerName, parseHeader, scanStore, scanTopic, stamp, storeForTopic, titleOf, topicDir, type Artifact, type Store } from "./store.ts";
import { artifactName, cmdNew, newFields } from "./new.ts";
import { cmdDone } from "./end.ts";
import { STATES, checkLine, hasTracker, readLog, replay, update, type Body, type State } from "./tracker.ts";

const PACK_DIR = ".maestro-pack";
const OPS = ["item.note", "item.state", "check", "item.add", "artifact.new"];
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

function gitRaw(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout, err: r.stderr.toString().trim() };
}

function gitOrFail(cwd: string, fix: string, ...args: string[]): string {
  const r = gitRaw(cwd, ...args);
  if (!r.ok) throw new Fail(`git ${args[0]} failed: ${r.err}`, fix);
  return r.out.toString().trim();
}

function trackerState(store: Store, topic: string): State {
  const s = hasTracker(store, topic) ? replay(topic, readLog(topicDir(store, topic))) : null;
  if (!s) throw new Fail(`topic ${topic} has no tracker`, `maestro new tracker "<title>" --topic ${topic}`);
  return s;
}

/** A fence longer than any backtick run in text, so inlined markdown cannot close it. */
function fenced(text: string, info = ""): string {
  const fence = "`".repeat(Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length)) + 1);
  return `${fence}${info}\n${text.replace(/\n?$/, "\n")}${fence}`;
}

function instructions(ex: number, branch: string | null): string {
  const examples = [
    { op: "item.note", n: ex, text: "reproduced the problem on this machine" },
    { op: "check", n: ex, cmd: "bun test", exit: 0, commit: "9fceb02d0ae598e95dc970b74767f19372d61af8", tail: ["13 pass", "0 fail"] },
    { op: "item.state", n: ex, state: "done", statement: "bun test passes on this machine" },
    { op: "item.add", title: "port the fix to Linux", owner: "agent", ref: "p1", t: stamp(), by: "pc-agent" },
    { op: "artifact.new", kind: "report", title: "What I found", for: "p1", body: "# What I found\n\nThe cause is ..." },
    { op: "artifact.new", kind: "investigation", title: "screen capture", for: ex, file: "capture.png" },
  ];
  return [
    "## How to report back",
    "",
    'You do not need maestro or the tracker. When you have worked on the items, write what happened as lines inside the fenced block under "## Return" at the end of this file, and change nothing else in it.' +
      (branch
        ? ` This file is committed at ${branch} in the repository: edit it there, commit it on the same branch and push. Put a file you cannot inline in ${PACK_DIR}/ beside it and commit it too.`
        : " Then send this file back, with any file you could not inline in the same folder beside it."),
    "",
    'Each line is one JSON object on a single line. Its "op" says what happened; lines are applied in order. One invalid line refuses the whole return, so write valid JSON. The ops:',
    "",
    '- item.note: "n" (the item number), "text". A finding or a progress note.',
    `- item.state: "n", "state" (one of ${STATES.join(", ")}), optional "statement" (what shows the work is done), optional "ask" (with waiting only: the question you need answered). done is accepted only with a statement, or when the same return holds a check of that item with exit 0.`,
    '- check: "n", "cmd" (the command you ran), "exit" (its exit code, a number), "commit" (the output of git rev-parse HEAD where it ran, or null), "tail" (the last lines of its output, a list of strings, at most 20).',
    `- item.add: "title", optional "owner" (default ${ownerName()}), optional "ref" (a temporary name such as "p1" that later lines may use as "n" or "for").`,
    `- artifact.new: "kind" (one of ${KINDS.filter((k) => k !== "tracker").join(", ")}), "title", optional "for" (the item number or ref it serves), and either "body" (the markdown text) or "file" (a path relative to this file, for something that cannot be inlined).`,
    "",
    `Any line may also carry "t", when it happened (such as ${stamp()}), and "by", who did it. "n" is the number of an item listed above, or the ref of an item.add earlier in the same return.`,
    "",
    "Examples, one of each op:",
    "",
    fenced(examples.map((e) => JSON.stringify(e)).join("\n")),
  ].join("\n");
}

function itemSection(s: State, n: number): string {
  const it = s.items.get(n)!;
  const out = [`### #${n} ${it.title}`, "", `- state: ${it.state}`, `- owner: ${it.owner}`];
  if (it.ask) out.push(`- ask: ${it.ask}`);
  for (const note of it.notes) out.push(`- note: ${note}`);
  out.push(`- latest check: ${it.check ? checkLine(it.check) : "none"}`);
  return out.join("\n");
}

function artifactSection(a: Artifact): string {
  const serves = a.fields.serves ? ` (serves ${a.fields.serves})` : "";
  const folder = a.folder ? "\n\nA folder artifact; only its index.md is here." : "";
  return `### ${a.id} ${a.fields.kind}: ${a.title}${serves}${folder}\n\n${fenced(readFileSync(a.file, "utf8"), "markdown")}`;
}

export function cmdPack(base: Store, topic: string, rawItems: string[], ids: string[], branch: boolean, by: string, cwd: string): string {
  const store = storeForTopic(base, topic);
  const s = trackerState(store, topic);
  const ns = rawItems.length
    ? [...new Set(rawItems.map((raw) => {
        if (!s.items.has(Number(raw))) throw new Fail(`topic ${topic} has no item ${raw}`, `maestro show ${topic}`);
        return Number(raw);
      }))]
    : [...s.items.values()].filter((it) => it.state !== "done" && it.state !== "dropped").map((it) => it.n);
  if (!ns.length) throw new Fail(`topic ${topic} has no item that is not done or dropped`, `maestro pack ${topic} --item <n>`);
  if (branch && !store.checkout) throw new Fail("--branch needs a git checkout", `run maestro pack ${topic} --branch inside the repository`);
  const named = ids.map((id) => findArtifact(store, id));
  const serving = scanTopic(store, topic).artifacts.filter((a) => ns.some((n) => a.fields.serves === `${topic}#${n}`));
  const included = [...new Map([...named, ...serving].map((a) => [a.id, a])).values()];

  const path = cmdNew(store, { kind: "brief", title: `pack of ${topic}: ${ns.map((n) => "#" + n).join(", ")}`, topic }, by, cwd);
  const id = parseHeader(readFileSync(path, "utf8"))!.fields.id!;
  const rel = `${PACK_DIR}/${id}.md`;
  const text = [
    readFileSync(path, "utf8"),
    `This file carries work from a tracker on another machine (pack ${id}). Read the tracker and the items below, do the work, then report back as "How to report back" says.`,
    "",
    `## Tracker: ${s.title}`,
    "",
    "Goals:",
    "",
    ...(s.goals.length ? s.goals.map((g) => `- ${g}`) : ["(none)"]),
    "",
    "## Rules",
    "",
    ...(s.rules.length ? s.rules.map((r, i) => `R${i + 1}. ${r}`) : ["(none)"]),
    "",
    "## Items",
    "",
    ns.map((n) => itemSection(s, n)).join("\n\n"),
    "",
    "## Artifacts",
    "",
    included.length ? included.map(artifactSection).join("\n\n") : "(none)",
    "",
    instructions(ns[0]!, branch ? rel : null),
    "",
    "## Return",
    "",
    "```jsonl",
    "```",
    "",
  ].join("\n");
  writeFileSync(path, text);
  if (branch) {
    const root = store.checkout!;
    mkdirSync(join(root, PACK_DIR), { recursive: true });
    writeFileSync(join(root, rel), text);
    const fix = `the pack is at ${path}; commit ${rel} yourself`;
    gitOrFail(root, fix, "add", "--", rel);
    gitOrFail(root, fix, "commit", "-q", "-m", `maestro: pack ${id} for ${topic}`, "--", rel);
    const name = gitRaw(root, "rev-parse", "--abbrev-ref", "HEAD").out.toString().trim();
    process.stderr.write(
      `maestro: committed ${rel} on ${name}; it stays in that branch's history even after unpack removes it, so do not push this branch to a public remote. maestro never pushes.\n`,
    );
  }
  return path;
}

type Line = { no: number; raw: string };
type Source = { label: string; text: string; has(rel: string): boolean; copy(rel: string, dest: string): void };
type Want = { kind: string; title: string; for?: number; body?: string; file?: string };
type Step = { body: Body; want?: Want };
type Pack = { id: string; topic: string; store: Store; source: Source; lines: Line[] };

function returnLines(src: Source): Line[] {
  const lines = src.text.split(/\r?\n/);
  const fix = "the Return section ends the pack: a \"## Return\" line, then one fenced block of JSON lines";
  const head = lines.findLastIndex((l) => /^## Return\s*$/.test(l));
  if (head < 0) throw new Fail(`${src.label} has no "## Return" section`, fix);
  let i = head + 1;
  while (i < lines.length && !lines[i]!.trim()) i++;
  const fence = lines[i]?.trim().match(/^(`{3,}|~{3,})/)?.[1];
  if (!fence) throw new Fail(`${src.label}: no fenced block under "## Return"`, fix);
  const out: Line[] = [];
  for (let k = i + 1; ; k++) {
    if (k >= lines.length) throw new Fail(`${src.label}: the Return block is never closed`, fix);
    const t = lines[k]!.trim();
    if (t.startsWith(fence) && /^(`+|~+)$/.test(t)) return out;
    if (t) out.push({ no: k + 1, raw: t });
  }
}

/** Checks every line against the tracker and turns it into a log body; throws on the first bad line, before anything is written. */
function plan(lines: Line[], s: State, label: string): Step[] {
  const fail = (no: number, why: string) => new Fail(`${label}:${no}: ${why}`, "fix that line of the Return block and unpack again; nothing was applied");
  const known = new Set(s.items.keys());
  const refs = new Map<string, number>();
  let next = Math.max(0, ...known) + 1;
  const steps: Step[] = [];
  const dones: { no: number; step: Step }[] = [];
  for (const { no, raw } of lines) {
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(raw);
    } catch {
      throw fail(no, `not valid JSON: ${raw.slice(0, 80)}`);
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) throw fail(no, "a line must be one JSON object");
    const str = (k: string, optional = false): string | undefined => {
      if (optional && (v[k] === undefined || v[k] === null)) return undefined;
      if (typeof v[k] !== "string" || !v[k]) throw fail(no, `"${k}" must be a non-empty string`);
      return v[k] as string;
    };
    const item = (k: string): number => {
      const x = v[k];
      const n = typeof x === "string" && refs.has(x) ? refs.get(x)! : typeof x === "number" || (typeof x === "string" && /^\d+$/.test(x)) ? Number(x) : NaN;
      if (!known.has(n)) throw fail(no, `"${k}": no item ${JSON.stringify(x)} in topic ${s.topic}, and no item.add above with that ref`);
      return n;
    };
    if (v.t !== undefined && (typeof v.t !== "string" || !STAMP.test(v.t))) throw fail(no, `"t" must be a time such as ${stamp()}`);
    const meta: Record<string, unknown> = {};
    if (v.t !== undefined) meta.t = v.t;
    if (v.by !== undefined) meta.by = str("by");
    let step: Step;
    switch (v.op) {
      case "item.note":
        step = { body: { op: "item.note", n: item("n"), text: str("text") } };
        break;
      case "item.state": {
        const n = item("n");
        if (typeof v.state !== "string" || !STATES.includes(v.state)) throw fail(no, `unknown state ${JSON.stringify(v.state)}; use one of ${STATES.join(", ")}`);
        const statement = str("statement", true);
        const ask = str("ask", true);
        if (ask && v.state !== "waiting") throw fail(no, '"ask" goes with the waiting state');
        step = { body: { op: "item.state", n, state: v.state, ...(statement ? { statement } : {}), ...(ask ? { ask } : {}), ...(v.state === "done" ? { remote: true } : {}) } };
        if (v.state === "done") dones.push({ no, step });
        break;
      }
      case "check": {
        const n = item("n");
        const cmd = str("cmd");
        if (!Number.isInteger(v.exit)) throw fail(no, '"exit" must be an integer exit code');
        const tail = v.tail === undefined ? [] : typeof v.tail === "string" ? v.tail.split(/\r?\n/) : v.tail;
        if (!Array.isArray(tail) || tail.some((l) => typeof l !== "string")) throw fail(no, '"tail" must be a list of strings');
        step = { body: { op: "check", n, cmd, exit: v.exit, commit: str("commit", true) ?? null, dirty: null, tail: tail.slice(-20), remote: true } };
        break;
      }
      case "item.add": {
        const title = str("title")!;
        const owner = str("owner", true) ?? ownerName();
        const ref = str("ref", true);
        if (ref && refs.has(ref)) throw fail(no, `ref ${JSON.stringify(ref)} is used by an earlier item.add`);
        const n = next++;
        step = { body: { op: "item.add", n, title, owner } };
        known.add(n);
        if (ref) refs.set(ref, n);
        break;
      }
      case "artifact.new": {
        const kind = str("kind")!;
        if (kind === "tracker" || !(KINDS as readonly string[]).includes(kind)) throw fail(no, `"kind" must be one of ${KINDS.filter((k) => k !== "tracker").join(", ")}`);
        const want: Want = { kind, title: str("title")!, for: v.for === undefined || v.for === null ? undefined : item("for"), body: str("body", true), file: str("file", true) };
        if ((want.body === undefined) === (want.file === undefined)) throw fail(no, 'give either "body" or "file"');
        if (want.file !== undefined) {
          want.file = want.file.replace(/\\/g, "/");
          if (isAbsolute(want.file) || /^[a-zA-Z]:/.test(want.file) || want.file.split("/").some((p) => p === "" || p === ".."))
            throw fail(no, '"file" must be a path relative to the pack and inside its folder');
        }
        step = { body: { op: "artifact.new" }, want };
        break;
      }
      default:
        throw fail(no, `unknown op ${JSON.stringify(v.op)}; use one of ${OPS.join(", ")}`);
    }
    Object.assign(step.body, meta);
    steps.push(step);
  }
  for (const { no, step } of dones) {
    const n = step.body.n;
    const green = steps.find((x) => x.body.op === "check" && x.body.n === n && x.body.exit === 0);
    if (!step.body.statement && !green) throw fail(no, `item ${n} done needs a "statement", or a check of item ${n} with exit 0 in the same return`);
    if (!step.body.statement) step.body.check = green!.body.commit;
  }
  return steps;
}

/** Writes the artifacts a planned return asks for and gives the bodies to log. */
function apply(p: Pack, steps: Step[]): Body[] {
  const dir = topicDir(p.store, p.topic);
  return steps.map(({ body, want }) => {
    const via = { via: p.id };
    if (!want) return { ...body, ...via };
    const meta = { ...(body.t ? { t: body.t } : {}), ...(body.by ? { by: body.by } : {}) };
    if (want.file !== undefined && !p.source.has(want.file)) {
      const text = `artifact.new ${want.kind} "${want.title}" was not brought back: ${want.file} is still beside pack ${p.id} on the other machine`;
      return want.for === undefined ? { op: "note", text, ...meta, ...via } : { op: "item.note", n: want.for, text, ...meta, ...via };
    }
    const id = newId(p.store);
    const header = formatHeader(newFields(id, want.kind, p.topic, want.for, want.kind === "ref"));
    const name = artifactName(id, want.title, want.kind);
    if (want.body !== undefined) writeFileSync(join(dir, name + ".md"), header + (titleOf(want.body) === want.title ? "" : `# ${want.title}\n\n`) + want.body.replace(/\n?$/, "\n"));
    else {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, "index.md"), header + `# ${want.title}\n`);
      p.source.copy(want.file!, join(dir, name, want.file!.split("/").at(-1)!));
    }
    return { op: "artifact.new", id, kind: want.kind, title: want.title, for: want.for ?? null, ...meta, ...via };
  });
}

function fileSource(path: string): Source {
  const dir = dirname(path);
  return {
    label: path,
    text: readFileSync(path, "utf8"),
    has: (rel) => existsSync(join(dir, rel)),
    copy: (rel, dest) => cpSync(join(dir, rel), dest, { recursive: true }),
  };
}

function gitSource(root: string, ref: string, name: string): Source {
  const at = (rel: string) => `${ref}:${PACK_DIR}/${rel}`;
  return {
    label: at(name),
    text: gitRaw(root, "cat-file", "blob", at(name)).out.toString(),
    has: (rel) => gitRaw(root, "cat-file", "-t", at(rel)).out.toString().trim() === "blob",
    copy: (rel, dest) => writeFileSync(dest, gitRaw(root, "cat-file", "blob", at(rel)).out),
  };
}

function readPack(base: Store, source: Source): Pack {
  const h = parseHeader(source.text.replace(/\r\n/g, "\n"));
  const topic = h?.fields.serves?.split("#")[0];
  if (!h || h.fields.kind !== "brief" || !topic) throw new Fail(`${source.label} is not a pack: it has no maestro brief header`, "maestro unpack <the file maestro pack printed>");
  return { id: h.fields.id!, topic, store: storeForTopic(base, topic), source, lines: returnLines(source) };
}

const applied = (p: Pack) => readLog(topicDir(p.store, p.topic)).some((o) => o.via === p.id);

export function cmdUnpack(base: Store, file: string | undefined, ref: string | undefined, by: string, cwd: string): string {
  let packs: Pack[];
  const root = base.checkout;
  if (ref !== undefined) {
    if (!root) throw new Fail("unpack --branch needs a git checkout", "run it inside the repository the pack was committed to");
    if (!gitRaw(root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`).ok) throw new Fail(`${ref} is not a commit here`, "git fetch, then maestro unpack --branch <ref>");
    const names = gitRaw(root, "ls-tree", "--name-only", ref, `${PACK_DIR}/`).out.toString().split("\n").map((n) => n.slice(PACK_DIR.length + 1)).filter((n) => isId(n.replace(/\.md$/, "")) && n.endsWith(".md"));
    if (!names.length) throw new Fail(`no pack in ${PACK_DIR}/ at ${ref}`, "maestro pack <topic> --branch writes one");
    packs = names.map((n) => readPack(base, gitSource(root, ref, n)));
  } else {
    if (!file) throw new Fail("unpack needs a pack file, or --branch", "maestro unpack <file> or maestro unpack --branch [<ref>]", 2);
    const path = resolve(cwd, file);
    if (!existsSync(path)) throw new Fail(`${path} does not exist`, "maestro unpack <the file maestro pack printed>");
    packs = [readPack(base, fileSource(path))];
  }
  const skipped: string[] = [];
  const todo = packs.filter((p) => {
    if (!hasTracker(p.store, p.topic)) skipped.push(`pack ${p.id}: topic ${p.topic} has no tracker in ${p.store.dir}`);
    else if (applied(p)) skipped.push(`pack ${p.id} was already unpacked into ${p.topic}`);
    else if (!p.lines.length) skipped.push(`pack ${p.id}: nothing to unpack, its Return block is empty`);
    else return true;
    return false;
  });
  if (!todo.length) throw new Fail(skipped.join("; "), "write return lines into the Return block of a pack that was not unpacked yet");
  for (const p of todo) plan(p.lines, trackerState(p.store, p.topic), p.source.label);
  for (const why of skipped) process.stderr.write(`maestro: skipped ${why}\n`);

  const out: string[] = [];
  for (const p of todo) {
    let made: Body[] = [];
    update(p.store, p.topic, "pack", (s) => {
      if (applied(p)) throw new Fail(`pack ${p.id} was already unpacked into ${p.topic}`, `maestro show ${p.topic}`);
      return (made = apply(p, plan(p.lines, s!, p.source.label)));
    });
    out.push(`unpacked ${p.id} into ${p.topic}: ${made.length} line${made.length === 1 ? "" : "s"}`);
    for (const b of made)
      if (b.op === "item.add") out.push(`item #${b.n} ${JSON.stringify(b.title)}`);
      else if (b.op === "artifact.new") out.push(`artifact ${b.id} ${b.kind} ${JSON.stringify(b.title)}`);
    if (scanStore(p.store).some((a) => a.id === p.id)) out.push(cmdDone(p.store, p.id, [], true, by, cwd));
    const rel = `${PACK_DIR}/${p.id}.md`;
    if (ref !== undefined && existsSync(join(root!, rel))) {
      const fix = `the return was applied; git rm ${rel} and commit that yourself`;
      gitOrFail(root!, fix, "rm", "-q", "--", rel);
      gitOrFail(root!, fix, "commit", "-q", "-m", `maestro: unpack ${p.id}`, "--", rel);
      out.push(`removed ${rel} in commit ${gitOrFail(root!, fix, "rev-parse", "--short", "HEAD")}`);
    }
  }
  return out.join("\n");
}
