import {
  CliError,
  requiredPosition,
  stringOption,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { blockerReply, retired } from "../retired.ts";
import {
  blockIfNeeded,
  requireWork,
  type GateResult,
  type WorkAddGateInput,
  type WorkGateInput,
  type WorkService,
} from "./records.ts";

export function registerWorkAdd(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    context.cli.register(
      "work add",
      async (invocation): Promise<CliResult> => {
        // room d126: there is no per-item collaboration mode. The flag is
        // declared hidden only so the refusal names the doctrine instead
        // of an unknown-flag error.
        if (invocation.options.mode !== undefined) {
          throw new CliError(
            "INVALID_OPTION",
            "--mode is not an option (room d126): items carry no collaboration tag",
          );
        }
        if (invocation.options["blocked-by"] !== undefined) throw retired("work add --blocked-by", blockerReply);
        return addWork(invocation);
      },
      {
        description: "Add a tracked work item.",
        flags: {
          "--kind": {
            description:
              "Set the work kind: feature|task|bug|chore|implement|idea|research (policies key on kind; default task).",
            value: true,
          },
          "--parent": { description: "Attach the item beneath a parent work ID.", value: true },
          "--blocked-by": { hidden: true, value: true, multiple: true },
          "--acceptance": { description: "Record the observable acceptance condition.", value: true },
          "--start": { description: "Also start the new item, as work start does." },
          "--mode": { hidden: true, value: true },
        },
        positionals: [{ name: "title", required: true }],
        rootDescription: "Manage tracked work, dependencies, and evidence.",
      },
    ),
  );

  async function addWork(invocation: CliInvocation): Promise<CliResult> {
    const start = invocation.options.start === true;
    const title = requiredPosition(invocation, 0, "work title");
    const parentId = stringOption(invocation, "parent") ?? null;
    let id = "";
    const now = new Date().toISOString();
    const kind = stringOption(invocation, "kind") ?? "task";
    const acceptance = stringOption(invocation, "acceptance") ?? null;
    const gate = await context.events.waterfall<WorkAddGateInput, GateResult>(
      "work.add",
      { kind, parentId, title },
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
              (id, title, kind, state, parent_id, acceptance, created_at, updated_at)
             VALUES (?, ?, ?, 'open', ?, ?, ?, ?)`,
        )
        .run(id, title, kind, parentId, acceptance, now, now);
      if (start) {
        blockIfNeeded(
          await context.events.waterfall<WorkGateInput, GateResult>(
            "work.start",
            { work: requireWork(context, id), children: [] },
            async () => ({ blocked: false }),
          ),
        );
        context.store.database
          .query("UPDATE work SET state = 'active', updated_at = ? WHERE id = ?")
          .run(now, id);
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
      payload: { title, kind, parentId, acceptance },
    });
    if (!start) return { data: { work: service.get(id) }, text: `${id} added: ${title}` };
    context.log.append({
      type: "work.start",
      entityType: "work",
      entityId: id,
      payload: {},
    });
    return {
      data: { work: service.get(id) },
      text: `${id} added: ${title}\n${id} started`,
    };
  }
}
