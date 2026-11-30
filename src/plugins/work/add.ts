import {
  CliError,
  requiredPosition,
  stringOption,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { resolveStoreLocation } from "../../kernel/store.ts";
import { oneLine } from "../observability.ts";
import { refuseRetiredFlags } from "../retired.ts";
import { runCheck, type CheckRecord } from "./check.ts";
import {
  blockIfNeeded,
  requireWork,
  type GateResult,
  type WorkAddGateInput,
  type WorkService,
} from "./records.ts";

function notRunnable(check: CheckRecord): boolean {
  return check.exitCode === 126 || check.exitCode === 127;
}

function statedLine(id: string, check: CheckRecord): string {
  if (notRunnable(check)) {
    return `check not runnable (exit ${check.exitCode}): ${oneLine(check.command, 160)}; ${id} is added without a stated check`;
  }
  return check.exitCode === 0
    ? "stated check already passes (exit 0); a close by it is graded green before"
    : `stated check is red (exit ${check.exitCode}); maestro work done ${id} runs it again`;
}

export function registerWorkAdd(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    context.cli.register(
      "work add",
      async (invocation): Promise<CliResult> => {
        refuseRetiredFlags("work add", invocation.options);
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
          "--check": {
            description: "Run this shell command once in the repository root and store it with its exit code as the stated check; maestro work done with neither --check nor --proof runs it again.",
            value: true,
          },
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
    const acceptance = stringOption(invocation, "acceptance") ?? null;
    const authority = stringOption(invocation, "authority") ?? null;
    const check = stringOption(invocation, "check") ?? null;
    if (check !== null && check.trim() === "") {
      throw new CliError("INVALID_VALUE", "--check needs a command to run");
    }
    const gate = await context.events.waterfall<WorkAddGateInput, GateResult>(
      "work.add",
      { parentId, title },
      async () => ({ blocked: false }),
    );
    blockIfNeeded(gate);
    requireOpenParent(parentId);
    const record = check === null ? null : runCheck(check, resolveStoreLocation(process.cwd()).root);
    const stated = record === null || notRunnable(record)
      ? { statedCheck: null, statedExit: null }
      : { statedCheck: record.command, statedExit: record.exitCode };
    const now = new Date().toISOString();
    context.store.database.exec("BEGIN IMMEDIATE");
    try {
      requireOpenParent(parentId);
      id = context.store.nextCountedId("w", ["work"]);
      context.store.database
        .query(
          `INSERT INTO work
              (id, title, state, parent_id, acceptance, authority, stated_check, stated_exit, created_at, updated_at)
             VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, title, parentId, acceptance, authority, stated.statedCheck, stated.statedExit, now, now);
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
      payload: { title, parentId, acceptance, authority, ...stated },
    });
    return { data: { work: service.get(id) }, text: [`${id} added: ${title}`, ...(record ? [statedLine(id, record)] : [])].join("\n") };
  }

  function requireOpenParent(parentId: string | null): void {
    if (!parentId) return;
    const parent = requireWork(context, parentId);
    if (parent.state === "done" || parent.state === "cancelled") {
      throw new CliError(
        "INVALID_STATE",
        `${parentId} is ${parent.state} and cannot accept children; add new top-level work instead: maestro work add "<title>"`,
      );
    }
  }
}
