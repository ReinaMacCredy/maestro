import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** A refusal: printed as `maestro: <what>; <fix>`, exit 1 (2 for usage). */
export class Fail extends Error {
  constructor(readonly what: string, readonly fix: string, readonly code = 1) {
    super(what);
  }
}

export const INSTALL_LINE = "curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh";

export const KINDS = ["tracker", "ref", "brief", "report", "decision", "prototype", "investigation"] as const;
export const RESERVED = ["common", "machine"];

export type Store = {
  dir: string; // the .maestro folder, or $HOME/maestro
  owner: string | null; // main checkout root; null for the home store
  name: string;
  checkout: string | null; // root of the checkout the command runs in
};

export type Fields = Record<string, string>;

export type Artifact = {
  id: string;
  fields: Fields;
  body: string;
  title: string;
  topic: string;
  file: string; // the file holding the header
  root: string; // the file itself, or the folder of a folder artifact
  folder: boolean;
};

export function home(): string {
  return (process.platform === "win32" ? process.env.USERPROFILE : process.env.HOME) || homedir();
}

export function homeStore(checkout: string | null = null): Store {
  return { dir: join(home(), "maestro"), owner: null, name: "home", checkout };
}

export function git(cwd: string, ...args: string[]): string | null {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? r.stdout.toString().trim() : null;
}

export function resolveStore(cwd: string, useHome: boolean): Store {
  const out = git(cwd, "rev-parse", "--show-toplevel", "--git-common-dir");
  const [top, common] = out?.split("\n") ?? [];
  if (!top || !common) return homeStore();
  // git prints C:/x on Windows; resolve gives the native form every other path here has
  const checkout = resolve(top);
  if (useHome) return homeStore(checkout);
  const owner = dirname(resolve(cwd, common));
  return { dir: join(owner, ".maestro"), owner, name: basename(owner), checkout };
}

/** The machine topic always lives in the home store. */
export function storeForTopic(store: Store, topic: string): Store {
  return topic === "machine" && store.owner ? homeStore(store.checkout) : store;
}

const storesFile = () => join(home(), "maestro", "stores");

export function register(store: Store): void {
  if (!store.owner) return;
  const file = storesFile();
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  if (lines.includes(store.owner)) return;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, store.owner + "\n");
}

/** Every listed store that still exists (dropping the others from the file), plus the home store when it has topics, plus the caller's own store when nothing has registered it yet. */
export function allStores(current?: Store): Store[] {
  const file = storesFile();
  const listed = existsSync(file) ? [...new Set(readFileSync(file, "utf8").split("\n").filter(Boolean))] : [];
  const alive = listed.filter((p) => existsSync(p));
  if (alive.length !== listed.length) writeAtomic(file, alive.map((p) => p + "\n").join(""));
  const stores: Store[] = alive.map((owner) => ({ dir: join(owner, ".maestro"), owner, name: basename(owner), checkout: null }));
  if (existsSync(join(home(), "maestro", "topic"))) stores.push(homeStore());
  if (current && existsSync(current.dir) && !stores.some((s) => s.dir === current.dir)) stores.unshift(current);
  return stores;
}

