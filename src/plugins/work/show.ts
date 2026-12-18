import {
  CliError,
  requiredPosition,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import type { DecisionService } from "../decision.ts";
import { forwardToHub, hubId, isHubStore } from "../hub.ts";
import { oneLine } from "../observability.ts";
import type { TopicService, TopicSummary } from "../topic.ts";
import { checkFacts } from "./check.ts";
import { gradeLabel, requireWork, type WorkRecord, type WorkService } from "./records.ts";

interface WorkNoteRow {
  text: string;
  type: string;
  created_at: string;
}

function headLines(work: WorkRecord): string[] {
  const checkpoint = work.checkpoint;
  return [
    `${work.id} [${gradeLabel(work)}] ${work.title}`,
    `acceptance: ${work.acceptance ?? "none recorded"}`,
    `authority: ${work.authority ?? "none recorded: ask before editing"}`,
    ...(work.statedCheck ? [`stated check: ${oneLine(work.statedCheck, 160)} (exit ${work.statedExit} at add)`] : []),
    ...(work.state === "done" ? proofLines(work) : []),
    ...(work.verdict ? [`verdict: ${work.verdict.toUpperCase()}: ${work.verdictText}`] : []),
    ...(work.state === "cancelled" ? [`cancel reason: ${work.cancelReason ?? "none recorded"}`] : []),
    ...(checkpoint
      ? [
          "checkpoint:",
          `  state: ${checkpoint.state || "none recorded"}`,
          `  next: ${checkpoint.next || "none recorded"}`,
          `  avoid: ${checkpoint.avoid || "none recorded"}`,
        ]
      : ["checkpoint: none recorded"]),
  ];
}

// A text close, or a check close an earlier release recorded, has no checks list and reads as before d934.
function proofLines(work: WorkRecord): string[] {
  if (work.checks === null) {
    return [
      work.proofKind === "text-after-failed-check"
        ? `proof (text after a failed check): ${work.proof ?? "none recorded"}`
        : `proof: ${work.proof ?? "none recorded"}`,
    ];
  }
  return [
    "checks (run by maestro):",
    ...work.checks.map((check) => `  ${checkFacts(check)}`),
    ...(work.statement === null ? [] : [`statement (the closer's own words): ${work.statement}`]),
  ];
}

interface WorkShowData {
  work: WorkRecord;
  parent: string | null;
  children: WorkRecord[];
  failed: Array<{ text: string; createdAt: string }>;
  notes: Array<{ text: string; createdAt: string }>;
  noteCount: number;
  decisions: Array<{ id: string; state: string; text: string }>;
  topics: TopicSummary[];
}

function topicLines(topic: TopicSummary): string[] {
  return [
    `topic: ${topic.slug}`,
    ...topic.files.map((name) => `  ${name}`),
    ...(topic.verifyRows > 0 ? [`topic check: ${topic.verifyFilled} of ${topic.verifyRows} VERIFY rows have a result`] : []),
  ];
}

function workShowText({ work, children, failed, notes, noteCount, decisions, topics }: WorkShowData): string {
  const open = work.state === "open";
  return [
    ...headLines(work),
    ...(work.parentId ? [`parent: ${work.parentId}`] : []),
    ...(children.length > 0
      ? ["children:", ...children.map((child) => `  ${child.id} [${gradeLabel(child)}] ${child.title}`)]
      : []),
    ...(children.length > 0 && open ? ["closes when every child is done or cancelled and no closed child carries FAIL"] : []),
    ...(failed.length > 0
      ? [`failed checks: ${failed.length}`, ...failed.map((note, index) => `  ${index + 1}. ${note.text}`)]
      : []),
    ...topics.flatMap(topicLines),
    ...(notes.length < noteCount
      ? [`notes: ${noteCount}, showing the last ${notes.length}; maestro work show ${work.id} --notes all`]
      : []),
    ...notes.map((note) => `note: ${note.text}`),
    ...decisions.map((decision) => `decision: ${decision.id} [${decision.state}] ${decision.text}`),
    ...(open
      ? [
          "close:",
          ...(work.statedCheck ? [`  maestro work done ${work.id}   runs the stated check: ${oneLine(work.statedCheck, 160)}`] : []),
          `  maestro work done ${work.id} --check "<command>"   runs the command and records it; a check that fails leaves the work open`,
          `  maestro work done ${work.id} --proof "<text>"   records text when no command can show it`,
        ]
      : []),
  ].join("\n");
}

export function registerWorkShow(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    context.cli.register("work show", async (invocation): Promise<CliResult> => {
      const named = requiredPosition(invocation, 0, "work id");
      const window = invocation.options.notes;
      const hub = hubId(named);
      if (hub !== null && !isHubStore(context.store.path)) {
        const args = typeof window === "string" ? [hub, "--notes", window] : [hub];
        const data = await forwardToHub<WorkShowData>("work show", args, { MAESTRO_READ_ONLY: "1" });
        return { data, text: workShowText(data) };
      }
      const work = requireWork(context, hub ?? named);
      const children = service.children(work.id);
      const noteRows = context.store.database
        .query<WorkNoteRow, [string]>(
          "SELECT text, type, created_at FROM work_notes WHERE work_id = ? AND type IN ('plain', 'failed') ORDER BY id",
        )
        .all(work.id);
      const failed = noteRows
        .filter((note) => note.type === "failed")
        .map((note) => ({ text: note.text, createdAt: note.created_at }));
      const allNotes = noteRows
        .filter((note) => note.type === "plain")
        .map((note) => ({ text: note.text, createdAt: note.created_at }));
      // The live slice is the last few notes (d821); a relay can leave dozens.
      let noteLimit = 5;
      if (window === "all") noteLimit = allNotes.length;
      else if (typeof window === "string") {
        noteLimit = Number(window);
        if (!Number.isInteger(noteLimit) || noteLimit < 0) {
          throw new CliError("INVALID_VALUE", "--notes takes a non-negative integer or all", { notes: window });
        }
      }
      const notes = allNotes.slice(Math.max(0, allNotes.length - noteLimit));
      const decisions = ((context.decision as DecisionService | undefined)?.list() ?? [])
        .filter((decision) => decision.workId === work.id);
      const topics = (context.topic as TopicService | undefined)?.openForWork(work.id) ?? [];
      const data: WorkShowData = { work, parent: work.parentId, children, failed, notes, noteCount: allNotes.length, decisions, topics };
      return { data, text: workShowText(data) };
    }, {
      description: "Show one work item: acceptance, authority, proof, checkpoint, children, failed checks, the last five notes and how to close it.",
      flags: { "--notes": { description: "How many notes to print, newest last: an integer or all (default 5).", value: true } },
      mutates: false,
      positionals: [{ name: "id", required: true }],
    }),
  );
}
