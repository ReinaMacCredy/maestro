/**
 * maestro migrate: an old install's SQLite store into plain files, and its hooks, skills and runtime to the Trash.
 * Without --apply it only prints what it would do. The data part only ever creates files, and never overwrites one.
 */
import { Database, constants } from "bun:sqlite";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Fail, INSTALL_LINE, ensureTopic, formatHeader, home, homeStore, moveToTrash, newId, ownerName, register, resolveStore, stamp, type Store } from "./store.ts";
import { artifactName, inside } from "./new.ts";
import { expand } from "./read.ts";
import { update, type Body } from "./tracker.ts";

type Row = Record<string, string | number | null>;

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


type Counts = Record<"exported" | "carried" | "decisions" | "refs" | "missing" | "sources" | "rows" | "trashed" | "hooks" | "blocks", number>;

/** One store's run: each act prints its line and changes something only with --apply. */
class Plan {
  lines: string[] = [];
  constructor(
    readonly apply: boolean,
    readonly n: Counts,
  ) {}
  say(line: string): void {
    this.lines.push(line);
  }
  act(would: string, did: string, fn: () => void): void {
    this.lines.push(this.apply ? did : would);
    if (this.apply) fn();
  }
  trash(path: string, why = ""): void {
    this.n.trashed++;
    this.act(`would move to Trash: ${path}${why}`, `moved to Trash: ${path}${why}`, () => moveToTrash(path));
  }
}

