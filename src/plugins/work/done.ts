import {
  CliError,
  requiredPosition,
  stringOption,
  stringOptions,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import { constants } from "node:os";
import type { PluginContext } from "../../kernel/loader.ts";
import { resolveStoreLocation } from "../../kernel/store.ts";
import { modifiedTrackedFiles, namesCommit } from "../git-status.ts";
import { oneLine } from "../observability.ts";
import {
  blockerDetails,
  blockIfNeeded,
  requireWork,
  unresolvedBlockers,
  type GateResult,
  type WorkRecord,
  type WorkService,
} from "./records.ts";

interface CheckRecord {
  command: string;
  exitCode: number;
  durationMs: number;
  commit: string | null;
  clean: boolean | null;
}

function gitOutput(root: string, args: string[]): string | null {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "ignore", stdout: "pipe" });
  return result.exitCode === 0 ? result.stdout.toString() : null;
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
    commit: gitOutput(root, ["rev-parse", "HEAD"])?.trim() ?? null,
    clean: status === null ? null : status.trim() === "",
  };
}

export type ProofRecord = { kind: "text" } | ({ kind: "check" } & CheckRecord);

export function registerWorkDone(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    context.cli.register(
      "work done",
      (invocation) => completeWork(context, service, invocation),
      {
        description: "Complete open or active work with policy-checked evidence.",
        flags: {
          "--evidence": {
            description: "Record opaque completion evidence.",
            value: true,
          },
          "--candidate": {
            description: "Record an opaque commit or digest.",
            value: true,
          },
          "--check": {
            description: "Run this shell command in the repository root and record its exit code, duration, commit and tree state; a failing check is recorded and the card still closes.",
            value: true,
          },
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
  const id = requiredPosition(invocation, 0, "work id");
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
  const blockers = unresolvedBlockers(context, id);
  if (blockers.length > 0) {
    const details = blockerDetails(context, id, blockers);
    throw new CliError("BLOCKED", details.reason, {
      blockers: details.blockers,
      command: details.command,
    });
  }
  const evidence = stringOption(invocation, "evidence") ?? "";
  const candidate = stringOption(invocation, "candidate") ?? null;
  const claims = stringOptions(invocation, "claim");
  const proofs = stringOptions(invocation, "proof");
  const check = stringOption(invocation, "check") ?? null;
  if (check !== null && check.trim() === "") {
    throw new CliError("INVALID_VALUE", "--check needs a command to run");
  }
  const result = await context.events.waterfall<
    {
      check: string | null;
      children: WorkRecord[];
      claims: string[];
      evidence: string;
      proofs: string[];
      work: WorkRecord;
    },
    GateResult
  >(
    "work.done",
    {
      work,
      check,
      children: service.children(id),
      evidence,
      claims,
      proofs,
    },
    async (completion) => ({ blocked: false, evidence: completion.evidence }),
  );
  blockIfNeeded(result);
  const recordedEvidence = result.evidence ?? evidence;
  const proof: ProofRecord = check === null
    ? { kind: "text" }
    : { kind: "check", ...runCheck(check, resolveStoreLocation(process.cwd()).root) };
  const completed = writeCompletion(context, service, {
    candidate,
    claims,
    id,
    proof,
    proofs,
    recordedEvidence: recordedEvidence === "" && proof.kind === "check"
      ? `check: ${oneLine(proof.command, 160)} exited ${proof.exitCode}`
      : recordedEvidence,
  });
  const modified = candidate || namesCommit([recordedEvidence, ...claims, ...proofs].join(" "))
    ? 0
    : await modifiedTrackedFiles(process.cwd());
  const unlanded = modified > 0
    ? `\nwarning: ${modified} tracked files are modified and the evidence names no commit; a deliverable that only lives in the working tree is not landed`
    : "";
  const checked = proof.kind === "check"
    ? `\ncheck ${proof.exitCode === 0 ? "passed" : "failed"}: ${proof.command} exited ${proof.exitCode} in ${proof.durationMs} ms` +
      (proof.exitCode === 0 ? "" : "; recorded, and the card closed (observe mode)")
    : "";
  const reactions = (await context.events.serial("work.completed", completed)).filter((line) => typeof line === "string");
  return { data: { work: completed, proof }, text: [`${id} done${checked}${unlanded}`, ...reactions].join("\n") };
}

function writeCompletion(
  context: PluginContext,
  service: WorkService,
  completion: {
    candidate: string | null;
    claims: string[];
    id: string;
    proof: ProofRecord;
    proofs: string[];
    recordedEvidence: string;
  },
): WorkRecord | null {
  const { candidate, claims, id, proof, proofs, recordedEvidence } = completion;
  const complete = context.store.database.transaction(() => {
    const current = requireWork(context, id);
    if (current.state === "cancelled") {
      throw new CliError(
        "INVALID_STATE",
        `${id} is cancelled (${current.cancelReason ?? "no reason recorded"}); add a new work item instead`,
      );
    }
    if (current.state === "done") {
      throw new CliError("INVALID_STATE", `${id} is already done; nothing to complete`);
    }
    const completed = context.store.database
      .query(
        `UPDATE work
                 SET state = 'done', evidence = ?, candidate = ?, updated_at = ?
                 WHERE id = ? AND state IN ('open', 'active') AND cancelled_at IS NULL`,
      )
      .run(recordedEvidence, candidate, new Date().toISOString(), id);
    if (completed.changes === 0) {
      throw new CliError("INVALID_STATE", `${id} changed while completion was pending`);
    }
    context.log.append({
      type: "work.done",
      entityType: "work",
      entityId: id,
      payload: {
        candidate,
        evidence: recordedEvidence,
        claims,
        proofs,
        proof,
      },
    });
    return service.get(id);
  });
  return complete.immediate();
}
