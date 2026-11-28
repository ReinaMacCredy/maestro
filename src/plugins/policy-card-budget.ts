import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { WorkAddGateInput, WorkService } from "./work.ts";

const defaultLimit = 3;

function limitFrom(config: unknown): number {
  const limit = (config as { limit?: unknown } | undefined)?.limit;
  return typeof limit === "number" && Number.isInteger(limit) && limit > 0 ? limit : defaultLimit;
}

export const policyCardBudgetPlugin: BuiltInPlugin = {
  name: "policy-card-budget",
  defaultDisabled: true,
  inject: ["work"],
  requires:
    "gates work add: refuses a new card while the store already holds <limit> (default 3) open or active cards; counts the store, not the session, so --parent and a rotated session id do not reset it; command-path only, raw SQL is not covered",
  apply(context, config) {
    const limit = limitFrom(config);
    const work = context.work as WorkService;
    context.effect(() =>
      context.events.on<WorkAddGateInput>("work.add", async (_input, next) => {
        const unfinished = work.list().filter((record) => record.state === "open" || record.state === "active");
        if (unfinished.length < limit) return next();
        return {
          blocked: true,
          blockers: unfinished.map((record) => ({ id: record.id, state: record.state })),
          origin: "policy-card-budget",
          reason:
            `the store already holds ${unfinished.length} open or active cards: ${unfinished.map((record) => record.id).join(", ")}; ` +
            `finish or cancel one first: maestro work done <id> | ` +
            `maestro work cancel <id> --reason "<why>"`,
        };
      })
    );
  },
};
