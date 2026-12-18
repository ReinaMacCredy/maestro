import { mismatches, skippedIds, type RecordRule } from "../migrate.ts";
import { checkLine, type CheckRecord } from "./check.ts";

const carriedWork = ["id", "title", "parent_id", "acceptance", "created_at", "updated_at", "cancelled_at", "cancel_reason"];
const carriedNotes = ["id", "work_id", "text", "created_at"];
const authorityLabel = /^(grant|authority|authorization):/i;

// Agents typing the doc example in a shell sent a literal backslash-n; both count as a line break.
function parseCheckpoint(text: string): { avoid: string | null; next: string | null; state: string | null } {
  const body = text.slice("checkpoint:".length);
  const fields: Record<string, string> = {};
  for (const line of body.split(/\n|\\n/)) {
    const match = line.match(/^\s*(state|next|avoid):\s*(.*)$/);
    if (match) fields[match[1] as string] = (match[2] ?? "").trim();
  }
  if (Object.keys(fields).length === 0) return { state: body.trim() || null, next: null, avoid: null };
  return { state: fields.state || null, next: fields.next || null, avoid: fields.avoid || null };
}

function noteType(): string {
  return `CASE
    WHEN substr(text, 1, 11) = 'checkpoint:' THEN 'checkpoint'
    WHEN substr(text, 1, 7) = 'failed:' THEN 'failed'
    WHEN lower(substr(text, 1, 6)) = 'grant:' OR lower(substr(text, 1, 10)) = 'authority:' OR lower(substr(text, 1, 14)) = 'authorization:' THEN 'authority'
    ELSE 'plain'
  END`;
}

function newestPerWork<T extends { work_id: string }>(rows: T[]): Map<string, T> {
  const newest = new Map<string, T>();
  for (const row of rows) if (!newest.has(row.work_id)) newest.set(row.work_id, row);
  return newest;
}

