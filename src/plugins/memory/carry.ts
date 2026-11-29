import { dirname } from "node:path";
import { mismatches, type RecordRule } from "../migrate.ts";
import { memoryProject } from "./project.ts";

const carried = [
  "id",
  "slug",
  "kind",
  "description",
  "body",
  "source",
  "source_path",
  "content_hash",
  "recorded_at",
  "supersedes_id",
  "superseded_by_id",
  "retired_reason",
  "created_at",
  "updated_at",
];
const state = "CASE WHEN state = 'superseded' AND superseded_by_id IS NULL THEN 'retracted' ELSE state END";

export const memoryCarry: RecordRule = {
  name: "memory",
  tables: ["memory"],
  carries: [{ from: "memory_facts", into: "memory" }],
  fill(database) {
    const count = (sql: string) => database.query<{ count: number }, []>(sql).get()?.count ?? 0;
    database.run(
      `INSERT INTO main.memory (${[...carried, "state"].join(", ")})
       SELECT ${[...carried, state].join(", ")} FROM older.memory_facts`,
    );
    const projects = new Map<string, string | null>();
    const setProject = database.query("UPDATE main.memory SET project = ? WHERE id = ?");
    for (const row of database.query<{ id: string; source_path: string }, []>("SELECT id, source_path FROM main.memory").all()) {
      const key = dirname(row.source_path);
      if (!projects.has(key)) projects.set(key, memoryProject(row.source_path));
      const project = projects.get(key) ?? null;
      if (project !== null) setProject.run(project, row.id);
    }

    const rows = count("SELECT count(*) AS count FROM main.memory");
    const olderRows = count("SELECT count(*) AS count FROM older.memory_facts");
    if (rows !== olderRows) throw new Error(`memory: ${olderRows} rows in the older store, ${rows} carried`);
    const list = carried.join(", ");
    const differ = mismatches(database, `SELECT ${list} FROM older.memory_facts`, `SELECT ${list} FROM main.memory`);
    if (differ > 0) throw new Error(`memory: ${differ} rows differ from the older store in a carried column`);
    const retracted = count("SELECT count(*) AS count FROM main.memory WHERE state = 'retracted'");
    const withdrawn = count("SELECT count(*) AS count FROM older.memory_facts WHERE state = 'superseded' AND superseded_by_id IS NULL");
    if (retracted !== withdrawn) {
      throw new Error(`memory: ${withdrawn} older facts were retracted, ${retracted} carried as retracted`);
    }
    return { memory: rows };
  },
};
