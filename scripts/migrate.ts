/**
 * One-time migration of an old SQLite store into the plain-file layout; deleted once every store has moved.
 *   bun scripts/migrate.ts <store owner directory> [--hub] [--apply] [--since YYYY-MM-DD]
 * Without --apply it only prints what it would write. It only ever creates files, and refuses to overwrite one.
 */
import { Database, constants } from "bun:sqlite";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Fail, ensureTopic, formatHeader, home, homeStore, newId, register, stamp, who, type Store } from "../src/store.ts";
import { artifactName } from "../src/new.ts";
import { expand } from "../src/read.ts";
import { update, type Body } from "../src/tracker.ts";

type Row = Record<string, string | number | null>;

const USAGE = "bun scripts/migrate.ts <store owner directory> [--hub] [--apply] [--since YYYY-MM-DD]";
const DAY = 86_400_000;
const KEEP = [".md", ".txt", ".html", ".sh", ".py", ".patch", ".diff"];

const line = (s: unknown) => String(s ?? "").replace(/\s*\n\s*/g, " ").trim();
const indent = (s: unknown) => String(s).replace(/\n/g, "\n    ");

/** A sqlite backup of a live store is WAL-mode with no -shm, and a read-only open would create one; with no WAL content the main file is whole, so open it immutable. */
function openDb(path: string): Database {
  const wal = path + "-wal";
  if (existsSync(wal) && lstatSync(wal).size > 0) return new Database(path, { readonly: true });
  // the flag is spelled out because Bun on Windows does not read a file: URI without it
  return new Database(pathToFileURL(path).href + "?immutable=1", constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI);
}

function fields(row: Row, skip: string[]): string[] {
  return Object.entries(row)
    .filter(([k, v]) => !skip.includes(k) && v !== null && v !== "")
    .map(([k, v]) => `- ${k}: ${indent(v)}`);
}

function workMd(name: string, work: Row[], notes: Row[]): string {
  const out = [`# Old work items of ${name}, exported ${stamp()}`, "", "Read-only export of the old store. Open items are marked still open at export.", ""];
  for (const w of work) {
    const open = w.state === "open" ? " (still open at export)" : "";
    out.push(`## ${w.id} ${w.state}${open} ${line(w.title)}`, "", ...fields(w, ["id", "state", "title"]));
    for (const n of notes.filter((n) => n.work_id === w.id)) out.push(`- note ${n.created_at} ${n.type}: ${indent(n.text)}`);
    out.push("");
  }
  return out.join("\n");
}

function decisionsMd(name: string, decisions: Row[]): string {
  const out = [`# Old decisions of ${name}, exported ${stamp()}`, "", "Read-only export of the old store.", ""];
  for (const d of decisions) out.push(`## ${d.id} ${d.state} ${line(d.text)}`, "", ...fields(d, ["id", "state", ...(String(d.text).includes("\n") ? [] : ["text"])]), "");
  return out.join("\n");
}

function memoryMd(gone: Row[], retired: Row[]): string {
  const out = [`# Old Hub memory facts, exported ${stamp()}`, "", "Active Claude Code mirrors whose source file is gone, then retracted and superseded facts.", ""];
  for (const f of [...gone, ...retired]) {
    const state = f.state === "active" ? "active, source gone" : String(f.state);
    out.push(`## ${f.slug} ${state} ${line(f.description)}`, "", ...fields(f, ["slug", "state", "description", "body"]), "");
    out.push(...String(f.body).split("\n").map((l) => `> ${l}`.trimEnd()), "");
  }
  return out.join("\n");
}

function checkpoint(w: Row): string | null {
  const parts = [w.checkpoint_state && line(w.checkpoint_state), w.checkpoint_next && `next: ${line(w.checkpoint_next)}`, w.checkpoint_avoid && `avoid: ${line(w.checkpoint_avoid)}`].filter(Boolean);
  if (!parts.length) return null;
  return `checkpoint: ${parts.join("; ")}${w.checkpoint_at ? ` (${String(w.checkpoint_at).slice(0, 10)})` : ""}`;
}

