import {
  closeSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Fail, topicSlug } from "./store.ts";

export const kinds = [
  "principle",
  "goal",
  "decision",
  "rule",
  "architecture",
  "spec",
  "plan",
  "rationale",
  "observation",
  "experiment",
] as const;
export type Entry = {
  domain: string;
  kind: (typeof kinds)[number];
  id: string;
  title: string;
  body: string;
  rationale?: string;
  alternatives?: string;
  owner?: string;
  key?: string;
  mode?: string;
  platform?: string;
  sources?: string[];
  links?: string[];
  replaces?: string[];
  hypothesis?: string;
  revisit?: string;
  limitations?: string;
  condition?: string;
  test?: string;
  runner?: string;
  commit?: string;
  count?: number;
  outcome?: string;
  elapsedMs?: number;
  firstFailureMs?: number;
  source?: string;
  observedAt?: string;
  method?: string;
};
export type Fact = Entry & { path: string; version: string; status: string; reviewedBase?: string; applicability?: string };
export function slugOk(s: unknown): s is string {
  return typeof s === "string" && /^[a-z0-9][a-z0-9-]*$/.test(s) && topicSlug(s) === s;
}
const invalid = () => new Fail("invalid project record", "use record <domain> <kind> <id> --stdin with JSON title and body", 2);
const text = (s: unknown): s is string => typeof s === "string" && !!s.trim() && !/[\0\x1b]/.test(s);
const fields = [
  "title",
  "body",
  "rationale",
  "alternatives",
  "owner",
  "key",
  "mode",
  "platform",
  "hypothesis",
  "revisit",
  "limitations",
  "condition",
  "test",
  "runner",
  "commit",
  "outcome",
  "source",
  "observedAt",
  "method",
];
function entry(domain: string, kind: string, id: string, value: unknown): Entry {
  if (!slugOk(domain) || !slugOk(id) || !kinds.some((k) => k === kind) || !value || typeof value !== "object" || Array.isArray(value))
    throw invalid();
  for (const [key, v] of Object.entries(value)) {
    if (fields.includes(key)) {
      if (!text(v)) throw invalid();
    } else if (["elapsedMs", "firstFailureMs", "count"].includes(key)) {
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw invalid();
    } else if (["sources", "links", "replaces"].includes(key)) {
      if (!Array.isArray(v) || !v.every(key === "sources" ? text : slugOk) || new Set(v).size !== v.length) throw invalid();
    } else throw invalid();
  }
  const e = { ...value, domain, kind, id } as Entry;
  if (
    !text(e.title) ||
    !text(e.body) ||
    /[\r\n]/.test(e.title) ||
    (e.mode && !["may", "must", "must-not", "context"].includes(e.mode))
  )
    throw invalid();
  if (e.platform && !slugOk(e.platform)) throw invalid();
  if (
    e.kind === "observation" &&
    (!e.test ||
      !e.source ||
      !e.runner ||
      !e.commit ||
      !/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(e.commit) ||
      e.count === undefined ||
      !["pass", "fail", "setup_error", "skipped"].includes(e.outcome ?? ""))
  )
    throw invalid();
  if (e.firstFailureMs !== undefined && (e.outcome !== "fail" || e.elapsedMs === undefined || e.firstFailureMs > e.elapsedMs))
    throw invalid();
  if (e.kind === "experiment" && (!e.hypothesis || !e.revisit)) throw invalid();
  return e;
}

function markdown(e: Entry) {
  const { domain, kind, id, title, body, ...meta } = e;
  return "# " + title + "\n\n```maestro\n" + JSON.stringify({ domain, kind, id, ...meta }, null, 2) + "\n```\n\n" + body.trim() + "\n";
}
export function parseRecord(path: string, raw: string) {
  const m = /^# ([^\n]+)\n\n```maestro\n([\s\S]*?)\n```\n\n([\s\S]+)$/.exec(raw.replaceAll("\r\n", "\n"));
  if (!m) throw invalid();
  const { domain, id, kind, ...meta } = JSON.parse(m[2]!);
  if (path !== `maestro/${domain}/${id}.md`) throw invalid();
  return entry(domain, kind, id, { ...meta, title: m[1], body: m[3]!.trim() });
}

function unsafe() {
  return new Fail("unsafe or inaccessible project path", "use a regular file inside the selected checkout without links");
}
export function plain(root: string, path: string, limit = 1000000): string {
  const parts = path.split("/");
  let file = root;
  for (const part of parts) {
    if (!part || part === "." || part === ".." || /[\\:]/.test(part)) throw unsafe();
    file = join(file, part);
    if (lstatSync(file).isSymbolicLink()) throw unsafe();
  }
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw unsafe();
  const fd = openSync(file, "r");
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) throw unsafe();
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

export async function record(root: string, args: string[], save: boolean) {
  if (args.length !== 3) throw invalid();
  let data: unknown;
  try {
    data = JSON.parse(await Bun.stdin.text());
  } catch {
    throw invalid();
  }
  const e = entry(args[0]!, args[1]!, args[2]!, data);
  const content = markdown(e);
  if (Buffer.byteLength(content) > 1000000) throw invalid();
  if (!save) return content;
  let dir = root;
  for (const name of ["maestro", e.domain]) {
    dir = join(dir, name);
    try {
      mkdirSync(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    if (!lstatSync(dir).isDirectory()) throw unsafe();
  }
  const relative = `maestro/${e.domain}/${e.id}.md`,
    dest = join(root, relative);
  const temp = join(dir, "." + randomUUID() + ".tmp");
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      linkSync(temp, dest);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST")
        throw new Fail("cannot publish without overwriting", "use the Markdown preview and your editor");
    }
  } finally {
    unlinkSync(temp);
  }
  let saved: string;
  try {
    saved = plain(root, relative);
    parseRecord(relative, saved);
  } catch {
    throw new Fail("record could not be confirmed", "inspect " + relative + " before retrying with the same ID");
  }
  if (saved !== content) throw new Fail("record ID already has different content", "review " + relative + " or choose a new ID");
  return dest;
}