export function writeAtomic(path: string, text: string): void {
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function slug(text: string, max = Infinity): string {
  const s = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.slice(0, max).replace(/-+$/, "");
}

export function topicSlug(raw: string): string {
  const s = slug(raw);
  if (!s || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(s)) throw new Fail(`"${raw}" is not a topic name`, "use lowercase letters, digits and -, as in --topic win-tab-flicker", 2);
  return s;
}

/** The topic whose folder holds cwd, if any. */
export function topicAt(store: Store, cwd: string): string | null {
  const rel = relative(join(store.dir, "topic"), cwd);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel.split(sep)[0] ?? null;
}

export function topicDir(store: Store, topic: string): string {
  return join(store.dir, "topic", topic);
}

/** Creates the topic folder and lists the store; every writing command goes through here. */
export function ensureTopic(store: Store, topic: string): string {
  const dir = topicDir(store, topic);
  mkdirSync(dir, { recursive: true });
  register(store);
  return dir;
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? "+" : "-"}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

export const today = () => stamp().slice(0, 10);

/** The person the stores are kept for: $MAESTRO_OWNER, else the first non-blank line of ~/maestro/owner, else the login name. */
export function ownerName(): string {
  const set = process.env.MAESTRO_OWNER?.trim();
  if (set) return set;
  const file = join(home(), "maestro", "owner");
  const first = existsSync(file) ? readFileSync(file, "utf8").split("\n").map((l) => l.trim()).find(Boolean) : undefined;
  return first ?? userInfo().username;
}

export function who(flag: string | undefined): string {
  return flag || process.env.MAESTRO_BY || `${userInfo().username}@${hostname()}`;
}

export function isId(s: string): boolean {
  return /^a\d{6}-[a-z0-9]{4}$/.test(s);
}

const ID_CHARS = "abcdefghjkmnpqrstvwxyz23456789";

export function newId(store: Store): string {
  const taken = new Set(scanStore(store).map((a) => a.id));
  for (const t of trackerHeaders(store)) taken.add(t);
  for (;;) {
    const d = today();
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => ID_CHARS[b % ID_CHARS.length]).join("");
    const id = `a${d.slice(2, 4)}${d.slice(5, 7)}${d.slice(8, 10)}-${rand}`;
    if (!taken.has(id)) return id;
  }
}

export function parseHeader(text: string): { fields: Fields; body: string } | null {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return null;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return null;
  const fields: Fields = {};
  for (const line of lines.slice(1, end)) {
    const i = line.indexOf(":");
    if (i > 0) fields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!fields.id || !fields.kind) return null;
  return { fields, body: lines.slice(end + 1).join("\n") };
}

export function formatHeader(fields: Fields): string {
  return "---\n" + Object.entries(fields).map(([k, v]) => `${k}: ${v}\n`).join("") + "---\n";
}

export function titleOf(body: string): string {
  return body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "";
}

function readArtifact(file: string, root: string, topic: string, folder: boolean): Artifact | null {
  const parsed = parseHeader(readFileSync(file, "utf8"));
  if (!parsed) return null;
  const id = parsed.fields.id!;
  return { id, ...parsed, title: titleOf(parsed.body), topic, file, root, folder };
}

export function topics(store: Store): string[] {
  const dir = join(store.dir, "topic");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
}

export type TopicScan = { dir: string; tracker: boolean; artifacts: Artifact[]; unregistered: string[] };

/** Reads only the top of a topic and the index.md of its folders; never scratch/ or attachments. */
export function scanTopic(store: Store, topic: string): TopicScan {
  const dir = topicDir(store, topic);
  const scan: TopicScan = { dir, tracker: false, artifacts: [], unregistered: [] };
  if (!existsSync(dir)) return scan;
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith(".") || (e.name === "scratch" && e.isDirectory())) continue;
    if (e.name === "tracker.log" || e.name === "tracker.md") {
      scan.tracker ||= e.name === "tracker.log";
      continue;
    }
    const path = join(dir, e.name);
    let a: Artifact | null = null;
    if (e.isFile() && e.name.endsWith(".md")) a = readArtifact(path, path, topic, false);
    else if (e.isDirectory() && existsSync(join(path, "index.md"))) a = readArtifact(join(path, "index.md"), path, topic, true);
    if (a) scan.artifacts.push(a);
    else scan.unregistered.push(e.name);
  }
  return scan;
}

export function scanStore(store: Store): Artifact[] {
  return topics(store).flatMap((t) => scanTopic(store, t).artifacts);
}

function trackerHeaders(store: Store): string[] {
  return topics(store)
    .map((t) => join(topicDir(store, t), "tracker.md"))
    .filter((f) => existsSync(f))
    .map((f) => parseHeader(readFileSync(f, "utf8"))?.fields.id ?? "");
}

