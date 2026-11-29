import { Database } from "bun:sqlite";
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Cli, CliError } from "../kernel/cli.ts";
import { Events } from "../kernel/events.ts";
import { Loader } from "../kernel/loader.ts";
import { EventLog } from "../kernel/log.ts";
import { olderStorePath, resolveStoreLocation, Store } from "../kernel/store.ts";
import { resolveHub, samePath } from "./home.ts";
import { hubKindCarry } from "./hub-files.ts";
import { refreshManagedIgnore } from "./install.ts";
import { readInstallStamp } from "./install-stamp.ts";
import { decisionCarry } from "./decision/carry.ts";
import { memoryCarry } from "./memory/carry.ts";
import { fillMemorySearch } from "./memory/search.ts";
import { fillSearchIndex } from "./observability.ts";
import { topicCarry } from "./topic/carry.ts";
import { workCarry } from "./work/carry.ts";

interface Skipped {
  id: number | string;
  reason: string;
  table: string;
}

export interface RecordRule {
  always?: boolean;
  name: string;
  tables: string[];
  carries: Array<{ from: string; into: string; rows?: (database: Database) => number }>;
  fill(database: Database, skip: (entries: Skipped[]) => void, older: string): Record<string, number>;
}

const carriedEventTypes = [
  "work.add",
  "work.start",
  "work.note",
  "work.done",
  "work.cancel",
  "decision.draft",
  "decision.lock",
  "decision.supersede",
  "decision.withdraw",
  "bundle.open",
  "bundle.close",
  "bundle.handoff",
  "memory.ingest",
  "memory.kind",
  "memory.render",
  "memory.retract",
];
const eventColumns = "id, type, entity_type, entity_id, session_id, payload, created_at";
const carriedEvents = `SELECT ${eventColumns} FROM older.event_log WHERE type IN (${carriedEventTypes.map((type) => `'${type}'`).join(", ")})`;

const eventCarry: RecordRule = {
  name: "event-log",
  tables: ["event_log"],
  carries: [{ from: "event_log", into: "event_log", rows: (database) => scalar(database, `SELECT count(*) AS count FROM (${carriedEvents})`) }],
  fill(database) {
    database.run(`INSERT INTO main.event_log (${eventColumns}) ${carriedEvents} ORDER BY id`);
    const carried = scalar(database, "SELECT count(*) AS count FROM main.event_log");
    const expected = eventCarry.carries[0]!.rows!(database);
    if (carried !== expected) throw new Error(`event_log: ${expected} events of a carried type in the older store, ${carried} carried`);
    const differ = mismatches(database, carriedEvents, `SELECT ${eventColumns} FROM main.event_log`);
    if (differ > 0) throw new Error(`event_log: ${differ} events differ from the older store`);
    return { event_log: carried };
  },
};

const countedPrefixes = ["w", "d", "m"];

// Every table counts, carried or not: an older Hub kept rulings above its decisions table in a table this build does not carry.
function highestIssued(database: Database): Map<string, number> {
  const highest = new Map(countedPrefixes.map((prefix) => [prefix, 0]));
  const tables = storeTables(database, "older");
  for (const table of tables) {
    const keys = database
      .query<{ name: string; pk: number }, []>(`PRAGMA older.table_info("${table}")`)
      .all()
      .filter((column) => column.pk > 0);
    if (keys.length !== 1) continue;
    const column = keys[0]!.name;
    for (const prefix of countedPrefixes) {
      const found = database
        .query<{ highest: number | null }, [string]>(
          `SELECT MAX(CAST(SUBSTR("${column}", 2) AS INTEGER)) AS highest FROM older."${table}"
           WHERE "${column}" GLOB ? AND SUBSTR("${column}", 2) NOT GLOB '*[^0-9]*'`,
        )
        .get(`${prefix}[0-9]*`)?.highest ?? 0;
      highest.set(prefix, Math.max(highest.get(prefix) ?? 0, found));
    }
  }
  if (tables.includes("id_counters")) {
    for (const row of database.query<{ prefix: string; value: number }, []>("SELECT prefix, value FROM older.id_counters").all()) {
      if (highest.has(row.prefix)) highest.set(row.prefix, Math.max(highest.get(row.prefix) ?? 0, row.value));
    }
  }
  return new Map([...highest].filter(([, value]) => value > 0));
}

