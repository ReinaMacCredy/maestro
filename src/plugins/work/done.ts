import {
  CliError,
  requiredPosition,
  stringOption,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import { constants } from "node:os";
import type { PluginContext } from "../../kernel/loader.ts";
import { resolveStoreLocation } from "../../kernel/store.ts";
import { modifiedTrackedFiles, namesCommit } from "../git-status.ts";
import { oneLine } from "../observability.ts";
import { refuseRetiredFlags } from "../retired.ts";
import {
  blockIfNeeded,
  requireWork,
  type GateResult,
  type ProofKind,
  type WorkRecord,
  type WorkService,
} from "./records.ts";

export interface CheckRecord {
  command: string;
  exitCode: number;
  durationMs: number;
  commit: string | null;
  clean: boolean | null;
}

export interface WorkDoneGateInput {
  check: string | null;
  children: WorkRecord[];
  proof: string | null;
  work: WorkRecord;
}

function gitOutput(root: string, args: string[]): string | null {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "ignore", stdout: "pipe" });
  return result.exitCode === 0 ? result.stdout.toString() : null;
}

function headCommit(root: string): string | null {
  return gitOutput(root, ["rev-parse", "HEAD"])?.trim() ?? null;
}

// The check's stdout joins stderr so a --json caller still reads one envelope on stdout.
function runCheck(command: string, root: string): CheckRecord {
  const started = performance.now();
  const result = Bun.spawnSync(["sh", "-c", command], { cwd: root, stdio: ["ignore", 2, 2] });
  const durationMs = Math.round(performance.now() - started);
  const status = gitOutput(root, ["status", "--porcelain"]);
  return {
    command,
    exitCode: result.exitCode ?? 128 + (constants.signals[result.signalCode as keyof typeof constants.signals] ?? 0),
    durationMs,
    commit: headCommit(root),
    clean: status === null ? null : status.trim() === "",
  };
}

export function checkLine(check: CheckRecord): string {
  const tree = check.clean === null ? "no tree" : check.clean ? "clean tree" : "dirty tree";
  return `check: ${oneLine(check.command, 160)} (exit ${check.exitCode}, ${check.durationMs} ms, commit ${check.commit ?? "none"}, ${tree})`;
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
        description: 'Close open work with --check "<command>" or --proof "<text>"; a failing check leaves it open.',
        flags: {
          "--check": {
            description: "Run this shell command in the repository root and record its exit code, duration, commit and tree state; a failing check leaves the work open.",
            value: true,
          },
          "--proof": {
            description: "Record text as the proof when no command can show it.",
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
  const check = stringOption(invocation, "check") ?? null;
  const proofText = stringOption(invocation, "proof") ?? null;
  if (check !== null && proofText !== null) {
    throw new CliError("INVALID_OPTION", `give one of --check or --proof: maestro work done ${id} --check "<command>" | --proof "<text>"`);
  }
  const work = requireOpen(context, id);
  if (check !== null && check.trim() === "") {
    throw new CliError("INVALID_VALUE", "--check needs a command to run");
  }
  blockIfNeeded(
    await context.events.waterfall<WorkDoneGateInput, GateResult>(
      "work.done",
      { work, check, children: service.children(id), proof: proofText },
      async () => ({ blocked: false }),
    ),
  );
  const root = resolveStoreLocation(process.cwd()).root;
  let proof: ProofRecord = { kind: "text" };
  let text = proofText;
  let proofKind: ProofKind | null = proofText === null ? null : "text";
  if (check !== null) {
    const record = runCheck(check, root);
    if (record.exitCode !== 0) failCheck(context, id, record);
    proof = { kind: "check", ...record };
    text = checkLine(record);
    proofKind = "check";
  } else if (proofText !== null && context.log.list("work", id).some((event) => event.type === "work.check-failed")) {
    proofKind = "text-after-failed-check";
  }
  const doneCommit = proof.kind === "check" ? proof.commit : headCommit(root);
  const completed = writeCompletion(context, service, { id, proof, proofKind, text, doneCommit });
  const modified = namesCommit((check ?? text) ?? "") ? 0 : await modifiedTrackedFiles(process.cwd());
  const unlanded = modified > 0
    ? `\nwarning: ${modified} tracked files are modified and the proof names no commit; a deliverable that only lives in the working tree is not landed`
    : "";
  const checked = proof.kind === "check"
    ? `\ncheck passed: ${proof.command} exited 0 in ${proof.durationMs} ms`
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
  completion: { id: string; proof: ProofRecord; proofKind: ProofKind | null; text: string | null; doneCommit: string | null },
): WorkRecord | null {
  const { id, proof, proofKind, text, doneCommit } = completion;
  const check = proof.kind === "check" ? proof : null;
  const complete = context.store.database.transaction(() => {
    requireOpen(context, id);
    const completed = context.store.database
      .query(
        `UPDATE work
                 SET state = 'done', proof = ?, proof_kind = ?, check_command = ?, check_exit = ?, done_commit = ?, updated_at = ?
                 WHERE id = ? AND state = 'open'`,
      )
      .run(text, proofKind, check?.command ?? null, check?.exitCode ?? null, doneCommit, new Date().toISOString(), id);
    if (completed.changes === 0) {
      throw new CliError("INVALID_STATE", `${id} changed while completion was pending`);
    }
    context.log.append({
      type: "work.done",
      entityType: "work",
      entityId: id,
      payload: { proof, proofKind, text },
    });
    return service.get(id);
  });
  return complete.immediate();
}