/** The old store's records written to old/; returns whether this run wrote them (or would). */
function exportData(store: Store, hub: boolean, since: string, by: string, plan: Plan): boolean {
  const ownerDir = hub ? store.dir : store.owner!;
  const db = join(ownerDir, ".maestro", "store.db");
  if (!existsSync(db)) {
    if (existsSync(join(ownerDir, ".maestro", "maestro.db")))
      throw new Fail(`${ownerDir} has only maestro.db, so its store predates store.db`, "run the old CLI's own `maestro migrate` there first, then this again");
    plan.say(`no old store at ${db}; nothing to export`);
    return false;
  }
  const old = join(hub ? store.dir : join(ownerDir, ".maestro"), "old");
  const names = ["work.md", "decisions.md", hub ? "memory.md" : "topic-folders.tsv"];
  const there = names.filter((n) => existsSync(join(old, n)));
  if (there.length === names.length) {
    plan.say(`data already exported to ${old}; skipped`);
    return false;
  }
  if (there.length)
    throw new Fail(`${old} has ${there.join(" and ")} but not the rest`, `an export stopped part way; it never overwrites, so move ${old} away and run again`);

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
  const owner = ownerName();

  const files: [string, string][] = [
    [join(old, "work.md"), workMd(hub ? "the Hub" : store.name, work, notes)],
    [join(old, "decisions.md"), decisionsMd(hub ? "the Hub" : store.name, decisions)],
    hub ? [join(old, "memory.md"), memoryMd(gone, facts.filter((f) => f.state !== "active"))] : [join(old, "topic-folders.tsv"), ["name\tnewest_days\tkeep_bytes\tgo_bytes\topen_work\tnot_pushed", ...rows].join("\n") + "\n"],
  ];
  const machine = join(store.dir, "topic", "machine");
  const { apply } = plan;
  for (const [p] of files) plan.say(`${apply ? "wrote" : "would write"} ${p}`);
  for (const w of carried) plan.say(`${apply ? "carried" : "would carry"} into common: ${line(`${w.id} ${w.title}`)}`);
  for (const f of own) plan.say(`${apply ? "made" : "would make"} a ref in ${machine}: ${line(f.description) || f.slug}`);
  for (const d of newDirs) plan.say(`${apply ? "added" : "would add"} to sources: ${d}`);
  Object.assign(plan.n, {
    exported: plan.n.exported + work.length,
    carried: plan.n.carried + carried.length,
    decisions: plan.n.decisions + decisions.length,
    refs: plan.n.refs + own.length,
    missing: plan.n.missing + gone.length,
    sources: plan.n.sources + newDirs.length,
    rows: plan.n.rows + rows.length,
  });
  if (!apply) return true;

  mkdirSync(old, { recursive: true });
  for (const [p, text] of files) writeFileSync(p, text, { flag: "wx" });
  if (carried.length)
    update(store, "common", by, (s) => {
      let n = Math.max(0, ...s!.items.keys());
      return carried.flatMap((w) => {
        const cp = checkpoint(w);
        const add: Body = { op: "item.add", n: ++n, title: line(`${w.id} ${w.title}`), owner };
        return cp ? [add, { op: "item.note", n, text: cp }] : [add];
      });
    });
  if (hub) mkdirSync(join(store.dir, "topic"), { recursive: true });
  else register(store);
  for (const f of own) {
    const id = newId(store);
    const title = line(f.description) || String(f.slug);
    const header = formatHeader({ id, kind: "ref", life: "living", reader: "all", serves: "machine", status: "open", created: String(f.created_at).slice(0, 10), owner, refreshed: String(f.updated_at).slice(0, 10) });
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
  return true;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isMaestroHook = (h: unknown) => isObject(h) && typeof h.command === "string" && h.command.includes("maestro-record.ts");

/** config without the old maestro hook handlers, and how many went; a group, event or hooks object emptied by that goes too, anything else stays. */
function withoutMaestroHooks(config: Record<string, unknown>): { rest: Record<string, unknown>; removed: number } {
  if (!isObject(config.hooks)) return { rest: config, removed: 0 };
  let removed = 0;
  const hooks: Record<string, unknown> = {};
  for (const [event, groups] of Object.entries(config.hooks)) {
    if (!Array.isArray(groups)) {
      hooks[event] = groups;
      continue;
    }
    const before = removed;
    const kept = groups.flatMap((g) => {
      if (!isObject(g) || !Array.isArray(g.hooks)) return [g];
      const handlers = g.hooks.filter((h) => !isMaestroHook(h));
      if (handlers.length === g.hooks.length) return [g];
      removed += g.hooks.length - handlers.length;
      return handlers.length ? [{ ...g, hooks: handlers }] : [];
    });
    if (kept.length || removed === before) hooks[event] = kept;
  }
  if (!removed) return { rest: config, removed };
  const { hooks: _, ...others } = config;
  return { rest: Object.keys(hooks).length ? { ...config, hooks } : others, removed };
}

/** The old hook scripts and the hook entries that run them, under root. */
function unhook(root: string, plan: Plan): void {
  for (const tool of [".claude", ".codex"]) {
    const script = join(root, tool, "hooks", "maestro-record.ts");
    if (existsSync(script)) plan.trash(script);
  }
  for (const file of [join(root, ".claude", "settings.json"), join(root, ".codex", "hooks.json")]) {
    if (!existsSync(file)) continue;
    let config: unknown;
    try {
      config = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      plan.say(`left alone: ${file} does not parse as JSON`);
      continue;
    }
    if (!isObject(config)) continue;
    const { rest, removed } = withoutMaestroHooks(config);
    if (!removed) continue;
    plan.n.hooks += removed;
    if (!Object.keys(rest).length) plan.trash(file, ", which holds only maestro hooks");
    else plan.act(`would remove ${removed} maestro hook handlers from ${file}`, `removed ${removed} maestro hook handlers from ${file}`, () => writeFileSync(file, JSON.stringify(rest, null, 2) + "\n"));
  }
}

const BLOCK = /\n*<!-- maestro:begin -->[\s\S]*?<!-- maestro:end -->\n*/g;

/** The maestro block out of the repository's AGENTS.md and CLAUDE.md; a file left blank goes to the Trash. */
function unblock(root: string, plan: Plan): void {
  const seen = new Set<string>();
  for (const name of ["AGENTS.md", "CLAUDE.md"]) {
    if (!existsSync(join(root, name))) continue;
    const file = realpathSync(join(root, name));
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    let found = false;
    const left = text.replace(BLOCK, (m, at: number) => {
      found = true;
      return at === 0 ? "" : at + m.length === text.length ? "\n" : "\n\n";
    });
    if (!found) continue;
    plan.n.blocks++;
    if (!left.trim()) plan.trash(file, ", which holds only the maestro block");
    else plan.act(`would remove the maestro block from ${file}`, `removed the maestro block from ${file}`, () => writeFileSync(file, left));
  }
}

function listed(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter(Boolean) : [];
}

/** The main checkout that holds path, or path itself when git does not know it. */
function ownerOf(path: string): string {
  return realpathSync(resolveStore(path, false).owner ?? path);
}

/** What the old install left on the machine, outside any repository. */
function clearMachine(plan: Plan, moved: Set<string>): void {
  const h = home();
  const hub = join(h, "maestro");
  const skills = [join(hub, "skills"), join(realpathSync(h), "maestro", "skills")];
  for (const tool of [".claude", ".codex"]) {
    const dir = join(h, tool, "skills");
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const link = join(dir, name);
      if (!lstatSync(link).isSymbolicLink()) continue;
      const target = resolve(dir, readlinkSync(link));
      if (skills.some((s) => inside(target, s))) plan.trash(link);
    }
  }
  if (existsSync(skills[0]!)) plan.trash(skills[0]!);
  for (const name of ["AGENTS.md", "CLAUDE.md", "ANTI_PATTERN.md", "IDENTITY.md", "PRINCIPLES.md", "WORKFLOW.md"]) if (existsSync(join(hub, name))) plan.trash(join(hub, name));
  const owner = join(hub, "OWNER.md");
  const kept = join(hub, "old", "OWNER.md");
  if (existsSync(owner) && existsSync(kept)) plan.say(`left alone: ${owner}, because ${kept} already exists`);
  else if (existsSync(owner))
    plan.act(`would move ${owner} to ${kept}`, `moved ${owner} to ${kept}`, () => {
      mkdirSync(dirname(kept), { recursive: true });
      renameSync(owner, kept);
    });
  unhook(hub, plan);
  const registry = join(hub, "registry");
  const left = listed(registry).filter((p) => existsSync(p) && !moved.has(ownerOf(p)) && !existsSync(join(ownerOf(p), ".maestro", "old", "work.md")));
  if (existsSync(registry)) {
    if (!left.length) plan.trash(registry);
    else {
      plan.say(`kept ${registry}, which lists repositories not migrated yet:`);
      for (const p of left) plan.say(`still to migrate: ${p}`);
    }
  }
  const runsRuntime = (shim: string) => existsSync(shim) && statSync(shim).isFile() && readFileSync(shim, "utf8").includes(".maestro/runtime");
  const runtime = join(h, ".maestro", "runtime");
  const shim = join(h, ".local", "bin", "maestro");
  const legacy = join(h, ".local", "bin", "maestro-legacy");
  const old = [runtime, join(h, ".maestro", "source.json")].filter((p) => existsSync(p));
  if (runsRuntime(legacy)) old.push(legacy);
  for (const p of old) {
    // the old updater swaps a branch checkout's code into the runtime, so after the bridge it holds this CLI and the old shim imports it
    if (p === runtime && !existsSync(join(runtime, "src", "kernel")) && runsRuntime(shim))
      plan.say(`kept ${runtime}: it holds this maestro, which ${shim} still runs; the install line replaces that shim: ${INSTALL_LINE}`);
    else if (left.length) plan.say(`kept ${p}, which the old CLI needs until every repository above is migrated`);
    else plan.trash(p);
  }
}

export type MigrateArgs = { apply: boolean; all: boolean; since?: string };

/** Migrates the store the command runs in (or, with --all, every listed one and then the Hub); returns the exit code. */
export function cmdMigrate(current: Store, a: MigrateArgs, by: string, out: (text: string) => void): number {
  const t0 = performance.now();
  const since = a.since ?? new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(since)) throw new Fail(`--since ${since} is not a date`, "maestro migrate --since YYYY-MM-DD", 2);
  const hubDir = join(home(), "maestro");
  const isHub = (dir: string) => existsSync(hubDir) && realpathSync(hubDir) === realpathSync(dir);
  const n: Counts = { exported: 0, carried: 0, decisions: 0, refs: 0, missing: 0, sources: 0, rows: 0, trashed: 0, hooks: 0, blocks: 0 };
  const moved = new Set<string>();
  let failed = 0;

  const runStore = (owner: string | null, single: boolean) => {
    const plan = new Plan(a.apply, n);
    const dir = owner ?? hubDir;
    plan.say(a.apply ? `migrating ${dir}` : `dry run on ${dir}; add --apply to write`);
    try {
      if (owner) {
        const store: Store = { dir: join(owner, ".maestro"), owner, name: basename(owner), checkout: null };
        if (exportData(store, false, since, by, plan)) moved.add(realpathSync(owner));
        unhook(owner, plan);
        unblock(owner, plan);
      } else {
        exportData(homeStore(), true, since, by, plan);
        clearMachine(plan, moved);
      }
    } catch (e) {
      out(plan.lines.join("\n"));
      if (single) throw e;
      const why = e instanceof Fail ? `${e.what}; ${e.fix}` : (e as Error).message;
      process.stderr.write(`maestro: migrate ${dir}: ${why}\n`);
      failed++;
      return;
    }
    out(plan.lines.join("\n"));
  };

  if (a.all) {
    const seen = new Set<string>();
    for (const p of [...listed(join(hubDir, "registry")), ...listed(join(hubDir, "stores"))]) {
      if (!existsSync(p)) {
        out(`gone, skipped: ${p}`);
        continue;
      }
      const owner = ownerOf(p);
      if (seen.has(owner) || isHub(owner)) continue;
      seen.add(owner);
      runStore(owner, false);
    }
    runStore(null, false);
  } else runStore(current.owner && !isHub(current.owner) ? current.owner : null, true);

  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  out(
    `items exported ${n.exported}, items carried ${n.carried}, decisions exported ${n.decisions}, facts turned into refs ${n.refs}, facts with a missing source ${n.missing}, source directories registered ${n.sources}, topic rows written ${n.rows}, moved to Trash ${n.trashed}, hook handlers removed ${n.hooks}, blocks removed ${n.blocks}, ${secs} s`,
  );
  return failed ? 1 : 0;
}
