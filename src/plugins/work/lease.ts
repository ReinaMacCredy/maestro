import {
  CliError,
  requiredPosition,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { registerSessionCommand } from "../session-required.ts";
import {
  blockerDetails,
  blockIfNeeded,
  requireWork,
  unresolvedBlockers,
  type GateResult,
  type WorkGateInput,
  type WorkRecord,
  type WorkService,
} from "./records.ts";

function requireStartable(context: PluginContext, id: string): WorkRecord {
  const work = requireWork(context, id);
  if (work.state === "done") throw new CliError("INVALID_STATE", `${id} is already done`);
  if (work.state === "cancelled") {
    throw new CliError(
      "INVALID_STATE",
      `${id} is cancelled (${work.cancelReason ?? "no reason recorded"}); add a new work item instead`,
    );
  }
  const blockers = unresolvedBlockers(context, id);
  if (blockers.length > 0) {
    const details = blockerDetails(context, id, blockers);
    throw new CliError("BLOCKED", details.reason, {
      blockers: details.blockers,
      command: details.command,
    });
  }
  return work;
}

export function registerWorkStart(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    registerSessionCommand(context, "work start", async (invocation): Promise<CliResult> => {
      const id = requiredPosition(invocation, 0, "work id");
      const work = requireStartable(context, id);
      const result = await context.events.waterfall<WorkGateInput, GateResult>(
        "work.start",
        { work, children: service.children(id) },
        async () => ({ blocked: false }),
      );
      blockIfNeeded(result);
      const start = context.store.database.transaction(() => {
        requireStartable(context, id);
        context.store.database
          .query("UPDATE work SET state = 'active', updated_at = ? WHERE id = ?")
          .run(new Date().toISOString(), id);
        context.log.append({
          type: "work.start",
          entityType: "work",
          entityId: id,
          sessionId: context.sessions.current().id,
          payload: {},
        });
        return service.get(id);
      });
      return { data: { work: start.immediate() }, text: `${id} started` };
    }, {
      description: "Start work: mark it active.",
      positionals: [{ name: "id", required: true }],
    }),
  );
}
