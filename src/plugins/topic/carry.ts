import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { mismatches, type RecordRule } from "../migrate.ts";
import { ensureTopicRoot, isFolder, isSlug } from "./records.ts";

interface BundleRow {
  id: string;
  state: string;
  spec: string | null;
  notes: string | null;
  verify: string | null;
  created_at: string;
  updated_at: string;
}

function sameBytes(path: string, bytes: Buffer): boolean {
  return statSync(path).isFile() && readFileSync(path).equals(bytes);
}

function folderEntries(directory: string, prefix = ""): Array<{ file: boolean; path: string }> {
  return readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => (left.name < right.name ? -1 : 1))
    .flatMap((entry) =>
      entry.isDirectory()
        ? folderEntries(join(directory, entry.name), `${prefix}${entry.name}/`)
        : [{ file: entry.isFile(), path: `${prefix}${entry.name}` }]
    );
}

// A file already in the topic folder is never overwritten, so a rebuild run again after a failure finds identical bytes and copies nothing.
function copyFolder(source: string, root: string, slug: string): string[] {
  const problems: string[] = [];
  for (const entry of folderEntries(source)) {
    if (!entry.file) {
      problems.push(`${entry.path}: not a regular file; not copied`);
      continue;
    }
    ensureTopicRoot(root);
    const bytes = readFileSync(join(source, entry.path));
    const target = join(root, slug, entry.path);
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
      continue;
    }
    if (sameBytes(target, bytes)) continue;
    const beside = join(dirname(entry.path), `bundle.${basename(entry.path)}`);
    const besideTarget = join(root, slug, beside);
    if (!existsSync(besideTarget)) writeFileSync(besideTarget, bytes);
    else if (!sameBytes(besideTarget, bytes)) {
      problems.push(`${entry.path}: topic/${slug}/${entry.path} and topic/${slug}/${beside} both differ from it; not copied`);
    }
  }
  return problems;
}

const count = (database: Parameters<RecordRule["fill"]>[0], table: string): number =>
  database.query<{ count: number }, []>(`SELECT count(*) AS count FROM ${table}`).get()?.count ?? 0;

const skippedRows = (table: string, reason: string) =>
  `SELECT 1 FROM json_each(COALESCE((SELECT value FROM main.meta WHERE key = 'migration.skipped'), '[]'))
   WHERE json_extract(value, '$.table') = '${table}' AND json_extract(value, '$.reason') LIKE '${reason}'`;

export const topicCarry: RecordRule = {
  name: "topic",
  tables: ["topics", "topic_work"],
  carries: [
    {
      from: "bundles",
      into: "topics",
      rows: (database) => count(database, "older.bundles") - count(database, `(${skippedRows("bundles", "%; not carried")})`),
    },
    {
      from: "bundle_work",
      into: "topic_work",
      rows: (database) => count(database, "older.bundle_work") - count(database, `(${skippedRows("bundle_work", "%")})`),
    },
  ],
  fill(database, skip, older) {
    const maestro = dirname(older);
    const root = join(maestro, "topic");
    const closedAt = database.query<{ created_at: string }, [string]>(
      "SELECT created_at FROM older.event_log WHERE entity_type = 'bundle' AND entity_id = ? AND type = 'bundle.close' ORDER BY id DESC LIMIT 1",
    );
    const insert = database.query(
      `INSERT INTO main.topics (slug, spec_snapshot, notes_snapshot, verify_snapshot, closed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const carried = new Set<string>();
    let skippedRows = 0;
    const bundles = database
      .query<BundleRow, []>("SELECT id, state, spec, notes, verify, created_at, updated_at FROM older.bundles ORDER BY rowid")
      .all();
    for (const bundle of bundles) {
      const folder = join(maestro, "bundle", bundle.id);
      const present = isSlug(bundle.id) && isFolder(folder);
      const snapshot = [bundle.spec, bundle.notes, bundle.verify].some((text) => text !== null && text !== "");
      const reason = !isSlug(bundle.id)
        ? "the id is not a topic slug; not carried"
        : !present && !snapshot
        ? `no folder at .maestro/bundle/${bundle.id} and no snapshot; not carried`
        : null;
      if (reason !== null) {
        skip([{ table: "bundles", id: bundle.id, reason }]);
        skippedRows += 1;
        continue;
      }
      const closed = bundle.state === "archived" ? closedAt.get(bundle.id)?.created_at ?? bundle.updated_at : null;
      insert.run(bundle.id, bundle.spec, bundle.notes, bundle.verify, closed, bundle.created_at, bundle.updated_at);
      carried.add(bundle.id);
      if (present) skip(copyFolder(folder, root, bundle.id).map((problem) => ({ table: "bundles", id: bundle.id, reason: problem })));
    }

    const workExists = database.query<{ present: number }, [string]>("SELECT 1 AS present FROM main.work WHERE id = ?");
    const link = database.query("INSERT INTO main.topic_work (slug, work_id) VALUES (?, ?)");
    let skippedLinks = 0;
    for (const row of database.query<{ bundle_id: string; work_id: string }, []>("SELECT bundle_id, work_id FROM older.bundle_work ORDER BY rowid").all()) {
      const reason = !carried.has(row.bundle_id)
        ? `bundle ${row.bundle_id} was not carried; link to ${row.work_id} not carried`
        : workExists.get(row.work_id) === null
        ? `work_id ${row.work_id} has no work row; not carried`
        : null;
      if (reason === null) {
        link.run(row.bundle_id, row.work_id);
        continue;
      }
      skip([{ table: "bundle_work", id: row.bundle_id, reason }]);
      skippedLinks += 1;
    }

    const counts = { topics: count(database, "main.topics"), topic_work: count(database, "main.topic_work") };
    const olderBundles = count(database, "older.bundles");
    const olderLinks = count(database, "older.bundle_work");
    if (counts.topics + skippedRows !== olderBundles) {
      throw new Error(`topics: ${olderBundles} bundles in the older store, ${skippedRows} skipped, ${counts.topics} carried`);
    }
    if (counts.topic_work + skippedLinks !== olderLinks) {
      throw new Error(`topic_work: ${olderLinks} bundle_work rows in the older store, ${skippedLinks} skipped, ${counts.topic_work} carried`);
    }
    const differ = mismatches(
      database,
      "SELECT id, spec, notes, verify, NULL FROM older.bundles WHERE id IN (SELECT slug FROM main.topics)",
      "SELECT slug, spec_snapshot, notes_snapshot, verify_snapshot, decisions_snapshot FROM main.topics",
    );
    if (differ > 0) throw new Error(`topics: ${differ} rows differ from the older bundles in a snapshot column`);
    return counts;
  },
};
