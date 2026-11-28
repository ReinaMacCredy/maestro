import {
  CliError,
  requiredPosition,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import type { DecisionService } from "../decision.ts";
import {
  blockerDetails,
  blockIfNeeded,
  latestCheckpoints,
  requireWork,
  unresolvedBlockers,
  type GateResult,
  type WorkGateInput,
  type WorkRecord,
  type WorkService,
} from "./records.ts";

function oneLine(value: string, limit: number): string {
  const compact = value.replaceAll(/\s+/g, " ").trim();
  return compact.length <= limit ? compact : `${compact.slice(0, limit - 1).trimEnd()}…`;
}

function startContext(context: PluginContext, service: WorkService, work: WorkRecord): string[] {
  const id = work.id;
  const linked = (context.decision as DecisionService | undefined)?.lockedForWork(id, 3) ?? { decisions: [], total: 0 };
  const more = linked.total - linked.decisions.length;
  const open = service.children(id).filter((child) => child.state === "open" || child.state === "active");
  const shown = open.slice(0, 10).map((child) => child.id);
  const next = latestCheckpoints(context.store.database, [id]).get(id)?.next ?? "";
  const proof = context.loader.records.some((record) => record.name === "policy-proof" && record.status === "active");
  return [
    work.acceptance ? `accept: ${oneLine(work.acceptance, 160)}` : null,
    ...linked.decisions.map((decision) => `decision ${decision.id}: ${oneLine(decision.text, 140)}`),
    more > 0 ? `decisions: +${more} more; maestro decision list --work ${id}` : null,
    open.length > 0
      ? `open children: ${[...shown, ...(open.length > shown.length ? [`+${open.length - shown.length} more`] : [])].join(", ")}`
      : null,
    next ? `next: ${oneLine(next, 160)}` : null,
    `close: maestro work done ${id}${proof ? ' --check "<command>"' : ""}`,
  ].filter((line): line is string => line !== null);
}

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
    context.cli.register("work start", async (invocation): Promise<CliResult> => {
      const id = requiredPosition(invocation, 0, "work id");
      const work = requireStartable(context, id);
      const result = await context.events.waterfall<WorkGateInput, GateResult>(
        "work.start",
        { work, children: service.children(id) },
        async () => ({ blocked: false }),
      );
      blockIfNeeded(result);
      const start = context.store.database.transaction(() => {
        if (requireStartable(context, id).state === "active") return service.get(id);
        context.store.database
          .query("UPDATE work SET state = 'active', updated_at = ? WHERE id = ?")
          .run(new Date().toISOString(), id);
        context.log.append({
          type: "work.start",
          entityType: "work",
          entityId: id,
          payload: {},
        });
        return service.get(id);
      });
      return {
        data: { work: start.immediate() },
        text: [`${id} started`, ...startContext(context, service, work)].join("\n"),
      };
    }, {
      description: "Start work: mark it active.",
      positionals: [{ name: "id", required: true }],
    }),
  );
}