function sourceDirs(): string[] {
  const file = join(home(), "maestro", "sources");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter(Boolean) : [];
}

/** Lines of the files in the sources folders that say "not pushed", lowercased. */
function notPushedLines(): string[] {
  const lines: string[] = [];
  for (const dir of sourceDirs().flatMap(expand)) {
    if (!existsSync(dir)) continue;
    for (const e of readdirSync(dir, { withFileTypes: true }))
      if (e.isFile()) for (const l of readFileSync(join(dir, e.name), "utf8").toLowerCase().split("\n")) if (l.includes("not pushed")) lines.push(l);
  }
  return lines;
}

/** Newest mtime, bytes kept under the owner's rule (doc and script files in the top two levels), and total bytes. */
function tally(dir: string): { newest: number; keep: number; total: number } {
  const t = { newest: 0, keep: 0, total: 0 };
  const walk = (d: string, depth: number) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p, depth + 1);
      else {
        t.total += st.size;
        t.newest = Math.max(t.newest, st.mtimeMs);
        if (depth <= 2 && KEEP.includes(extname(e).toLowerCase())) t.keep += st.size;
      }
    }
  };
  walk(dir, 1);
  if (!t.newest) t.newest = lstatSync(dir).mtimeMs;
  return t;
}

function topicRows(store: Store, db: Database): string[] {
  const dir = join(store.dir, "topic");
  if (!existsSync(dir)) return [];
  const links = db.query("SELECT tw.slug, w.id FROM topic_work tw JOIN work w ON w.id = tw.work_id WHERE w.state = 'open' ORDER BY w.rowid").all() as Row[];
  const said = notPushedLines();
  const names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
  return names.map((name) => {
    const t = tally(join(dir, name));
    const open = links.filter((l) => l.slug === name).map((l) => l.id).join(" ") || "-";
    const pushed = said.some((l) => l.includes(name.toLowerCase())) ? "yes" : "no";
    return [name, Math.floor((Date.now() - t.newest) / DAY), t.keep, t.total - t.keep, open, pushed].join("\t");
  });
}

