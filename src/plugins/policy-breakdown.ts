import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { WorkGateInput } from "./work.ts";

function gateFor(input: WorkGateInput) {
  const open = input.children.filter((child) => child.state === "open");
  const first = open[0];
  if (!first) return null;
  const command = `maestro work show ${first.id}`;
  return {
    blocked: true,
    blockers: open.map((child) => ({ id: child.id, state: child.state })),
    command,
    origin: "policy-breakdown",
    reason:
      `${input.work.id} has open children: ${open.map((child) => child.id).join(", ")}; ` +
      `it closes when every child is done or cancelled: ${command}`,
  };
}

export const policyBreakdownPlugin: BuiltInPlugin = {
  name: "policy-breakdown",
  inject: ["work"],
  requires: "gates work list/done: every open child holds its parent; the parent closes when every child is done or cancelled",
  apply(context) {
    for (const event of ["work.ready", "work.done"] as const) {
      context.effect(() =>
        context.events.on<WorkGateInput>(event, async (input, next) => gateFor(input) ?? next())
      );
    }
  },
};
