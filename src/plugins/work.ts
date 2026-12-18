import type { BuiltInPlugin } from "../kernel/loader.ts";
import { registerWorkAdd } from "./work/add.ts";
import { registerWorkCancel } from "./work/cancel.ts";
import { registerWorkDone } from "./work/done.ts";
import { registerWorkList } from "./work/list.ts";
import { registerWorkNote } from "./work/note.ts";
import { registerWorkReview } from "./work/review.ts";
import { createWorkService } from "./work/service.ts";
import { registerWorkShow } from "./work/show.ts";
import { registerWorkVerdict } from "./work/verdict.ts";

export { latestCheckpoints } from "./work/records.ts";
export type { Checkpoint, WorkAddGateInput, WorkGateInput, WorkRecord, WorkService } from "./work/records.ts";

const closeFactColumns = [
  "stated_check TEXT",
  "stated_exit INTEGER",
  "check_command TEXT",
  "check_exit INTEGER",
  "done_commit TEXT",
  "verdict TEXT",
  "verdict_text TEXT",
  "verdict_at TEXT",
  "checks TEXT",
  "statement TEXT",
];

export const workPlugin: BuiltInPlugin = {
  name: "work",
  apply(context) {
    context.store.migrate(`
      CREATE TABLE IF NOT EXISTS work (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('open', 'done', 'cancelled')),
        parent_id TEXT REFERENCES work(id),
        acceptance TEXT,
        proof TEXT,
        proof_kind TEXT CHECK (proof_kind IN ('check', 'text', 'text-after-failed-check')),
        authority TEXT,
        checkpoint_state TEXT,
        checkpoint_next TEXT,
        checkpoint_avoid TEXT,
        checkpoint_at TEXT,
        cancelled_at TEXT,
        cancel_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        ${closeFactColumns.join(",\n        ")}
      );
      CREATE TABLE IF NOT EXISTS work_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        work_id TEXT NOT NULL REFERENCES work(id),
        type TEXT NOT NULL CHECK (type IN ('plain', 'checkpoint', 'failed', 'authority')),
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    const store = context.store;
    const missing = () => closeFactColumns.filter((column) => !store.hasColumn("work", column.split(" ")[0] as string));
    if (!store.readOnly && missing().length > 0) {
      store.database.transaction(() => {
        const added = missing();
        if (added.length === 0) return;
        store.migrate(added.map((column) => `ALTER TABLE work ADD COLUMN ${column};`).join("\n"));
        if (!added.includes("verdict_at TEXT")) return;
        store.migrate(`
          UPDATE work SET
            check_command = json_extract(closed.payload, '$.proof.command'),
            check_exit = json_extract(closed.payload, '$.proof.exitCode'),
            done_commit = json_extract(closed.payload, '$.proof.commit')
          FROM (
            SELECT entity_id, payload FROM event_log WHERE id IN (
              SELECT MAX(id) FROM event_log WHERE entity_type = 'work' AND type = 'work.done' GROUP BY entity_id
            )
          ) AS closed
          WHERE closed.entity_id = work.id;
        `);
      }).immediate();
    }

    const service = createWorkService(context);
    context.effect(() => context.provide("work", service));

    registerWorkAdd(context, service);
    registerWorkNote(context);
    registerWorkDone(context, service);
    registerWorkCancel(context, service);
    registerWorkShow(context, service);
    registerWorkList(context);
    registerWorkVerdict(context, service);
    registerWorkReview(context);
  },
};