export const workCarry: RecordRule = {
  name: "work",
  tables: ["work", "work_notes"],
  carries: [
    { from: "work", into: "work" },
    {
      from: "work_notes",
      into: "work_notes",
      rows: (database) =>
        database.query<{ count: number }, []>(
          "SELECT count(*) AS count FROM older.work_notes WHERE work_id IN (SELECT id FROM older.work)",
        ).get()?.count ?? 0,
    },
  ],
  fill(database, skip) {
    const parentless = database
      .query<{ id: string; parent_id: string }, []>(
        `SELECT id, parent_id FROM older.work
         WHERE parent_id IS NOT NULL AND parent_id NOT IN (SELECT id FROM older.work) ORDER BY rowid`,
      )
      .all();
    const orphans = database
      .query<{ id: number; work_id: string }, []>(
        "SELECT id, work_id FROM older.work_notes WHERE work_id NOT IN (SELECT id FROM older.work) ORDER BY id",
      )
      .all();
    skip([
      ...parentless.map((row) => ({ table: "work", id: row.id, reason: `parent_id ${row.parent_id} has no work row; carried as NULL` })),
      ...orphans.map((row) => ({ table: "work_notes", id: row.id, reason: `work_id ${row.work_id} has no work row; not carried` })),
    ]);

    database.run(
      `INSERT INTO main.work (id, title, state, parent_id, acceptance, proof, created_at, updated_at, cancelled_at, cancel_reason)
       SELECT id, title,
         CASE WHEN cancelled_at IS NOT NULL THEN 'cancelled' WHEN state = 'done' THEN 'done' ELSE 'open' END,
         CASE WHEN parent_id IN (SELECT id FROM older.work) THEN parent_id END,
         acceptance,
         CASE WHEN trim(COALESCE(evidence, '')) != '' THEN evidence END,
         created_at, updated_at, cancelled_at, cancel_reason
       FROM older.work`,
    );
    database.run(
      `INSERT INTO main.work_notes (id, work_id, type, text, created_at)
       SELECT id, work_id, ${noteType()}, text, created_at FROM older.work_notes
       WHERE work_id IN (SELECT id FROM older.work)`,
    );

    const closes = newestPerWork(
      database
        .query<{ payload: string; work_id: string }, []>(
          "SELECT entity_id AS work_id, payload FROM older.event_log WHERE entity_type = 'work' AND type = 'work.done' ORDER BY id DESC",
        )
        .all(),
    );
    const setProof = database.query(
      "UPDATE main.work SET proof_kind = ?, proof = COALESCE(proof, ?), check_command = ?, check_exit = ?, done_commit = ?, checks = ?, statement = ? WHERE id = ?",
    );
    for (const row of database.query<{ id: string; proof: string | null }, []>("SELECT id, proof FROM main.work").all()) {
      const close = closes.get(row.id);
      const payload = close
        ? (JSON.parse(close.payload) as { checks?: CheckRecord[] | null; proof?: { kind?: string } & Partial<CheckRecord>; statement?: string | null })
        : undefined;
      const proof = payload?.proof;
      const checks = payload?.checks ?? null;
      const statement = payload?.statement ?? null;
      if (proof?.kind === "check") {
        const check = proof as CheckRecord;
        const commit = (checks?.at(-1) ?? check).commit ?? null;
        setProof.run("check", checkLine(check), check.command, check.exitCode, commit, checks === null ? null : JSON.stringify(checks), statement, row.id);
      } else if (row.proof !== null) setProof.run("text", null, null, null, null, null, statement, row.id);
    }

    const notes = (type: string) =>
      newestPerWork(
        database
          .query<{ created_at: string; text: string; work_id: string }, [string]>(
            "SELECT work_id, text, created_at FROM main.work_notes WHERE type = ? ORDER BY id DESC",
          )
          .all(type),
      );
    const setCheckpoint = database.query(
      "UPDATE main.work SET checkpoint_state = ?, checkpoint_next = ?, checkpoint_avoid = ?, checkpoint_at = ? WHERE id = ?",
    );
    for (const note of notes("checkpoint").values()) {
      const checkpoint = parseCheckpoint(note.text);
      setCheckpoint.run(checkpoint.state, checkpoint.next, checkpoint.avoid, note.created_at, note.work_id);
    }
    const setAuthority = database.query("UPDATE main.work SET authority = ? WHERE id = ?");
    for (const note of notes("authority").values()) {
      setAuthority.run(note.text.replace(authorityLabel, "").trim(), note.work_id);
    }

    const workColumns = (schema: string) =>
      carriedWork
        .map((column) => column === "parent_id" && schema === "older" ? `CASE WHEN id IN (${skippedIds("work")}) THEN NULL ELSE parent_id END` : column)
        .join(", ");
    const counts = {
      work: database.query<{ count: number }, []>("SELECT count(*) AS count FROM main.work").get()?.count ?? 0,
      work_notes: database.query<{ count: number }, []>("SELECT count(*) AS count FROM main.work_notes").get()?.count ?? 0,
    };
    const olderWork = database.query<{ count: number }, []>("SELECT count(*) AS count FROM older.work").get()?.count ?? 0;
    const olderNotes = database.query<{ count: number }, []>("SELECT count(*) AS count FROM older.work_notes").get()?.count ?? 0;
    if (counts.work !== olderWork) throw new Error(`work: ${olderWork} rows in the older store, ${counts.work} carried`);
    if (counts.work_notes !== olderNotes - orphans.length) {
      throw new Error(`work_notes: ${olderNotes} rows in the older store, ${orphans.length} skipped, ${counts.work_notes} carried`);
    }
    const workDiff = mismatches(database, `SELECT ${workColumns("older")} FROM older.work`, `SELECT ${workColumns("main")} FROM main.work`);
    if (workDiff > 0) throw new Error(`work: ${workDiff} rows differ from the older store in a carried column`);
    const noteList = carriedNotes.join(", ");
    const noteDiff = mismatches(
      database,
      `SELECT ${noteList} FROM older.work_notes WHERE id NOT IN (${skippedIds("work_notes")})`,
      `SELECT ${noteList} FROM main.work_notes`,
    );
    if (noteDiff > 0) throw new Error(`work_notes: ${noteDiff} rows differ from the older store in a carried column`);
    return counts;
  },
};
