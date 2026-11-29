import { Database } from "bun:sqlite";
import { existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Cli, CliError } from "../kernel/cli.ts";
import { Events } from "../kernel/events.ts";
import { Loader } from "../kernel/loader.ts";
import { EventLog } from "../kernel/log.ts";
import { olderStorePath, resolveStoreLocation, Store } from "../kernel/store.ts";
import { resolveHubRoom, samePath } from "./home.ts";
import { refreshManagedIgnore } from "./install.ts";
import { readInstallStamp } from "./install-stamp.ts";
import { decisionCarry } from "./decision/carry.ts";
import { memoryCarry } from "./memory/carry.ts";
import { topicCarry } from "./topic/carry.ts";
import { workCarry } from "./work/carry.ts";

interface Skipped {
  id: number | string;
  reason: string;
  table: string;
}

export interface RecordRule {
  tables: string[];
  reads?: string[];
  fill(database: Database, skip: (entries: Skipped[]) => void, older: string): Record<string, number>;
}

const recordRules: RecordRule[] = [workCarry, decisionCarry, topicCarry, memoryCarry];

export function mismatches(database: Database, left: string, right: string): number {
  return database.query<{ count: number }, []>(
    `SELECT (SELECT count(*) FROM (${left} EXCEPT ${right})) + (SELECT count(*) FROM (${right} EXCEPT ${left})) AS count`,
  ).get()?.count ?? 0;
}

export function skippedIds(table: string, column?: string): string {
  const named = column === undefined
    ? ""
    : ` AND substr(json_extract(value, '$.reason'), 1, ${column.length + 1}) = '${column} '`;
  return `SELECT json_extract(value, '$.id') FROM json_each(COALESCE((SELECT value FROM main.meta WHERE key = 'migration.skipped'), '[]'))
       WHERE json_extract(value, '$.table') = '${table}'${named}`;
}

function skip(database: Database, entries: Skipped[]): void {
  if (entries.length === 0) return;
  const current = database
    .query<{ value: string }, []>("SELECT value FROM main.meta WHERE key = 'migration.skipped'")
    .get()?.value;
  const skipped = [...(JSON.parse(current ?? "[]") as Skipped[]), ...entries];
  database.query("INSERT OR REPLACE INTO main.meta (key, value) VALUES ('migration.skipped', ?)").run(JSON.stringify(skipped));
}

export interface StoreRebuild {
  counts: Record<string, number>;
  older: string;
  sha256: string;
  skipped: number;
  store: string;
}

const runningTree = resolve(import.meta.dir, "..", "..");

// A checkout run by hand under a HOME that has its own installed runtime must not rebuild that HOME's stores.
function assertInstalledRuntime(home: string): void {
  const runtime = join(home, ".maestro", "runtime");
  if (!existsSync(runtime) || samePath(runtime, runningTree)) return;
  throw new CliError(
    "UPDATE_FOREIGN_RUNTIME",
    `${runningTree} is not the Maestro installed for ${home} (${runtime}); only the installed runtime rebuilds a store: run the installed maestro update`,
    { fix: "run the installed maestro update", running: runningTree, runtime },
  );
}

function lockOlder(older: string): Database {
  const lock = new Database(older, { strict: true });
  try {
    lock.exec("PRAGMA busy_timeout = 5000");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      lock.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      lock.exec("BEGIN IMMEDIATE");
      const wal = `${older}-wal`;
      if (!existsSync(wal) || statSync(wal).size === 0) return lock;
      lock.exec("ROLLBACK");
    }
    throw new CliError("STORE_BUSY", `${older} is being written; run maestro update again`, { fix: "run maestro update again" });
  } catch (error) {
    lock.close();
    throw error;
  }
}

async function declareTables(store: Store): Promise<void> {
  const { builtInPlugins } = await import("./index.ts");
  const nowhere = join(dirname(store.path), ".rebuild");
  const loader = new Loader(nowhere, nowhere, builtInPlugins, {
    cli: new Cli(),
    events: new Events(),
    log: new EventLog(store),
    store,
  });
  await loader.loadAll();
  const failed = loader.records.filter((record) => record.status === "error");
  await loader.unloadAll();
  if (failed.length > 0) {
    throw new Error(failed.map((record) => `${record.name}: ${record.diagnostic}`).join("; "));
  }
}

