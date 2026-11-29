import { Database, SQLiteError } from "bun:sqlite";
import { closeSync, existsSync, mkdirSync, openSync, readSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CliError } from "./cli.ts";

export interface StoreLocation {
  orphanPath: string | null;
  path: string;
  root: string;
}

export function resolveStoreLocation(cwd: string): StoreLocation {
  const resolvedCwd = resolve(cwd);
  const fallback = join(resolvedCwd, ".maestro", storeFile);
  const assertOutsideStore = (root: string | null): void => {
    let current = resolvedCwd;
    while (true) {
      if (basename(current) === ".maestro") {
        throw new CliError(
          "STORE_INSIDE_STORE",
          `${resolvedCwd} is inside a .maestro directory; run maestro from the directory that owns it: ${dirname(current)}`,
        );
      }
      if (current === root) return;
      const parent = dirname(current);
      if (parent === current) return;
      current = parent;
    }
  };
  let result: ReturnType<typeof Bun.spawnSync>;
  try {
    result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel", "--git-common-dir"], {
      cwd,
      env: { ...process.env, LC_ALL: "C" },
      stderr: "pipe",
      stdout: "pipe",
    });
  } catch (error) {
    throw new Error(
      `cannot resolve git repository: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (result.exitCode !== 0) {
    const diagnostic = result.stderr?.toString().trim() ?? "";
    if (
      diagnostic.startsWith("fatal: not a git repository (or any of the parent directories):") ||
      diagnostic.startsWith("fatal: not a git repository (or any parent up to mount point ")
    ) {
      assertOutsideStore(null);
      return { orphanPath: null, path: fallback, root: resolvedCwd };
    }
    throw new Error(`cannot resolve git repository: ${diagnostic || `git exited ${result.exitCode}`}`);
  }

  const [checkoutOutput, commonDirectoryOutput] = (result.stdout?.toString() ?? "")
    .trim()
    .split("\n");
  if (!checkoutOutput || !commonDirectoryOutput) {
    throw new Error("cannot resolve git repository: git returned incomplete paths");
  }
  const checkoutRoot = resolve(cwd, checkoutOutput);
  assertOutsideStore(checkoutRoot);
  const commonDirectory = resolve(cwd, commonDirectoryOutput);
  const commonRoot = basename(commonDirectory) === ".git" ? dirname(commonDirectory) : commonDirectory;
  const path = join(commonRoot, ".maestro", storeFile);
  const privatePath = join(checkoutRoot, ".maestro", storeFile);
  const orphanPath = privatePath !== path && existsSync(privatePath) ? privatePath : null;
  return { orphanPath, path, root: checkoutRoot };
}

// The schema generation this binary writes. A store carries a readable claim
// about who wrote it, so an older binary refuses a newer store instead of
// writing into a shape it does not know.
export const schemaGeneration = 2;

// The rebuilt store gets its own file: renaming the older one under a process that holds it open leaves two databases sharing one -wal.
export const storeFile = "store.db";
export const olderStoreFile = "maestro.db";

// A read-only open of a WAL store that has no -wal creates -wal and -shm beside it on Linux, so a settled file is judged by the schema page its header carries.
function settledFileHoldsSchema(path: string): boolean {
  const head = Buffer.alloc(108);
  const descriptor = openSync(path, "r");
  try {
    const read = readSync(descriptor, head, 0, head.length, 0);
    if (read === 0) return false;
    if (read < head.length || head.toString("latin1", 0, 16) !== "SQLite format 3\u0000") return true;
    return head[100] !== 0x0d || head.readUInt16BE(103) > 0;
  } finally {
    closeSync(descriptor);
  }
}

export function olderStorePath(storePath: string): string | null {
  if (basename(storePath) !== storeFile) return null;
  const older = join(dirname(storePath), olderStoreFile);
  if (!existsSync(older)) return null;
  let database: Database | null = null;
  try {
    if (!existsSync(`${older}-wal`)) return settledFileHoldsSchema(older) ? older : null;
    database = new Database(older, { readonly: true, strict: true });
    const holdsTables = database
      .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1")
      .get() !== null;
    return holdsTables ? older : null;
  } catch {
    return older;
  } finally {
    database?.close();
  }
}

export function refuseOlderStore(path: string): void {
  if (existsSync(path)) return;
  const older = olderStorePath(path);
  if (!older) return;
  throw new CliError(
    "STORE_NEEDS_UPDATE",
    `${older} was written by an older Maestro and this build keeps its store in ${path}; run maestro update`,
    { fix: "run maestro update", older },
  );
}

export function tableExists(source: Database | Store, name: string): boolean {
  const database = source instanceof Store ? source.database : source;
  return database
    .query<{ present: number }, [string]>(
      "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(name) !== null;
}

function assertSqliteIdentifier(identifier: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) {
    throw new Error(`invalid SQLite identifier: ${identifier}`);
  }
}

export function openReadOnly(path: string): Database {
  // The probe runs before the caller's busy timeout, so it carries its
  // own: a reader opening while the last writer checkpoints the WAL on
  // close (a stop helper exiting after team stop returned) would otherwise
  // fail at once with SQLITE_BUSY.
  try {
    const readonly = new Database(path, { create: false, readonly: true, strict: true });
    try {
      readonly.exec("PRAGMA busy_timeout = 5000");
      readonly.query("SELECT count(*) FROM sqlite_master").get();
      return readonly;
    } catch (error) {
      readonly.close();
      throw error;
    }
  } catch (error) {
    // A WAL database is unreadable without its -shm, and a read-only handle
    // cannot create one, so a cleanly closed store would otherwise report
    // itself unreadable and unload every store-backed verb. Reopen writable
    // and let SQLite refuse the writes instead: the sidecars reappear, the
    // content does not change (d706). A store that fails both ways keeps its
    // original diagnosis.
    try {
      const observer = new Database(path, { create: false, strict: true });
      observer.exec("PRAGMA busy_timeout = 5000");
      observer.exec("PRAGMA query_only = 1");
      observer.query("SELECT count(*) FROM sqlite_master").get();
      return observer;
    } catch {
      throw error;
    }
  }
}

export class Store {
  readonly database: Database;
  readonly ephemeral: boolean;
  readonly readOnly: boolean;

  constructor(readonly path: string, options: { readonly?: boolean } = {}) {
    this.readOnly = options.readonly ?? false;
    refuseOlderStore(path);
    this.ephemeral = this.readOnly && !existsSync(path);
    if (!this.readOnly) mkdirSync(dirname(path), { recursive: true });
    this.database = this.openDatabase(path);
    this.database.exec("PRAGMA busy_timeout = 5000");
    this.database.exec("PRAGMA foreign_keys = ON");
    try {
      this.assertSchemaUnderstood();
    } catch (error) {
      this.database.close();
      throw error;
    }
    if (this.readOnly) return;
    try {
      this.database.exec("PRAGMA journal_mode = WAL");
    } catch (error) {
      if (!(error instanceof SQLiteError) || !error.code?.startsWith("SQLITE_BUSY")) throw error;
      Bun.sleepSync(100);
      this.database.exec("PRAGMA journal_mode = WAL");
    }
    this.database.exec("CREATE TABLE IF NOT EXISTS id_counters (prefix TEXT PRIMARY KEY, value INTEGER NOT NULL)");
  }

  private assertSchemaUnderstood(): void {
    const recorded = this.database
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get()?.user_version ?? 0;
    if (recorded > schemaGeneration) {
      throw new CliError(
        "STORE_TOO_NEW",
        `${this.path} was written by a newer Maestro (store schema ${recorded}, this build understands ${schemaGeneration}); run maestro update`,
        { fix: "run maestro update", recorded, understood: schemaGeneration },
      );
    }
    // Stamping is a write, so a reader stamps nothing (d706).
    if (this.readOnly || this.ephemeral || recorded === schemaGeneration) return;
    this.database.exec(`PRAGMA user_version = ${schemaGeneration}`);
  }

  private openDatabase(path: string): Database {
    if (this.ephemeral) return new Database(":memory:", { create: true, strict: true });
    if (!this.readOnly) return new Database(path, { create: true, strict: true });
    return openReadOnly(path);
  }

  migrate(sql: string): void {
    if (this.readOnly && !this.ephemeral) return;
    this.database.exec(sql);
  }

  ensureColumn(table: string, column: string, migration: string): void {
    if (this.hasColumn(table, column)) return;
    try {
      this.migrate(migration);
    } catch (error) {
      if (!this.hasColumn(table, column)) throw error;
    }
  }

  hasColumn(table: string, column: string): boolean {
    assertSqliteIdentifier(table);
    assertSqliteIdentifier(column);
    return this.database
      .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
      .all()
      .some((entry) => entry.name === column);
  }

  nextCountedId(prefix: string, sources: string[]): string {
    if (!/^[A-Za-z]$/.test(prefix)) {
      throw new Error(`invalid ID prefix: ${prefix}`);
    }
    let highest = 0;
    for (const source of sources) {
      const [table = "", column = "id"] = source.split(".");
      assertSqliteIdentifier(table);
      assertSqliteIdentifier(column);
      if (!tableExists(this, table)) continue;
      const row = this.database
        .query<{ highest: number | null }, [string]>(
          `SELECT MAX(CAST(SUBSTR(${column}, 2) AS INTEGER)) AS highest FROM main.${table}
           WHERE ${column} GLOB ? AND SUBSTR(${column}, 2) NOT GLOB '*[^0-9]*'`,
        )
        .get(`${prefix}[0-9]*`);
      highest = Math.max(highest, row?.highest ?? 0);
    }
    const value = this.database
      .query<{ value: number }, [string, number]>(
        `INSERT INTO main.id_counters (prefix, value) VALUES (?, ?)
         ON CONFLICT(prefix) DO UPDATE SET value = MAX(value + 1, excluded.value)
         RETURNING value`,
      )
      .get(prefix, highest + 1)!.value;
    return `${prefix}${value}`;
  }

  close(): void {
    this.database.close();
  }
}
