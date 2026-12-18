import {
  CliError,
  requiredPosition,
  stringOption,
  stringOptions,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { resolveStoreLocation } from "../../kernel/store.ts";
import { modifiedTrackedFiles, namesCommit } from "../git-status.ts";
import { oneLine } from "../observability.ts";
import { refuseRetiredFlags } from "../retired.ts";
import { checkLine, headCommit, runCheck, type CheckRecord } from "./check.ts";
import {
  blockIfNeeded,
  requireWork,
  type GateResult,
  type ProofKind,
  type WorkRecord,
  type WorkService,
} from "./records.ts";

export interface WorkDoneGateInput {
  checks: string[];
  children: WorkRecord[];
  proof: string | null;
  work: WorkRecord;
}

export type ProofRecord = { kind: "text" } | ({ kind: "check" } & CheckRecord);

function ordinal(count: number): string {
  return count === 3 ? "third failed check" : `failed check ${count}`;
}

export function registerWorkDone(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    context.cli.register(
      "work done",
      (invocation) => completeWork(context, service, invocation),
      {
        description: 'Close open work with --check "<command>", --proof "<text>", or both; with neither flag, the check stated at add runs; a failing check leaves it open.',
        flags: {
          "--check": {
            description: "Run this shell command in the repository root and record its exit code, duration, commit and tree state; give it again for more checks, run in order; the first that fails leaves the work open.",
            multiple: true,
            value: true,
          },
          "--proof": {
            description: "Record text as the proof when no command can show it. Beside --check, it is recorded as your own statement.",
            value: true,
          },
          "--evidence": { hidden: true, value: true },
          "--claim": { hidden: true, value: true, multiple: true },
          "--candidate": { hidden: true, value: true },
        },
        positionals: [{ name: "id", required: true }],
      },
    ),
  );
}

async function completeWork(
  context: PluginContext,
  service: WorkService,
  invocation: CliInvocation,
): Promise<CliResult> {
  refuseRetiredFlags("work done", invocation.options);
  const id = requiredPosition(invocation, 0, "work id");
  const checkFlags = stringOptions(invocation, "check");
  const proofText = stringOption(invocation, "proof") ?? null;
  const work = requireOpen(context, id);
  if (checkFlags.some((command) => command.trim() === "")) {
    throw new CliError("INVALID_VALUE", "--check needs a command to run");
  }
  const checks = checkFlags.length > 0 ? checkFlags : proofText === null && work.statedCheck !== null ? [work.statedCheck] : [];
  blockIfNeeded(
    await context.events.waterfall<WorkDoneGateInput, GateResult>(
      "work.done",
      { work, checks, children: service.children(id), proof: proofText },
      async () => ({ blocked: false }),
    ),
  );
  const root = resolveStoreLocation(process.cwd()).root;
  const records: CheckRecord[] = [];
  for (const command of checks) {
    const record = runCheck(command, root);
    if (record.exitCode !== 0) failCheck(context, id, record);
    records.push(record);
  }
  // The grade reads one command (check_command), so it is the stated one when it ran (d931).
  const graded = records.find((record) => record.command.trim() === work.statedCheck?.trim()) ?? records[0];
  const proof: ProofRecord = graded ? { kind: "check", ...graded } : { kind: "text" };
  const proofKind: ProofKind | null = graded
    ? "check"
    : proofText === null
    ? null
    : context.log.list("work", id).some((event) => event.type === "work.check-failed")
    ? "text-after-failed-check"
    : "text";
  // The search index reads the proof column, so the statement rides in it beside the check lines.
  const text = graded
    ? [...records.map(checkLine), ...(proofText === null ? [] : [`statement: ${proofText}`])].join("\n")
    : proofText;
  const doneCommit = records.length > 0 ? (records.at(-1) as CheckRecord).commit : headCommit(root);
  const completed = writeCompletion(context, service, { id, proof, proofKind, text, doneCommit, records, statement: proofText });
  const modified = namesCommit([...checks, proofText ?? ""].join("\n")) ? 0 : await modifiedTrackedFiles(process.cwd());
  const unlanded = modified > 0
    ? `\nwarning: ${modified} tracked files are modified and the proof names no commit; a deliverable that only lives in the working tree is not landed`
    : "";
  const checked = records.length > 0
    ? records.map((record) => `\ncheck passed: ${record.command} exited 0 in ${record.durationMs} ms`).join("")
    : proofKind === "text-after-failed-check"
    ? " (text after a failed check)"
    : "";
  const reactions = (await context.events.serial("work.completed", completed)).filter((line) => typeof line === "string");
  return { data: { work: completed, proof }, text: [`${id} done${checked}${unlanded}`, ...reactions].join("\n") };
}

