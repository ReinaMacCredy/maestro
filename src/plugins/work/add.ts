import {
  CliError,
  requiredPosition,
  stringOption,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { blockerReply, kindReply, retired, startReply } from "../retired.ts";
import {
  blockIfNeeded,
  requireWork,
  type GateResult,
  type WorkAddGateInput,
  type WorkService,
} from "./records.ts";

export function registerWorkAdd(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    context.cli.register(
      "work add",
      async (invocation): Promise<CliResult> => {
        if (invocation.options["blocked-by"] !== undefined) throw retired("work add --blocked-by", blockerReply);
        if (invocation.options.start !== undefined) throw retired("work add --start", startReply);
        if (invocation.options.kind !== undefined) throw retired("work add --kind", kindReply);
        return addWork(invocation);
      },
      {
        description: "Add a tracked work item.",
        flags: {
          "--parent": { description: "Attach the item beneath a parent work ID.", value: true },
          "--blocked-by": { hidden: true, value: true, multiple: true },
          "--kind": { hidden: true, value: true },
          "--start": { hidden: true },
          "--acceptance": { description: "Record the observable acceptance condition.", value: true },
          "--authority": { description: "Record what the owner allows on this item; also written as an authority note.", value: true },
        },
        positionals: [{ name: "title", required: true }],
        rootDescription: "Manage tracked work and its proof.",
      },
    ),
  );

  async function addWork(invocation: CliInvocation): Promise<CliResult> {
    const title = requiredPosition(invocation, 0, "work title");
    const parentId = stringOption(invocation, "parent") ?? null;
    let id = "";
    const now = new Date().toISOString();
    const acceptance = stringOption(invocation, "acceptance") ?? null;
    const authority = stringOption(invocation, "authority") ?? null;
    const gate = await context.events.waterfall<WorkAddGateInput, GateResult>(
      "work.add",
      { parentId, title },
      async () => ({ blocked: false }),
    );
    blockIfNeeded(gate);
    context.store.database.exec("BEGIN IMMEDIATE");
    try {
      if (parentId) {
        const parent = requireWork(context, parentId);
        if (parent.state === "done" || parent.state === "cancelled") {
          throw new CliError(
            "INVALID_STATE",
            `${parentId} is ${parent.state} and cannot accept children; add new top-level work instead: maestro work add "<title>"`,
          );
        }
      }
      id = context.store.nextCountedId("w", ["work", "slp_work"]);
      context.store.database
        .query(
          `INSERT INTO work
              (id, title, state, parent_id, acceptance, authority, created_at, updated_at)
             VALUES (?, ?, 'open', ?, ?, ?, ?, ?)`,
        )
        .run(id, title, parentId, acceptance, authority, now, now);
      if (authority !== null) {
        context.store.database
          .query("INSERT INTO work_notes (work_id, type, text, created_at) VALUES (?, 'authority', ?, ?)")
          .run(id, authority, now);
      }
      context.store.database.exec("COMMIT");
    } catch (error) {
      try {
        context.store.database.exec("ROLLBACK");
      } catch {}
      throw error;
    }
    context.log.append({
      type: "work.add",
      entityType: "work",
      entityId: id,
      payload: { title, parentId, acceptance, authority },
    });
    return { data: { work: service.get(id) }, text: `${id} added: ${title}` };
  }
}
