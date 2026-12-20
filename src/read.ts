import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { Fail, allStores, findArtifact, fmtSize, home, isId, ownerName, parseHeader, scanStore, scanTopic, sizeOf, stamp, titleOf, topicDir, topics, type Artifact, type Store, type TopicScan } from "./store.ts";
import { logHint, readLog, renderItems, renderLog, replay, type Check, type State } from "./tracker.ts";

const VERB: Record<string, string> = { decision: "decide", prototype: "try" };

function trackers(store: Store): State[] {
  return topics(store).flatMap((t) => replay(t, readLog(topicDir(store, t))) ?? []);
}

function servedItem(a: Artifact): number | undefined {
  const n = a.fields.serves?.match(/#(\d+)$/)?.[1];
  return n ? Number(n) : undefined;
}

export type QueueEntry = {
  type: string;
  title: string;
  store: Store;
  topic: string;
  since: string; // when it began to wait: the log line that set it, the check's own time, or the artifact file's mtime
  path: string;
  artifact?: Artifact;
  item?: number;
  askedBy?: string;
  resume?: string; // the open or doing state an answered item goes back to
  check?: Check;
};

/** What waits on reader across the stores: live ephemeral artifacts they read, then for the owner items waiting on them and items with a red check. */
export function queueEntries(stores: Store[], reader: string): QueueEntry[] {
  const entries: QueueEntry[] = [];
  const isReader = (r: string | undefined) => r?.toLowerCase() === reader.toLowerCase();
  for (const store of stores) {
    for (const a of scanStore(store))
      if (a.fields.life === "ephemeral" && isReader(a.fields.reader))
        entries.push({ type: VERB[a.fields.kind!] ?? "read", title: a.title, store, topic: a.topic, item: servedItem(a), since: stamp(new Date(lstatSync(a.file).mtimeMs)), path: a.file, artifact: a });
    if (!isReader(ownerName())) continue;
    for (const topic of topics(store)) {
      const dir = topicDir(store, topic);
      const ops = readLog(dir);
      const s = replay(topic, ops);
      if (!s) continue;
      const path = join(dir, "tracker.md");
      for (const it of s.items.values()) {
        if (it.state === "waiting") {
          const moves = ops.filter((o) => o.op === "item.state" && Number(o.n) === it.n);
          const set = moves.at(-1)!;
          const before = moves.slice(0, -1).map((o) => String(o.state)).filter((st) => st === "open" || st === "doing").at(-1);
          entries.push({ type: "answer", title: it.ask ?? it.title, store, topic, item: it.n, since: set.t, path, askedBy: set.by, resume: before ?? "open" });
        } else if ((it.state === "open" || it.state === "doing") && it.check && it.check.exit !== 0)
          entries.push({ type: "red", title: it.title, store, topic, item: it.n, since: it.check.t, path, check: it.check });
      }
    }
  }
  return entries;
}

export function cmdQueue(current: Store, reader: string): string {
  const stores = allStores(current);
  const lines = queueEntries(stores, reader).map((e) => `${e.type}  ${e.artifact?.id ?? `${e.topic}#${e.item}`}  ${e.title}  ${e.store.name}${e.artifact && e.artifact.fields.status !== "waiting" ? `  ${e.artifact.fields.status ?? "no status"}` : ""}`);
  const head = `waiting on ${reader}, computed ${stamp()}, ${stores.length} store${stores.length === 1 ? "" : "s"}`;
  return [head, ...(lines.length ? lines : [`nothing waits on ${reader}`])].join("\n");
}

function newest(dir: string): number {
  return Math.max(lstatSync(dir).mtimeMs, ...readdirSync(dir).map((e) => lstatSync(join(dir, e)).mtimeMs));
}

const day = (ms: number) => stamp(new Date(ms)).slice(0, 16).replace("T", " ");

function table(rows: string[][]): string[] {
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => r[i]!.length))) ?? [];
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]!))).join("  "));
}

function artifactRows(list: Artifact[]): string[] {
  return table(list.map((a) => [a.id, a.fields.kind!, a.fields.status ?? "", a.fields.reader ?? "", a.title]));
}