function requireOpen(context: PluginContext, id: string): WorkRecord {
  const work = requireWork(context, id);
  if (work.state === "cancelled") {
    throw new CliError(
      "INVALID_STATE",
      `${id} is cancelled (${work.cancelReason ?? "no reason recorded"}); add a new work item instead`,
    );
  }
  if (work.state === "done") {
    throw new CliError("INVALID_STATE", `${id} is already done; nothing to complete`);
  }
  return work;
}

function failCheck(context: PluginContext, id: string, check: CheckRecord): never {
  const failures = context.store.database.transaction(() => {
    requireOpen(context, id);
    context.store.database
      .query("INSERT INTO work_notes (work_id, type, text, created_at) VALUES (?, 'failed', ?, ?)")
      .run(id, `check: ${oneLine(check.command, 160)} exited ${check.exitCode}`, new Date().toISOString());
    context.log.append({ type: "work.check-failed", entityType: "work", entityId: id, payload: check });
    return context.store.database
      .query<{ count: number }, [string]>("SELECT count(*) AS count FROM work_notes WHERE work_id = ? AND type = 'failed'")
      .get(id)?.count ?? 0;
  }).immediate();
  const stop = failures >= 3 ? ` | ${ordinal(failures)} on ${id}: stop and report to the owner before another attempt` : "";
  throw new CliError(
    "CHECK_FAILED",
    `${id} stays open: check exited ${check.exitCode}: ${oneLine(check.command, 160)}; fix it and run the check again, or close with maestro work done ${id} --proof "<text>" when no command can show it${stop}`,
    { check, failures, id },
  );
}

function writeCompletion(
  context: PluginContext,
  service: WorkService,
  completion: {
    id: string;
    proof: ProofRecord;
    proofKind: ProofKind | null;
    text: string | null;
    doneCommit: string | null;
    records: CheckRecord[];
    statement: string | null;
  },
): WorkRecord | null {
  const { id, proof, proofKind, text, doneCommit, records, statement } = completion;
  const check = proof.kind === "check" ? proof : null;
  const checks = records.length > 0 ? records : null;
  const complete = context.store.database.transaction(() => {
    requireOpen(context, id);
    const completed = context.store.database
      .query(
        `UPDATE work
                 SET state = 'done', proof = ?, proof_kind = ?, check_command = ?, check_exit = ?, done_commit = ?, checks = ?, statement = ?,
                     updated_at = ?
                 WHERE id = ? AND state = 'open'`,
      )
      .run(
        text,
        proofKind,
        check?.command ?? null,
        check?.exitCode ?? null,
        doneCommit,
        checks === null ? null : JSON.stringify(checks),
        statement,
        new Date().toISOString(),
        id,
      );
    if (completed.changes === 0) {
      throw new CliError("INVALID_STATE", `${id} changed while completion was pending`);
    }
    context.log.append({
      type: "work.done",
      entityType: "work",
      entityId: id,
      payload: { proof, proofKind, text, checks, statement },
    });
    return service.get(id);
  });
  return complete.immediate();
}
