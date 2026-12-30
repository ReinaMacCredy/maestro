import { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Fail, RESERVED, ensureTopic, formatHeader, newId, ownerName, stamp, topicDir, writeAtomic, type Store } from "./store.ts";

export type Op = { t: string; by: string; op: string; [k: string]: unknown };
export type Body = { op: string; [k: string]: unknown };

export type Check = { n: number; cmd: string; exit: number; commit: string | null; dirty: boolean | null; ms: number; tail: string[]; t: string; remote?: boolean };
export type Item = { n: number; title: string; owner: string; state: string; ask?: string; notes: string[]; check?: Check };
export type State = {
  topic: string;
  id: string;
  title: string;
  goals: string[];
  owner: string;
  created: string;
  updated: string;
  rules: string[];
  items: Map<number, Item>;
  closed: boolean;
};

export const STATES = ["open", "doing", "waiting", "done", "dropped"];
const STALE_MS = 10_000;

export function hasTracker(store: Store, topic: string): boolean {
  return existsSync(join(topicDir(store, topic), "tracker.log"));
}

export function readLog(dir: string, writing = false): Op[] {
  const file = join(dir, "tracker.log");
  if (!existsSync(file)) return [];
  const ops: Op[] = [];
  const raw = readFileSync(file, "utf8");
  const damaged = () => new Fail("tracker.log is incomplete", "recover the log before appending, or use show to inspect readable entries");
  if (writing && raw && !raw.endsWith("\n")) throw damaged();
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      ops.push(JSON.parse(line));
    } catch {
      if (writing) throw damaged();
      // a torn line from a crashed writer; the rest of the log still holds
    }
  }
  return ops;
}

export function replay(topic: string, ops: Op[]): State | null {
  const open = ops.find((o) => o.op === "open");
  if (!open) return null;
  const s: State = {
    topic,
    id: String(open.id),
    title: String(open.title),
    goals: (open.goals as string[]) ?? [],
    owner: String(open.owner ?? ownerName()),
    created: open.t.slice(0, 10),
    updated: ops.at(-1)!.t,
    rules: [],
    items: new Map(),
    closed: false,
  };
  for (const o of ops) {
    const item = s.items.get(Number(o.n));
    if (o.op === "item.add") s.items.set(Number(o.n), { n: Number(o.n), title: String(o.title), owner: String(o.owner), state: "open", notes: [] });
    else if (o.op === "item.note" && item) item.notes.push(String(o.text));
    else if (o.op === "item.state" && item) {
      item.state = String(o.state);
      item.ask = o.ask === undefined ? undefined : String(o.ask);
    } else if (o.op === "check" && item) item.check = o as unknown as Check;
    else if (o.op === "rule") s.rules.push(String(o.text));
    else if (o.op === "close") s.closed = true;
  }
  return s;
}