function main(argv: string[]): void {
  const t0 = performance.now();
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { hub: { type: "boolean" }, apply: { type: "boolean" }, since: { type: "string" } }, allowPositionals: true, strict: true });
  } catch (e) {
    throw new Fail((e as Error).message.split(". ")[0]!, USAGE, 2);
  }
  const { hub = false, apply = false } = parsed.values;
  const since = parsed.values.since ?? new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
  if (parsed.positionals.length !== 1) throw new Fail("give exactly one store owner directory", USAGE, 2);
  if (!/^\d{4}-\d\d-\d\d$/.test(since)) throw new Fail(`--since ${since} is not a date`, USAGE, 2);
  const db = join(resolve(parsed.positionals[0]!), ".maestro", "store.db");
  if (!existsSync(db)) throw new Fail(`no old store at ${db}`, USAGE);
  const dir = realpathSync(dirname(dirname(db)));
  const hubDir = join(home(), "maestro");
  const isHubDir = existsSync(hubDir) && realpathSync(hubDir) === dir;
  if (hub && !isHubDir) throw new Fail(`--hub writes to ${hubDir}, not ${dir}`, "run it with HOME set so that HOME/maestro is the Hub directory you pass");
  if (!hub && isHubDir) throw new Fail(`${dir} is the Hub`, `add --hub: ${USAGE}`);
  const store: Store = hub ? homeStore() : { dir: join(dir, ".maestro"), owner: dir, name: basename(dir), checkout: null };
  const old = join(hub ? store.dir : join(dir, ".maestro"), "old");

  const conn = openDb(db);
  const work = conn.query("SELECT * FROM work ORDER BY created_at, rowid").all() as Row[];
  const notes = conn.query("SELECT * FROM work_notes ORDER BY id").all() as Row[];
  const decisions = conn.query("SELECT * FROM decisions ORDER BY created_at, rowid").all() as Row[];
  const carried = hub ? [] : work.filter((w) => w.state === "open" && String(w.updated_at) >= since);
  const rows = hub ? [] : topicRows(store, conn);
  const facts = hub ? (conn.query("SELECT * FROM memory ORDER BY created_at, rowid").all() as Row[]) : [];
  conn.close();

  const active = facts.filter((f) => f.state === "active");
  const own = active.filter((f) => f.source !== "claude-auto");
  const mirrors = active.filter((f) => f.source === "claude-auto");
  const gone = mirrors.filter((f) => !existsSync(String(f.source_path)));
  const listed = sourceDirs();
  const newDirs = [...new Set(mirrors.filter((f) => !gone.includes(f)).map((f) => dirname(String(f.source_path))))].filter((d) => !listed.includes(d));

  const files: [string, string][] = [
    [join(old, "work.md"), workMd(hub ? "the Hub" : store.name, work, notes)],
    [join(old, "decisions.md"), decisionsMd(hub ? "the Hub" : store.name, decisions)],
    hub ? [join(old, "memory.md"), memoryMd(gone, facts.filter((f) => f.state !== "active"))] : [join(old, "topic-folders.tsv"), ["name\tnewest_days\tkeep_bytes\tgo_bytes\topen_work\tnot_pushed", ...rows].join("\n") + "\n"],
  ];
  const taken = files.find(([p]) => existsSync(p));
  if (taken) throw new Fail(`${taken[0]} already exists`, `the migration has run on this store; it never overwrites, so read ${old} or move it away first`);

  const out: string[] = [apply ? `migrating ${db}` : `dry run on ${db}; add --apply to write`];
  const verb = apply ? "wrote" : "would write";
  const machine = join(store.dir, "topic", "machine");
  for (const [p] of files) out.push(`${verb} ${p}`);
  out.push(...carried.map((w) => `${apply ? "carried" : "would carry"} into common: ${line(`${w.id} ${w.title}`)}`));
  out.push(...own.map((f) => `${apply ? "made" : "would make"} a ref in ${machine}: ${line(f.description) || f.slug}`));
  out.push(...newDirs.map((d) => `${apply ? "added" : "would add"} to sources: ${d}`));

  if (apply) {
    mkdirSync(old, { recursive: true });
    for (const [p, text] of files) writeFileSync(p, text, { flag: "wx" });
    const by = who(undefined);
    if (carried.length)
      update(store, "common", by, (s) => {
        let n = Math.max(0, ...s!.items.keys());
        return carried.flatMap((w) => {
          const cp = checkpoint(w);
          const add: Body = { op: "item.add", n: ++n, title: line(`${w.id} ${w.title}`), owner: "Reina" };
          return cp ? [add, { op: "item.note", n, text: cp }] : [add];
        });
      });
    if (hub) mkdirSync(join(store.dir, "topic"), { recursive: true });
    else register(store);
    for (const f of own) {
      const id = newId(store);
      const title = line(f.description) || String(f.slug);
      const header = formatHeader({ id, kind: "ref", life: "living", reader: "all", serves: "machine", status: "open", created: String(f.created_at).slice(0, 10), owner: "Reina", refreshed: String(f.updated_at).slice(0, 10) });
      const body = String(f.body);
      writeFileSync(join(ensureTopic(store, "machine"), artifactName(id, title, "ref") + ".md"), header + `# ${title}\n\n` + body + (body.endsWith("\n") ? "" : "\n"), { flag: "wx" });
    }
    if (newDirs.length) {
      const file = join(store.dir, "sources");
      const prior = existsSync(file) ? readFileSync(file, "utf8") : "";
      const lead = prior && !prior.endsWith("\n") ? "\n" : "";
      mkdirSync(store.dir, { recursive: true });
      appendFileSync(file, lead + newDirs.map((d) => d + "\n").join(""));
    }
  }
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  out.push(
    `items exported ${work.length}, items carried ${carried.length}, decisions exported ${decisions.length}, facts turned into refs ${own.length}, facts with a missing source ${gone.length}, source directories registered ${newDirs.length}, topic rows written ${rows.length}, ${secs} s`,
  );
  process.stdout.write(out.join("\n") + "\n");
}

try {
  main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof Fail)) throw e;
  process.stderr.write(`migrate: ${e.what}; ${e.fix}\n`);
  process.exit(e.code);
}