const counterCarry: RecordRule = {
  always: true,
  name: "id-counters",
  tables: ["id_counters"],
  carries: [{ from: "id_counters", into: "id_counters", rows: (database) => highestIssued(database).size }],
  fill(database) {
    const seed = database.query("INSERT INTO main.id_counters (prefix, value) VALUES (?, ?)");
    const highest = highestIssued(database);
    for (const [prefix, value] of highest) seed.run(prefix, value);
    return { id_counters: highest.size };
  },
};

const rebuildMeta = "key NOT IN ('kind', 'store.identity') AND key NOT GLOB 'migration.*'";

const metaCarry: RecordRule = {
  name: "meta",
  tables: ["meta"],
  carries: [{ from: "meta", into: "meta", rows: (database) => scalar(database, `SELECT count(*) AS count FROM older.meta WHERE ${rebuildMeta}`) }],
  fill(database) {
    database.run(`INSERT INTO main.meta (key, value) SELECT key, value FROM older.meta WHERE ${rebuildMeta}`);
    const carried = scalar(database, `SELECT count(*) AS count FROM main.meta WHERE ${rebuildMeta}`);
    const expected = metaCarry.carries[0]!.rows!(database);
    if (carried !== expected) throw new Error(`meta: ${expected} rows to carry in the older store, ${carried} carried`);
    return { meta: carried };
  },
};

// No tagged release wrote team_store_identity, so its columns are not a contract: the whole row is carried.
const identityCarry: RecordRule = {
  name: "store-identity",
  tables: [],
  carries: [{ from: "team_store_identity", into: "meta", rows: (database) => Math.min(1, scalar(database, "SELECT count(*) AS count FROM older.team_store_identity")) }],
  fill(database) {
    const row = database.query<Record<string, unknown>, []>("SELECT * FROM older.team_store_identity ORDER BY rowid LIMIT 1").get();
    if (row === null) return { meta: 0 };
    database.query("INSERT INTO main.meta (key, value) VALUES ('store.identity', ?)").run(JSON.stringify(row));
    return { meta: 1 };
  },
};

const searchCarry: RecordRule = {
  always: true,
  name: "search",
  tables: ["search_index", "search_index_state"],
  carries: [],
  fill(database) {
    fillSearchIndex(database);
    fillMemorySearch(database);
    return {
      search_index: scalar(database, "SELECT count(*) AS count FROM main.search_index"),
      search_index_state: scalar(database, "SELECT count(*) AS count FROM main.search_index_state"),
    };
  },
};

const recordRules: RecordRule[] = [
  workCarry,
  decisionCarry,
  topicCarry,
  memoryCarry,
  eventCarry,
  counterCarry,
  metaCarry,
  identityCarry,
  hubKindCarry,
  searchCarry,
];

const startsEmpty: Record<string, string> = {};

function scalar(database: Database, sql: string): number {
  return database.query<{ count: number }, []>(sql).get()?.count ?? 0;
}

const shadowSuffixes = ["config", "content", "data", "docsize", "idx"];