function lock(dir: string): string {
  const path = join(dir, ".tracker.lock");
  const start = Date.now();
  for (;;) {
    try {
      mkdirSync(path);
      return path;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    try {
      if (Date.now() - statSync(path).mtimeMs > STALE_MS) rmdirSync(path);
    } catch {
      // another process took or freed it first
    }
    if (Date.now() - start > 30_000) throw new Fail(`the tracker is locked by ${path}`, "remove that folder if no maestro is running, then retry");
    Bun.sleepSync(5 + Math.random() * 20);
  }
}

/**
 * Appends what build returns to the topic's log and re-renders tracker.md, all under the topic's lock,
 * so item numbers are unique and tracker.md never lags the log. common and machine open on first need.
 */
export function update(store: Store, topic: string, by: string, build: (s: State | null) => Body[], opening = false): State {
  if (!opening && !RESERVED.includes(topic) && !hasTracker(store, topic))
    throw new Fail(`topic ${topic} has no tracker`, `maestro new tracker "<title>" --topic ${topic}`);
  const dir = ensureTopic(store, topic);
  const held = lock(dir);
  try {
    const ops = readLog(dir, true);
    const fresh: Op[] = [];
    const add = (b: Body) => {
      const op = { t: stamp(), by, ...b } as Op;
      appendFileSync(join(dir, "tracker.log"), JSON.stringify(op) + "\n");
      fresh.push(op);
    };
    if (!ops.length && !opening) add({ op: "open", id: newId(store), title: topic, goals: [], owner: ownerName() });
    for (const b of build(replay(topic, [...ops, ...fresh]))) add(b);
    const all = [...ops, ...fresh];
    const state = replay(topic, all)!;
    writeAtomic(join(dir, "tracker.md"), render(state, all));
    return state;
  } finally {
    rmdirSync(held);
  }
}

function short(commit: unknown): string {
  return typeof commit === "string" ? commit.slice(0, 9) : "no commit";
}

export function checkLine(c: Check): string {
  return `exit ${c.exit} at ${short(c.commit)}${c.dirty ? " (dirty)" : ""}, ${c.remote ? "remote" : `${(c.ms / 1000).toFixed(1)} s`}: ${c.cmd}`;
}

function summary(o: Op): string {
  const q = (s: unknown) => JSON.stringify(s);
  switch (o.op) {
    case "open":
      return `open ${q(o.title)}`;
    case "item.add":
      return `item.add ${o.n} ${q(o.title)} (owner ${o.owner})`;
    case "item.note":
      return `item.note ${o.n}: ${o.text}`;
    case "item.state":
      return `item.state ${o.n} ${o.state}${o.check ? ` on the check at ${short(o.check)}` : ""}${o.statement ? ` on the statement ${q(o.statement)}` : ""}${o.ask ? ` asking ${q(o.ask)}` : ""}`;
    case "rule":
      return `rule: ${o.text}`;
    case "check":
      return `check ${o.n} ${checkLine(o as unknown as Check)}`;
    case "artifact.new":
      return `artifact.new ${o.id} ${o.kind} ${q(o.title)}${o.for ? ` for #${o.for}` : ""}`;
    case "artifact.done":
      return `artifact.done ${o.id} ${o.kind} ${q(o.title)} from ${o.topic}, ${o.files} file${o.files === 1 ? "" : "s"}${(o.kept as string[]).length ? `, kept ${(o.kept as string[]).join(" ")}` : ""}${o.said ? `, said ${q(o.said)}` : ""}`;
    case "artifact.promote":
      return `artifact.promote ${o.id}`;
    case "refresh":
      return `refresh ${o.id}: ${o.text}`;
    case "close":
      return `close${o.topic ? ` ${o.topic}` : ""}`;
    case "note":
      return `note: ${o.text}`;
    case "pack":
      return `pack ${o.id} of ${(o.items as number[]).map((n) => "#" + n).join(", ")}${o.to ? `, sealed for ${(o.to as string[]).join(", ")}` : ""}`;
    default:
      return o.op;
  }
}

/** What the log says about how far an item's check can be trusted; display only. */
function signalOf(it: Item, ops: Op[]): string | null {
  const checks = ops.filter((o) => o.op === "check" && Number(o.n) === it.n) as unknown as Check[];
  const last = checks.at(-1);
  const prev = checks.at(-2);
  if (last && prev && last.exit === 0 && prev.exit !== 0 && last.commit && last.commit === prev.commit && last.dirty === false && prev.dirty === false)
    return `failed, then passed at ${short(last.commit)} with nothing changed in the tree`;
  const closed = ops.findLast((o) => o.op === "item.state" && Number(o.n) === it.n);
  if (it.state === "done" && closed?.check && checks.every((c) => c.exit === 0)) return "closed on a check never seen failing";
  return null;
}

export function render(s: State, ops: Op[]): string {
  const header = formatHeader({
    id: s.id,
    kind: "tracker",
    life: "living",
    reader: "all",
    serves: s.topic,
    status: s.closed ? "closed" : "open",
    created: s.created,
    owner: s.owner,
    refreshed: s.updated.slice(0, 10),
  });
  const text = renderItems(s, ops, "file");
  return header + text + "\n\n" + logHint(s, ops) + "\n";
}

export function logHint(s: State, ops: Op[]): string {
  return `${ops.length} log lines: maestro show ${s.topic} --log`;
}

export function renderLog(ops: Op[]): string {
  return [...ops].reverse().map((o) => `- ${o.t} ${o.by}: ${summary(o)}`).join("\n");
}

export function renderItems(s: State, ops: Op[], view: "file" | "short" | "all" | number): string {
  const out = [`# ${s.title}`];
  if (view === "file") out.push("Generated from tracker.log. Edits here are overwritten. Change it with maestro item, rule and check.");
  if (typeof view === "number") {
    if (!s.items.has(view)) throw new Fail(`topic ${s.topic} has no item ${view}`, `maestro show ${s.topic}`);
  } else {
    out.push("", "## Goals", "");
    out.push(...(s.goals.length ? s.goals.map((g) => `- ${g}`) : ["(none)"]), "", "## Rules", "");
    out.push(...(s.rules.length ? s.rules.map((r, i) => `R${i + 1}. ${r}`) : ["(none)"]), "", "## Items", "");
    if (!s.items.size) out.push("(none)");
  }
  let done = 0, dropped = 0;
  for (const it of s.items.values()) {
    if (typeof view === "number" && it.n !== view) continue;
    if (view === "short" && it.state === "done") { done++; continue; }
    if (view === "short" && it.state === "dropped") { dropped++; continue; }
    const events = ops.filter((o) => Number(o.n) === it.n);
    const date = view === "file" ? "" : " " + events.at(-1)!.t.slice(0, 10);
    out.push(`#${it.n} ${it.state.padEnd(7)} ${it.title} (owner ${it.owner})${date}`);
    if (it.ask) out.push(`    ask: ${it.ask}`);
    if (typeof view === "number" || view === "all") {
      for (const o of events) {
        if (o.op === "item.note") out.push(`    note ${o.t.slice(0, 10)}: ${o.text}`);
        if (o.op === "item.state" && o.statement) out.push(`    statement: ${o.statement}`);
      }
    } else if (it.notes.length) {
      const note = it.notes.at(-1)!;
      const chars = Array.from(note);
      out.push(`    note: ${view === "short" && chars.length > 200 ? chars.slice(0, 200).join("") + "…" : note}`);
    }
    if (it.check) out.push(`    check: ${checkLine(it.check)}`);
    if (typeof view === "number" && it.check) out.push(...it.check.tail.map((line) => `      ${line}`));
    const signal = signalOf(it, events);
    if (signal) out.push(`    signal: ${signal}`);
  }
  if (done || dropped) out.push(`${done} done, ${dropped} dropped`);
  return out.join("\n");
}
