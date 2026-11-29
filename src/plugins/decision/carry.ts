import { mismatches, skippedIds, type RecordRule } from "../migrate.ts";

const carried = ["id", "text", "rationale", "dissent", "created_at", "updated_at", "withdrawn_at", "withdraw_reason"];
const links = [
  { column: "work_id", target: "work", noun: "work" },
  { column: "parent_id", target: "decisions", noun: "decision" },
  { column: "supersedes_id", target: "decisions", noun: "decision" },
  { column: "superseded_by_id", target: "decisions", noun: "decision" },
];
const state = "CASE WHEN state = 'draft' AND withdrawn_at IS NOT NULL THEN 'withdrawn' WHEN state = 'draft' THEN 'waiting' ELSE state END";

export const decisionCarry: RecordRule = {
  name: "decision",
  tables: ["decisions"],
  carries: [{ from: "decisions", into: "decisions" }],
  fill(database, skip) {
    skip(links.flatMap(({ column, noun, target }) =>
      database
        .query<{ id: string; link: string }, []>(
          `SELECT id, ${column} AS link FROM older.decisions
           WHERE ${column} IS NOT NULL AND ${column} NOT IN (SELECT id FROM older.${target}) ORDER BY rowid`,
        )
        .all()
        .map((row) => ({ table: "decisions", id: row.id, reason: `${column} ${row.link} has no ${noun} row; carried as NULL` }))
    ));

    const kept = links.map(({ column, target }) => `CASE WHEN ${column} IN (SELECT id FROM older.${target}) THEN ${column} END`);
    database.run(
      `INSERT INTO main.decisions (${[...carried, "state", ...links.map((link) => link.column)].join(", ")})
       SELECT ${[...carried, state, ...kept].join(", ")} FROM older.decisions`,
    );

    const olderColumns = [
      ...carried,
      state,
      ...links.map(({ column }) => `CASE WHEN id IN (${skippedIds("decisions", column)}) THEN NULL ELSE ${column} END`),
    ];
    const mainColumns = [...carried, "state", ...links.map((link) => link.column)];
    const carriedRows = database.query<{ count: number }, []>("SELECT count(*) AS count FROM main.decisions").get()?.count ?? 0;
    const olderRows = database.query<{ count: number }, []>("SELECT count(*) AS count FROM older.decisions").get()?.count ?? 0;
    if (carriedRows !== olderRows) throw new Error(`decisions: ${olderRows} rows in the older store, ${carriedRows} carried`);
    const differ = mismatches(
      database,
      `SELECT ${olderColumns.join(", ")} FROM older.decisions`,
      `SELECT ${mainColumns.join(", ")} FROM main.decisions`,
    );
    if (differ > 0) throw new Error(`decisions: ${differ} rows differ from the older store in a carried column`);
    return { decisions: carriedRows };
  },
};