export function cmdShow(store: Store, arg: string | undefined, view: "short" | "all" | "log" | number = "short"): string {
  if (!arg) {
    const names = topics(store);
    const rows: string[][] = [];
    for (const t of names) {
      const s = scanTopic(store, t);
      if (view === "all" || s.tracker || s.artifacts.length)
        rows.push([t, s.tracker ? "tracker" : "no tracker", `${s.artifacts.length} live`, `last change ${day(newest(s.dir))}`]);
    }
    const lines = table(rows);
    if (rows.length < names.length) lines.push(`${names.length - rows.length} more topics hold only files: maestro show --all`);
    return lines.length ? lines.join("\n") : `no topics in ${store.dir}`;
  }
  if (isId(arg)) {
    const t = trackers(store).find((s) => s.id === arg);
    if (t) return cmdShow(store, t.topic, view);
    const a = findArtifact(store, arg);
    const size = sizeOf(a.root);
    return [...Object.entries(a.fields).map(([k, v]) => `${k}: ${v}`), `title: ${a.title}`, `path: ${a.root}`, `files: ${size.files}, ${fmtSize(size.bytes)}`].join("\n");
  }
  const s = scanTopic(store, arg);
  if (!existsSync(s.dir)) throw new Fail(`no topic or artifact "${arg}" in ${store.dir}`, "maestro show");
  const n = s.unregistered.length;
  const count = `${n} ${n === 1 ? "entry" : "entries"} without a maestro header`;
  if (s.tracker) {
    const ops = readLog(s.dir);
    const tracker = replay(arg, ops);
    if (!tracker) throw new Fail(`invalid tracker in ${s.dir}`, "check tracker.log");
    if (view === "log") return renderLog(ops);
    const lines = [renderItems(tracker, ops, view)];
    const artifacts = typeof view === "number" ? s.artifacts.filter((a) => servedItem(a) === view) : s.artifacts;
    if (artifacts.length) lines.push("", "## Artifacts", ...artifactRows(artifacts));
    if (typeof view !== "number") {
      if (n) lines.push(`${count}: maestro sweep ${arg}`);
      lines.push("", logHint(tracker, ops), `maestro show ${arg} <n> for one item, maestro show ${arg} --all for all items`);
    }
    return lines.join("\n");
  }
  if (typeof view === "number" || view === "log") throw new Fail(`topic ${arg} has no tracker`, "maestro show");
  if (s.artifacts.length) {
    const lines = artifactRows(s.artifacts);
    if (n) lines.push(`${count}: maestro sweep ${arg}`);
    return lines.join("\n");
  }
  const entries = s.unregistered.map((name) => ({ name, time: lstatSync(join(s.dir, name)).mtimeMs })).sort((a, b) => b.time - a.time);
  const rows = entries.slice(0, 20).map(({ name, time }) => [name, day(time), fmtSize(sizeOf(join(s.dir, name)).bytes)]);
  return [`topic ${arg} has no artifacts`, count, ...table(rows), ...(n > 20 ? [`${n - 20} more`] : [])].join("\n");
}

type Hit = { from: string; label: string; text: string; path: string; count: number; tier: number };

function count(text: string, words: string[]): number {
  let n = 0;
  for (const w of words) {
    const c = text.split(w).length - 1;
    if (!c) return 0;
    n += c;
  }
  return n;
}

function mdFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => join(dir, e.name));
}

/** Expands a sources line whose segments may hold *. */
export function expand(pattern: string): string[] {
  const parts = pattern.split(/[\\/]/);
  let paths = [parts[0] === "" ? sep : parts[0] + sep];
  for (const part of parts.slice(1).filter(Boolean)) {
    if (!part.includes("*")) {
      paths = paths.map((p) => join(p, part));
      continue;
    }
    const re = new RegExp("^" + part.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
    paths = paths.flatMap((p) =>
      existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory() && re.test(e.name)).map((e) => join(p, e.name)) : [],
    );
  }
  return paths;
}

