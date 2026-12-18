import type { Database } from "bun:sqlite";
import { CliError } from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import type { CheckRecord } from "./check.ts";

type WorkState = "open" | "done" | "cancelled";
export type ProofKind = "check" | "text" | "text-after-failed-check";
export type NoteType = "plain" | "checkpoint" | "failed" | "authority";
export type Grade =
  | "red-then-green"
  | "green-before"
  | "check"
  | "other-check"
  | "check-failed"
  | "text"
  | "text-stated"
  | "text-after-failed-check"
  | "none";

export interface Checkpoint {
  at: string;
  avoid: string | null;
  next: string | null;
  state: string | null;
}

export interface WorkRecord {
  id: string;
  title: string;
  state: WorkState;
  parentId: string | null;
  acceptance: string | null;
  proof: string | null;
  proofKind: ProofKind | null;
  statedCheck: string | null;
  statedExit: number | null;
  checkCommand: string | null;
  checkExit: number | null;
  doneCommit: string | null;
  checks: CheckRecord[] | null;
  statement: string | null;
  grade: Grade | null;
  verdict: "pass" | "fail" | "partial" | null;
  verdictText: string | null;
  verdictAt: string | null;
  authority: string | null;
  checkpoint: Checkpoint | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkRow {
  id: string;
  title: string;
  state: WorkState;
  parent_id: string | null;
  acceptance: string | null;
  proof: string | null;
  proof_kind: ProofKind | null;
  stated_check?: string | null;
  stated_exit?: number | null;
  check_command?: string | null;
  check_exit?: number | null;
  done_commit?: string | null;
  checks?: string | null;
  statement?: string | null;
  verdict?: "pass" | "fail" | "partial" | null;
  verdict_text?: string | null;
  verdict_at?: string | null;
  authority: string | null;
  checkpoint_state: string | null;
  checkpoint_next: string | null;
  checkpoint_avoid: string | null;
  checkpoint_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

export function latestCheckpoints(
  database: Database,
  workIds: string[],
): Map<string, Checkpoint> {
  if (workIds.length === 0) return new Map();
  const placeholders = workIds.map(() => "?").join(", ");
  const rows = database
    .query<WorkRow, string[]>(
      `SELECT * FROM work WHERE id IN (${placeholders}) AND checkpoint_at IS NOT NULL
       ORDER BY (SELECT MAX(id) FROM work_notes WHERE work_id = work.id AND type = 'checkpoint') DESC`,
    )
    .all(...workIds);
  return new Map(rows.map((row) => [row.id, toWork(row).checkpoint as Checkpoint]));
}

export function latestAuthority(
  database: Database,
  workIds: string[],
): { text: string; workId: string } | null {
  if (workIds.length === 0) return null;
  const placeholders = workIds.map(() => "?").join(", ");
  const row = database
    .query<{ authority: string; work_id: string }, string[]>(
      `SELECT work_notes.work_id, work.authority FROM work_notes JOIN work ON work.id = work_notes.work_id
       WHERE work_notes.work_id IN (${placeholders}) AND work_notes.type = 'authority' AND work.authority IS NOT NULL
       ORDER BY work_notes.id DESC LIMIT 1`,
    )
    .get(...workIds);
  return row ? { text: row.authority, workId: row.work_id } : null;
}

export interface WorkService {
  get(id: string): WorkRecord | null;
  list(): WorkRecord[];
  children(id: string): WorkRecord[];
  snapshot(): WorkRecord[];
}

export interface WorkGateInput {
  children: WorkRecord[];
  work: WorkRecord;
}

export interface WorkAddGateInput {
  parentId: string | null;
  title: string;
}

export interface GateResult {
  blocked: boolean;
  blockers?: Array<{ id: string; state: string }>;
  command?: string;
  origin?: string;
  reason?: string;
}

export function grade(work: Omit<WorkRecord, "grade">): Grade | null {
  if (work.state !== "done") return null;
  if (work.checkExit !== null && work.checkExit !== 0) return "check-failed";
  if (work.checkCommand !== null) {
    if (work.statedCheck === null) return "check";
    if (work.checkCommand.trim() !== work.statedCheck.trim()) return "other-check";
    return work.statedExit === 0 ? "green-before" : "red-then-green";
  }
  if (work.proofKind === "text-after-failed-check") return "text-after-failed-check";
  if (work.proofKind === "check") return "check";
  if (work.proofKind === "text") return work.statedCheck === null ? "text" : "text-stated";
  return "none";
}

const gradeText: Record<Exclude<Grade, "check-failed">, string> = {
  "red-then-green": "check: red then green",
  "green-before": "check: green before",
  check: "check",
  "other-check": "check: not the stated one",
  text: "text",
  "text-stated": "text: the stated check was not run",
  "text-after-failed-check": "text after a failed check",
  none: "no proof",
};

export function gradeLabel(work: WorkRecord): string {
  if (work.grade === null) return work.state;
  const label = work.grade === "check-failed" ? `done, check failed: exit ${work.checkExit}` : `done, ${gradeText[work.grade]}`;
  return work.verdict ? `${label}; reviewed ${work.verdict.toUpperCase()}` : label;
}

export function carriesFail(work: WorkRecord): boolean {
  if (work.state !== "done") return false;
  return work.verdict === "fail" || (work.grade === "check-failed" && work.verdict !== "pass");
}

export function toWork(row: WorkRow): WorkRecord {
  const work: Omit<WorkRecord, "grade"> = {
    id: row.id,
    title: row.title,
    state: row.state,
    parentId: row.parent_id,
    acceptance: row.acceptance,
    proof: row.proof,
    proofKind: row.proof_kind,
    statedCheck: row.stated_check ?? null,
    statedExit: row.stated_exit ?? null,
    checkCommand: row.check_command ?? null,
    checkExit: row.check_exit ?? null,
    doneCommit: row.done_commit ?? null,
    checks: row.checks ? (JSON.parse(row.checks) as CheckRecord[]) : null,
    statement: row.statement ?? null,
    verdict: row.verdict ?? null,
    verdictText: row.verdict_text ?? null,
    verdictAt: row.verdict_at ?? null,
    authority: row.authority,
    checkpoint: row.checkpoint_at === null
      ? null
      : { state: row.checkpoint_state, next: row.checkpoint_next, avoid: row.checkpoint_avoid, at: row.checkpoint_at },
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  return { ...work, grade: grade(work) };
}

export function getWork(context: PluginContext, id: string): WorkRecord | null {
  const row = context.store.database
    .query<WorkRow, [string]>("SELECT * FROM work WHERE id = ?")
    .get(id);
  return row ? toWork(row) : null;
}

export function requireWork(context: PluginContext, id: string): WorkRecord {
  const work = getWork(context, id);
  if (!work) {
    throw new CliError("NOT_FOUND", `work not found: ${id}; run: maestro work list`, {
      command: "maestro work list",
      id,
    });
  }
  return work;
}

export function listWork(context: PluginContext): WorkRecord[] {
  return context.store.database
    .query<WorkRow, []>("SELECT * FROM work ORDER BY CAST(SUBSTR(id, 2) AS INTEGER)")
    .all()
    .map(toWork);
}

export function blockIfNeeded(result: GateResult): void {
  if (!result.blocked) return;
  const details = gateDetails(result);
  throw new CliError("GATE_BLOCKED", details.reason, {
    origin: details.origin,
    ...(result.blockers ? { blockers: result.blockers } : {}),
    ...(result.command ? { command: result.command } : {}),
  });
}

export function gateDetails(result: GateResult): { origin: string; reason: string } {
  return {
    origin: result.origin ?? "unknown",
    reason: result.reason ?? "gate blocked",
  };
}
