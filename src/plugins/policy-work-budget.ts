import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { WorkAddGateInput, WorkService } from "./work.ts";

const defaultLimit = 3;

function limitFrom(config: unknown): number {
  const limit = (config as { limit?: unknown } | undefined)?.limit;
  return typeof limit === "number" && Number.isInteger(limit) && limit > 0 ? limit : defaultLimit;
}

export const policyWorkBudgetPlugin: BuiltInPlugin = {
  name: "policy-work-budget",
  formerNames: ["policy-card-budget"],
  defaultDisabled: true,
  inject: ["work"],
  requires:
    "gates work add: refuses a new work item while the store already holds <limit> (default 3) open work items; counts the whole store, so --parent does not reset it; command-path only, raw SQL is not covered",
  apply(context, config) {
    const limit = limitFrom(config);
    const work = context.work as WorkService;
    context.effect(() =>
      context.events.on<WorkAddGateInput>("work.add", async (_input, next) => {
        const open = work.list().filter((record) => record.state === "open");
        if (open.length < limit) return next();
        return {
          blocked: true,
          blockers: open.map((record) => ({ id: record.id, state: record.state })),
          origin: "policy-work-budget",
          reason:
            `the store already holds ${open.length} open work items: ${open.map((record) => record.id).join(", ")}; ` +
            `finish or cancel one first: maestro work done <id> | ` +
            `maestro work cancel <id> --reason "<why>"`,
        };
      })
    );
  },
};