function tableNames(database: Database, schema: string): string[] {
  const tables = database
    .query<{ name: string; sql: string | null }, []>(
      `SELECT name, sql FROM ${schema}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )
    .all();
  const virtual = tables.filter((table) => /^create virtual table/i.test(table.sql ?? "")).map((table) => table.name);
  return tables
    .map((table) => table.name)
    .filter((name) => !virtual.some((owner) => name === owner || name.startsWith(`${owner}_`)));
}

function tableExists(database: Database, schema: string, table: string): boolean {
  return database.query(`SELECT 1 FROM ${schema}.sqlite_master WHERE name = ?`).get(table) !== null;
}

function columns(database: Database, schema: string, table: string): string[] {
  return database
    .query<{ name: string }, []>(`PRAGMA ${schema}.table_info("${table}")`)
    .all()
    .map((column) => column.name);
}

function count(database: Database, schema: string, table: string): number {
  return database.query<{ count: number }, []>(`SELECT count(*) AS count FROM ${schema}."${table}"`).get()?.count ?? 0;
}

function carry(next: Database, older: string): Record<string, number> {
  const olderTables = new Set(tableNames(next, "older"));
  const counts: Record<string, number> = {};
  // BEGIN IMMEDIATE would also reserve the attached older file, which the caller's lock already holds.
  next.exec("BEGIN");
  try {
    next.exec("PRAGMA defer_foreign_keys = ON");
    const owned = new Set(recordRules.flatMap((rule) => rule.tables));
    for (const table of tableNames(next, "main")) {
      if (!olderTables.has(table) || owned.has(table)) continue;
      const shared = columns(next, "main", table).filter((name) => columns(next, "older", table).includes(name));
      const list = shared.map((name) => `"${name}"`).join(", ");
      next.run(`INSERT OR REPLACE INTO main."${table}" (${list}) SELECT ${list} FROM older."${table}"`);
      counts[table] = count(next, "main", table);
      if (counts[table] !== count(next, "older", table)) {
        throw new Error(`${table}: ${count(next, "older", table)} rows in the older store, ${counts[table]} carried`);
      }
    }
    next.run("INSERT OR REPLACE INTO main.meta (key, value) VALUES ('migration.skipped', '[]')");
    for (const rule of recordRules) {
      if (!(rule.reads ?? rule.tables).some((table) => olderTables.has(table))) continue;
      Object.assign(counts, rule.fill(next, (entries) => skip(next, entries), older));
    }
    if (tableExists(next, "older", "search_index")) {
      next.run("DELETE FROM main.search_index");
      next.run(
        "INSERT INTO main.search_index(rowid, surface, entity_id, text) SELECT rowid, surface, entity_id, text FROM older.search_index ORDER BY rowid",
      );
    }
    next.exec("COMMIT");
  } catch (error) {
    next.exec("ROLLBACK");
    throw error;
  }
  const broken = next.query("PRAGMA main.foreign_key_check").all();
  if (broken.length > 0) throw new Error(`${broken.length} rows point at a missing row: ${JSON.stringify(broken.slice(0, 3))}`);
  const integrity = next.query<{ integrity_check: string }, []>("PRAGMA main.integrity_check").get()?.integrity_check;
  if (integrity !== "ok") throw new Error(`integrity check: ${integrity}`);
  return counts;
}

async function build(nextPath: string, older: string, sha256: string): Promise<{ counts: Record<string, number>; skipped: number }> {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${nextPath}${suffix}`, { force: true });
  const next = new Store(nextPath);
  try {
    await declareTables(next);
    next.database.query("ATTACH DATABASE ? AS older").run(older);
    const counts = carry(next.database, older);
    const skipped = (JSON.parse(
      next.database.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'migration.skipped'").get()?.value ?? "[]",
    ) as Skipped[]).length;
    const stamp = await readInstallStamp(runningTree);
    const record = next.database.query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
    for (const [key, value] of [
      ["migration.archive_path", older],
      ["migration.archive_sha256", sha256],
      ["migration.at", new Date().toISOString()],
      ["migration.tool", stamp.status === "valid" ? `${stamp.stamp.version} ${stamp.stamp.commit}` : runningTree],
      ["migration.counts", JSON.stringify(counts)],
    ] as const) {
      record.run(key, value);
    }
    next.database.exec("DETACH DATABASE older");
    next.database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return { counts, skipped };
  } finally {
    next.close();
  }
}

export async function rebuildStore(storePath: string, home: string): Promise<StoreRebuild | null> {
  if (existsSync(storePath)) return null;
  const older = olderStorePath(storePath);
  if (!older) return null;
  assertInstalledRuntime(home);
  const lock = lockOlder(older);
  const nextPath = `${storePath}.next`;
  try {
    if (existsSync(storePath)) return null;
    await refreshManagedIgnore(join(dirname(storePath), ".gitignore"));
    const sha256 = new Bun.CryptoHasher("sha256").update(readFileSync(older)).digest("hex");
    let built: { counts: Record<string, number>; skipped: number };
    try {
      built = await build(nextPath, older, sha256);
    } catch (error) {
      throw new CliError(
        "UPDATE_REBUILD_FAILED",
        `${older} was not rebuilt: ${error instanceof Error ? error.message : String(error)}; it is untouched and still the store the older Maestro reads`,
        { older },
      );
    } finally {
      for (const suffix of ["-wal", "-shm"]) rmSync(`${nextPath}${suffix}`, { force: true });
    }
    renameSync(nextPath, storePath);
    return { ...built, older, sha256, store: storePath };
  } finally {
    rmSync(nextPath, { force: true });
    lock.exec("ROLLBACK");
    lock.close();
  }
}

export async function rebuildStores(cwd: string, home: string): Promise<string[]> {
  const paths = [resolveStoreLocation(cwd).path];
  const hub = resolveHubRoom(home).storePath;
  if (!samePath(hub, paths[0] as string)) paths.push(hub);
  const lines: string[] = [];
  for (const path of paths) {
    const rebuilt = await rebuildStore(path, home);
    if (!rebuilt) continue;
    const rows = Object.values(rebuilt.counts).reduce((sum, value) => sum + value, 0);
    lines.push(
      `store rebuilt: ${rebuilt.store} from ${rebuilt.older} (${rows} rows in ${Object.keys(rebuilt.counts).length} tables); ${rebuilt.older} is left as the archive`,
    );
    if (rebuilt.skipped > 0) lines.push(`skipped: ${rebuilt.skipped} rows named in meta migration.skipped`);
  }
  return lines;
}
