import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { WorkDoneGateInput } from "./work/done.ts";

export const policyProofPlugin: BuiltInPlugin = {
  name: "policy-proof",
  inject: ["work"],
  requires: 'gates work done: requires --check "<command>" or --proof "<text>"',
  apply(context) {
    context.effect(() =>
      context.events.on<WorkDoneGateInput>("work.done", async (input, next) => {
        if (input.checks.some((check) => check.trim()) || input.proof?.trim()) return next();
        return {
          blocked: true,
          origin: "policy-proof",
          reason:
            `${input.work.id} needs proof to close; run: maestro work done ${input.work.id} ` +
            `--check "<command>" to have maestro run and record the check, or --proof "<text>" when no command can show it`,
        };
      }),
    );
  },
};