export function findArtifact(store: Store, id: string): Artifact {
  const a = scanStore(store).find((x) => x.id === id);
  if (!a) throw new Fail(`no artifact ${id} in ${store.dir}`, `maestro search ${id} shows where it lives; run from that repository, or add --home`);
  return a;
}

export function writeArtifact(a: Artifact): void {
  writeAtomic(a.file, formatHeader(a.fields) + a.body);
}

export function sizeOf(path: string): { files: number; bytes: number } {
  const st = lstatSync(path);
  if (!st.isDirectory()) return { files: 1, bytes: st.size };
  let files = 0;
  let bytes = 0;
  for (const e of readdirSync(path)) {
    const s = sizeOf(join(path, e));
    files += s.files;
    bytes += s.bytes;
  }
  return { files, bytes };
}

export function fmtSize(b: number): string {
  if (b < 1000) return `${b} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = b / 1000;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

/** A name under dir that nothing uses yet: base, then "base 2", "base 3", ... */
export function freeName(dir: string, base: string): string {
  const taken = (n: string) => {
    try {
      lstatSync(join(dir, n));
      return true;
    } catch {
      return false;
    }
  };
  let name = base;
  for (let i = 2; taken(name); i++) name = `${base} ${i}`;
  return join(dir, name);
}

function move(path: string, dest: string): string {
  try {
    renameSync(path, dest);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    cpSync(path, dest, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    rmSync(path, { recursive: true, force: true });
  }
  return dest;
}

function moveInto(trash: string, path: string): string {
  mkdirSync(trash, { recursive: true });
  return move(path, freeName(trash, basename(path)));
}

/** The home trash of the FreeDesktop.org Trash specification 1.0: the info file is created first and exclusively, then the move. */
function xdgTrash(path: string): string {
  const data = process.env.XDG_DATA_HOME;
  const trash = join(data && isAbsolute(data) ? data : join(home(), ".local", "share"), "Trash");
  const files = join(trash, "files");
  const info = join(trash, "info");
  mkdirSync(files, { recursive: true });
  mkdirSync(info, { recursive: true });
  const abs = resolve(path);
  const text = `[Trash Info]\nPath=${abs.split("/").map(encodeURIComponent).join("/")}\nDeletionDate=${stamp().slice(0, 19)}\n`;
  for (let i = 1; ; i++) {
    const dest = i === 1 ? join(files, basename(abs)) : join(files, `${basename(abs)} ${i}`);
    if (freeName(files, basename(dest)) !== dest) continue;
    try {
      writeFileSync(join(info, basename(dest) + ".trashinfo"), text, { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw e;
    }
    return move(abs, dest);
  }
}

function recycleBin(path: string): string {
  const abs = resolve(path);
  const fs = "[Microsoft.VisualBasic.FileIO.FileSystem]";
  const script = `Add-Type -AssemblyName Microsoft.VisualBasic; $p = $env:MAESTRO_TRASH_ITEM; if (Test-Path -LiteralPath $p -PathType Container) { ${fs}::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } else { ${fs}::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }`;
  const r = Bun.spawnSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, MAESTRO_TRASH_ITEM: abs }, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
  if (r.exitCode !== 0 || existsSync(abs))
    throw new Fail(`could not move ${abs} to the Recycle Bin${r.stderr.toString().trim() ? `: ${r.stderr.toString().trim().split(/\r?\n/)[0]}` : ""}`, "set MAESTRO_TRASH to a folder that takes it instead, or move it by hand");
  return `Recycle Bin: ${abs}`;
}

/** Moves path to the system's Trash and returns where it went; MAESTRO_TRASH names a folder to use instead. */
export function moveToTrash(path: string): string {
  const own = process.env.MAESTRO_TRASH;
  if (own) return moveInto(own, path);
  if (process.platform === "win32") return recycleBin(path);
  if (process.platform === "darwin") return moveInto(join(home(), ".Trash"), path);
  return xdgTrash(path);
}

export function realCwd(): string {
  return realpathSync(process.cwd());
}