export function cmdSearch(current: Store, query: string, limit: number): string {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits: Hit[] = [];
  const names: Hit[] = [];
  const nameHit = (from: string, label: string, s: TopicScan) => {
    if (!count(label.toLowerCase(), words)) return;
    const text = `${s.tracker ? "tracker" : "no tracker"}, ${s.artifacts.length} artifacts, ${s.unregistered.length} files`;
    names.push({ from, label, text, path: s.dir, tier: -1, count: newest(s.dir) });
  };
  const fileHit = (tier: number, from: string, path: string, label?: string) => {
    const text = readFileSync(path, "utf8");
    const n = count(text.toLowerCase(), words);
    if (!n) return false;
    const parsed = parseHeader(text);
    hits.push({ from, label: label ?? parsed?.fields.id ?? basename(path), text: titleOf(parsed?.body ?? text) || basename(path), path, count: n, tier });
    return true;
  };
  const logHit = (dir: string, from: string, closed: boolean) => {
    const path = join(dir, "tracker.log");
    const ops = readLog(dir);
    if (!ops.length) return;
    const history = renderLog(ops);
    const n = count((readFileSync(path, "utf8") + "\n" + history).toLowerCase(), words);
    if (!n) return;
    const label = basename(dir);
    const line = history.split("\n").find((l) => count(l.toLowerCase(), words));
    const text = line ? Array.from(line).slice(0, 120).join("") : "tracker history";
    hits.push({ from, label, text, path: closed ? path : `maestro show ${label} --log`, tier: 2, count: n });
  };
  for (const store of allStores(current)) {
    for (const t of topics(store)) {
      const s = scanTopic(store, t);
      nameHit(store.name, t, s);
      const page = join(s.dir, "tracker.md");
      if (s.tracker && (!existsSync(page) || !fileHit(0, store.name, page))) logHit(s.dir, store.name, false);
      for (const a of s.artifacts) fileHit(0, store.name, a.file);
      // Folders that predate maestro hold documents with no header; they stay findable until the owner sweeps them.
      for (const name of s.unregistered) {
        const path = join(s.dir, name);
        const inside = lstatSync(path).isDirectory() ? readdirSync(path, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(name, e.name)) : [name];
        for (const rel of inside) if (/\.(md|txt|html)$/i.test(rel)) fileHit(3, `${store.name}/unregistered`, join(s.dir, rel), `${t}/${rel.split(sep).join("/")}`);
      }
    }
    const old = join(store.dir, "old");
    if (!existsSync(old)) continue;
    const oldFile = (file: string) => {
      let found = 0;
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        const n = found < 5 ? count(line.toLowerCase(), words) : 0;
        if (!n) return;
        found++;
        hits.push({ from: `${store.name}/old`, label: `${basename(file)}:${i + 1}`, text: line.trim().slice(0, 120), path: file, count: n, tier: 2 });
      });
      return found;
    };
    for (const file of mdFiles(old)) oldFile(file);
    for (const e of readdirSync(old, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const dir = join(old, e.name);
      const from = `${store.name}/old`;
      if (count(e.name.toLowerCase(), words)) nameHit(from, e.name, scanTopic(store, e.name, dir));
      let matched = false;
      for (const file of mdFiles(dir)) if (oldFile(file) && basename(file) === "tracker.md") matched = true;
      if (!matched) logHit(dir, from, true);
    }
  }
  const sources = join(home(), "maestro", "sources");
  if (existsSync(sources))
    for (const line of readFileSync(sources, "utf8").split("\n").map((l) => l.trim()).filter(Boolean))
      for (const dir of expand(line)) for (const f of mdFiles(dir)) fileHit(1, "sources", f, basename(f));
  hits.push(...names.sort((a, b) => b.count - a.count).slice(0, 5));
  if (!hits.length) return `no match for "${query}"`;
  // tiers: documents with a header, memory sources, old exports, loose files; a long log repeats any word more often than the page about it
  const lines = hits
    .sort((a, b) => a.tier - b.tier || b.count - a.count)
    .slice(0, limit)
    .map((h) => `${h.from}  ${h.label}  ${h.text}  ${h.path}`);
  if (hits.length > limit) lines.push(`${hits.length - limit} more hits; add words or --limit ${hits.length}`);
  return lines.join("\n");
}

function age(ms: number): string {
  const m = (Date.now() - ms) / 60000;
  if (m < 60) return `${Math.floor(m)}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

/** Ephemeral artifacts nobody is waiting on: status left waiting, or the item they serve is done or dropped. */
function notWaited(store: Store, list: Artifact[]): number {
  const states = new Map<string, State | null>();
  return list.filter((a) => {
    if (a.fields.life !== "ephemeral") return false;
    if (a.fields.status !== "waiting") return true;
    const [t, n] = (a.fields.serves ?? "").split("#");
    if (!t || !n) return false;
    if (!states.has(t)) states.set(t, replay(t, readLog(topicDir(store, t))));
    const item = states.get(t)?.items.get(Number(n));
    return item?.state === "done" || item?.state === "dropped";
  }).length;
}

export function cmdSweep(current: Store, topic: string | undefined, all: boolean, limit: number): string {
  const out: string[] = [];
  for (const store of all ? allStores(current) : [current]) {
    out.push(`${store.name}: ${store.dir}`);
    const names = topic ? [topic] : topics(store);
    if (topic && !existsSync(topicDir(store, topic))) {
      out.push(`no topic ${topic}`);
      continue;
    }
    const largest = (list: string[], dir: string, kind: string, row: (name: string, bytes: number) => string[]) => {
      const sorted = list.map((name) => ({ name, bytes: sizeOf(join(dir, name)).bytes })).sort((a, b) => b.bytes - a.bytes);
      out.push(...table(sorted.slice(0, limit).map(({ name, bytes }) => row(name, bytes))));
      const rest = sorted.slice(limit);
      if (rest.length) {
        const total = rest.reduce((sum, r) => sum + r.bytes, 0);
        out.push(`${rest.length} more ${kind}, ${fmtSize(total)} total: maestro sweep${topic ? " " + topic : ""}${all ? " --all" : ""} --limit ${list.length}`);
      }
    };
    largest(names, join(store.dir, "topic"), "topics", (t, bytes) => {
      const s = scanTopic(store, t);
      const scratch = join(s.dir, "scratch");
      return [
        t,
        s.tracker ? "tracker" : "no tracker",
        `${s.artifacts.length} live`,
        `${notWaited(store, s.artifacts)} not waited on`,
        `${s.unregistered.length} unregistered`,
        `newest ${day(newest(s.dir))}`,
        `total ${fmtSize(bytes)}`,
        `scratch ${existsSync(scratch) ? fmtSize(sizeOf(scratch).bytes) : "none"}`,
      ];
    });
    if (topic) {
      const s = scanTopic(store, topic);
      if (!s.unregistered.length) out.push("no unregistered entries");
      else largest(s.unregistered, s.dir, "entries", (name, bytes) => [name, age(lstatSync(join(s.dir, name)).mtimeMs), fmtSize(bytes)]);
    }
  }
  return out.join("\n");
}