function storeTables(database: Database, schema: string): string[] {
  const tables = database
    .query<{ name: string; sql: string | null }, []>(
      `SELECT name, sql FROM ${schema}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )
    .all();
  const virtual = tables.filter((table) => /^create virtual table/i.test(table.sql ?? "")).map((table) => table.name);
  const shadows = new Set(virtual.flatMap((owner) => shadowSuffixes.map((suffix) => `${owner}_${suffix}`)));
  return tables.map((table) => table.name).filter((name) => !shadows.has(name)).sort();
}

export function assertTablesCarried(database: Database): void {
  const named = new Set([...recordRules.flatMap((rule) => rule.tables), ...Object.keys(startsEmpty)]);
  const unnamed = storeTables(database, "main").filter((table) => !named.has(table));
  if (unnamed.length > 0) {
    throw new Error(
      `${unnamed.join(", ")}: declared by a plugin, yet no rule in src/plugins/migrate.ts carries it and it is not listed as starting empty`,
    );
  }
}

export function carryCensus(database: Database): { failures: string[]; lines: string[] } {
  const olderTables = storeTables(database, "older");
  const counts = JSON.parse(
    database.query<{ value: string }, []>("SELECT value FROM main.meta WHERE key = 'migration.counts'").get()?.value ?? "{}",
  ) as Record<string, number>;
  const lines: string[] = [];
  const expected = new Map<string, number>();
  for (const table of olderTables) {
    const rows = scalar(database, `SELECT count(*) AS count FROM older."${table}"`);
    const carriers = recordRules.flatMap((rule) => rule.carries.filter((carried) => carried.from === table).map((carried) => ({ carried, rule })));
    if (carriers.length === 0) {
      lines.push(`${table}: archive only (${rows} rows stay in the older file)`);
      continue;
    }
    const parts = carriers.map(({ carried, rule }) => {
      const carriedRows = carried.rows ? carried.rows(database) : rows;
      expected.set(carried.into, (expected.get(carried.into) ?? 0) + carriedRows);
      return carried.rows
        ? `carried by rule ${rule.name} into ${carried.into} (${carriedRows} of ${rows} rows)`
        : `carried into ${carried.into} (rows equal: ${rows})`;
    });
    lines.push(`${table}: ${parts.join("; ")}`);
  }
  const failures: string[] = [];
  for (const [table, rows] of expected) {
    const present = scalar(
      database,
      `SELECT count(*) AS count FROM main."${table}"${table === "meta" ? " WHERE key NOT GLOB 'migration.*'" : ""}`,
    );
    if (present !== rows || counts[table] !== rows) {
      failures.push(`${table}: ${rows} rows the rules carry from the older store, ${present} in the rebuilt store, migration.counts ${counts[table]}`);
    }
  }
  return { failures, lines };
}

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

function carry(next: Database, older: string): Record<string, number> {
  assertTablesCarried(next);
  const olderTables = new Set(storeTables(next, "older"));
  const counts: Record<string, number> = {};
  // BEGIN IMMEDIATE would also reserve the attached older file, which the caller's lock already holds.
  next.exec("BEGIN");
  try {
    next.exec("PRAGMA defer_foreign_keys = ON");
    next.run("INSERT OR REPLACE INTO main.meta (key, value) VALUES ('migration.skipped', '[]')");
    for (const rule of recordRules) {
      for (const table of rule.tables) counts[table] ??= 0;
      if (!rule.always && !rule.carries.some((carried) => olderTables.has(carried.from))) continue;
      for (const [table, rows] of Object.entries(rule.fill(next, (entries) => skip(next, entries), older))) {
        counts[table] = (counts[table] ?? 0) + rows;
      }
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
    chmodSync(nextPath, statSync(older).mode & 0o777);
    renameSync(nextPath, storePath);
    return { ...built, older, sha256, store: storePath };
  } finally {
    rmSync(nextPath, { force: true });
    lock.exec("ROLLBACK");
    lock.close();
  }
}

export interface StoreReport {
  error?: unknown;
  lines: string[];
  state: "current" | "failed" | "rebuilt";
}

export async function rebuildStores(cwd: string, home: string): Promise<StoreReport[]> {
  const paths = [resolveStoreLocation(cwd).path];
  const hub = resolveHub(home).storePath;
  if (!samePath(hub, paths[0] as string)) paths.push(hub);
  const reports: StoreReport[] = [];
  for (const path of paths) {
    let rebuilt: StoreRebuild | null;
    try {
      rebuilt = await rebuildStore(path, home);
    } catch (error) {
      reports.push({ error, lines: [`store not rebuilt: ${path}: ${error instanceof Error ? error.message : String(error)}`], state: "failed" });
      continue;
    }
    if (!rebuilt) {
      if (existsSync(path)) reports.push({ lines: [`store current: ${path}`], state: "current" });
      continue;
    }
    const rows = Object.values(rebuilt.counts).reduce((sum, value) => sum + value, 0);
    const lines = [
      `store rebuilt: ${rebuilt.store} from ${rebuilt.older} (${rows} rows in ${Object.keys(rebuilt.counts).length} tables); ${rebuilt.older} is left as the archive`,
    ];
    if (rebuilt.skipped > 0) lines.push(`skipped: ${rebuilt.skipped} rows named in meta migration.skipped`);
    reports.push({ lines, state: "rebuilt" });
  }
  return reports;
}
