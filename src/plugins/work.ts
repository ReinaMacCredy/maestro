import type { BuiltInPlugin } from "../kernel/loader.ts";
import { registerWorkAdd } from "./work/add.ts";
import { registerWorkCancel } from "./work/cancel.ts";
import { registerWorkDone } from "./work/done.ts";
import { registerWorkList } from "./work/list.ts";
import { registerWorkNote } from "./work/note.ts";
import { createWorkService } from "./work/service.ts";
import { registerWorkShow } from "./work/show.ts";

export { latestCheckpoints } from "./work/records.ts";
export type { Checkpoint, WorkAddGateInput, WorkGateInput, WorkRecord, WorkService } from "./work/records.ts";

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
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS work_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        work_id TEXT NOT NULL REFERENCES work(id),
        type TEXT NOT NULL CHECK (type IN ('plain', 'checkpoint', 'failed', 'authority')),
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    const service = createWorkService(context);
    context.effect(() => context.provide("work", service));

    registerWorkAdd(context, service);
    registerWorkNote(context);
    registerWorkDone(context, service);
    registerWorkCancel(context, service);
    registerWorkShow(context, service);
    registerWorkList(context);
  },
};
