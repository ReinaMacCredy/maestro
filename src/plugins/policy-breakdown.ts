import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { WorkGateInput } from "./work.ts";
import { carriesFail } from "./work/records.ts";

function gateFor(input: WorkGateInput) {
  const open = input.children.filter((child) => child.state === "open");
  const first = open[0];
  if (!first) return failHold(input);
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

function failHold(input: WorkGateInput) {
  const failing = input.children.filter(carriesFail);
  const first = failing[0];
  if (!first) return null;
  return {
    blocked: true,
    blockers: failing.map((child) => ({ id: child.id, state: child.state })),
    command: `maestro work show ${first.id}`,
    origin: "policy-breakdown",
    reason:
      `${input.work.id} has a closed child that carries FAIL: ${failing.map((child) => child.id).join(", ")}; ` +
      `it closes once that child has a pass verdict: maestro work verdict ${first.id} pass "<evidence>"`,
  };
}

export const policyBreakdownPlugin: BuiltInPlugin = {
  name: "policy-breakdown",
  inject: ["work"],
  requires: "gates work list/done: every open child holds its parent, and so does a closed child that carries FAIL; the parent closes when every child is done or cancelled and no closed child carries FAIL",
  apply(context) {
    for (const event of ["work.ready", "work.done"] as const) {
      context.effect(() =>
        context.events.on<WorkGateInput>(event, async (input, next) => gateFor(input) ?? next())
      );
    }
  },
};
