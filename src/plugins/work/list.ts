import {
  CliError,
  stringOption,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import {
  gateDetails,
  gradeLabel,
  toWork,
  type GateResult,
  type Grade,
  type WorkGateInput,
  type WorkRecord,
  type WorkRow,
} from "./records.ts";

interface ListedWork extends WorkRecord {
  gate: { command: string | null; origin: string; reason: string } | null;
}

const doneBuckets: Array<[string, Grade[]]> = [
  ["by check", ["red-then-green", "green-before", "check", "other-check"]],
  ["with a failed check", ["check-failed"]],
  ["by text", ["text", "text-stated", "text-after-failed-check"]],
  ["with no proof", ["none"]],
];

export function registerWorkList(context: PluginContext): void {
  context.effect(() =>
    context.cli.register(
      "work list",
      (invocation) => listWorkItems(context, invocation),
      {
        description: "List open work with the gate that holds each parent; done and cancelled work is counted.",
        flags: {
          "--all": { description: "List every item, done and cancelled included." },
          "--parent": { description: "List the children of one work ID in every state.", value: true },
        },
        mutates: false,
      },
    ),
  );
}

async function listWorkItems(context: PluginContext, invocation: CliInvocation): Promise<CliResult> {
  const parentId = stringOption(invocation, "parent");
  const showAll = invocation.options.all === true;
  const database = context.store.database;
  if (parentId && !database.query("SELECT 1 FROM work WHERE id = ?").get(parentId)) {
    throw new CliError("NOT_FOUND", `work not found: ${parentId}; run: maestro work list`, {
      command: "maestro work list",
      id: parentId,
    });
  }
  const order = "ORDER BY CAST(SUBSTR(id, 2) AS INTEGER)";
  const rows = parentId
    ? database.query<WorkRow, [string]>(`SELECT * FROM work WHERE parent_id = ? ${order}`).all(parentId)
    : showAll
    ? database.query<WorkRow, []>(`SELECT * FROM work ${order}`).all()
    : database
        .query<WorkRow, []>(
          `SELECT * FROM work WHERE state = 'open' ${order}`,
        )
        .all();
  const counts = { open: 0, done: 0, cancelled: 0 };
  for (const row of database
    .query<{ count: number; state: keyof typeof counts }, []>("SELECT state, COUNT(*) AS count FROM work GROUP BY state")
    .all()) counts[row.state] = row.count;

  const childrenOf = new Map<string, WorkRecord[]>();
  for (const child of database
    .query<WorkRow, []>(
      `SELECT * FROM work WHERE parent_id IN (
                 SELECT id FROM work WHERE state = 'open'
               ) ${order}`,
    )
    .all()
    .map(toWork)) {
    childrenOf.set(child.parentId as string, [...childrenOf.get(child.parentId as string) ?? [], child]);
  }
  const works: ListedWork[] = [];
  for (const work of rows.map(toWork)) {
    let gate: ListedWork["gate"] = null;
    if (work.state === "open") {
      const result = await context.events.waterfall<WorkGateInput, GateResult>(
        "work.ready",
        { work, children: childrenOf.get(work.id) ?? [] },
        async () => ({ blocked: false }),
      );
      if (result.blocked) gate = { ...gateDetails(result), command: result.command ?? null };
    }
    works.push({
      ...work,
      gate,
    });
  }

  const shown = new Set(works.map((work) => work.id));
  const childrenByParent = new Map<string, ListedWork[]>();
  for (const work of works) {
    if (parentId || !work.parentId || !shown.has(work.parentId)) continue;
    childrenByParent.set(work.parentId, [...childrenByParent.get(work.parentId) ?? [], work]);
  }
  const render = (work: ListedWork, depth: number): string[] => {
    const indent = "  ".repeat(depth);
    return [
      `${indent}${work.id} [${gradeLabel(work)}] ${work.title}`,
      ...(work.gate ? [`${indent}  gated by ${work.gate.origin}: ${work.gate.reason}`] : []),
      ...(childrenByParent.get(work.id) ?? []).flatMap((child) => render(child, depth + 1)),
    ];
  };
  const lines = works
    .filter((work) => parentId || !work.parentId || !shown.has(work.parentId))
    .flatMap((work) => render(work, 0));
  if (!parentId && !showAll) {
    const done = database
      .query<WorkRow, []>("SELECT * FROM work WHERE state = 'done'")
      .all()
      .map(toWork);
    const grades = done.flatMap((work) => work.grade ?? []);
    const failed = done.filter((work) => work.verdict === "fail").length;
    const byGrade = [
      ...doneBuckets.flatMap(([words, members]) => {
        const count = grades.filter((grade) => members.includes(grade)).length;
        return count > 0 ? [`${count} ${words}`] : [];
      }),
      ...(failed > 0 ? [`${failed} reviewed FAIL`] : []),
    ];
    const hidden = [
      counts.done > 0 ? `${counts.done} done (${byGrade.join(", ")})` : null,
      counts.cancelled > 0 ? `${counts.cancelled} cancelled` : null,
    ].filter((part): part is string => part !== null);
    if (hidden.length > 0) lines.push(`${hidden.join(", ")} not shown; maestro work list --all`);
  }
  return {
    data: { works, counts },
    text: lines.length > 0
      ? lines.join("\n")
      : parentId
      ? `${parentId} has no children; add one: maestro work add "<title>" --parent ${parentId}`
      : 'no tracked work; add some: maestro work add "<title>"',
  };
}
