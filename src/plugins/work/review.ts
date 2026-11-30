import { CliError, type CliInvocation, type CliResult } from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { resolveStoreLocation } from "../../kernel/store.ts";
import { gradeLabel, toWork, type Grade, type WorkRecord, type WorkRow } from "./records.ts";

interface ReviewItem {
  id: string;
  title: string;
  acceptance: string | null;
  grade: Grade | null;
  doneCommit: string | null;
  verdict: WorkRecord["verdict"];
}

const gradedByCheck: Array<Grade | null> = ["red-then-green", "green-before", "check"];
const shownLimit = 20;
const rangeForm = "maestro work review <base>..<head>";

function git(root: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: root,
    env: { ...process.env, LC_ALL: "C" },
    stderr: "pipe",
    stdout: "pipe",
  });
  return { ok: result.exitCode === 0, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function parseBase(range: string): string {
  const sides = range.split("..");
  const [base] = sides;
  if (base === undefined || sides.length !== 2 || sides.some((side) => side === "" || side.startsWith(".") || side.startsWith("-"))) {
    throw new CliError("INVALID_VALUE", `a range is two refs joined by two dots, not "${range}": ${rangeForm}`);
  }
  return base;
}

function commitsOf(root: string, range: string | null): { base: string | null; commits: Set<string> } {
  const base = range === null ? null : parseBase(range);
  const unknownRef = new CliError("INVALID_VALUE", `${range} names a ref this repository does not have: ${rangeForm}`);
  const listed = git(root, ["rev-list", range ?? "HEAD"]);
  if (!listed.ok) {
    if (listed.stderr.includes("not a git repository")) {
      throw new CliError("INVALID_STATE", "maestro work review reads commits; run it inside the git repository");
    }
    if (range === null) return { base: null, commits: new Set() };
    throw unknownRef;
  }
  const commits = new Set(listed.stdout.split("\n").filter((line) => line !== ""));
  if (base === null) return { base: null, commits };
  const resolved = git(root, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
  if (!resolved.ok) throw unknownRef;
  return { base: resolved.stdout.trim(), commits };
}

function item(work: WorkRecord): ReviewItem {
  return {
    id: work.id,
    title: work.title,
    acceptance: work.acceptance,
    grade: work.grade,
    doneCommit: work.doneCommit,
    verdict: work.verdict,
  };
}

function closedItems(count: number): string {
  return count === 1 ? "1 closed item" : `${count} closed items`;
}

function reviewWork(context: PluginContext, invocation: CliInvocation): CliResult {
  const range = invocation.positionals[0] ?? null;
  const { base, commits } = commitsOf(resolveStoreLocation(process.cwd()).root, range);
  const matched = context.store.database
    .query<WorkRow, []>("SELECT * FROM work WHERE state = 'done' ORDER BY CAST(SUBSTR(id, 2) AS INTEGER)")
    .all()
    .map(toWork)
    .filter((work) =>
      work.doneCommit !== null &&
      (commits.has(work.doneCommit) || work.doneCommit === base) &&
      (range !== null || work.verdict === null)
    );
  const reviewed = matched.filter((work) => work.verdict !== null);
  const byCheck = matched.filter((work) => work.verdict === null && gradedByCheck.includes(work.grade));
  const needsVerdict = matched.filter((work) => work.verdict === null && !gradedByCheck.includes(work.grade));
  const data = {
    range,
    needsVerdict: needsVerdict.map(item),
    byCheck: byCheck.map(item),
    reviewed: reviewed.map(item),
  };
  if (matched.length === 0) {
    return {
      data,
      text: range === null
        ? "review: no closed item reachable from HEAD is without a verdict"
        : `review: no closed item in ${range}`,
    };
  }
  const shown = range === null ? needsVerdict.slice(-shownLimit) : needsVerdict;
  const unshown = needsVerdict.length - shown.length;
  const lines = [
    range === null
      ? `review: ${closedItems(matched.length)} reachable from HEAD without a verdict`
      : `review: ${closedItems(matched.length)} in ${range}`,
    ...(shown.length > 0 ? ["needs a verdict:"] : []),
    ...shown.flatMap((work) => [
      `  ${work.id} [${gradeLabel(work)}] ${work.title}`,
      ...(work.acceptance === null ? [] : [`    acceptance: ${work.acceptance}`]),
    ]),
    ...(unshown > 0 ? [`${unshown} more need a verdict; name a range: ${rangeForm}`] : []),
    ...(byCheck.length > 0
      ? [`graded by a check: ${byCheck.length}${byCheck.length > shownLimit ? "" : ` (${byCheck.map((work) => work.id).join(", ")})`}`]
      : []),
    ...(reviewed.length > 0
      ? [`already reviewed: ${reviewed.length} (${reviewed.map((work) => `${work.id} ${work.verdict?.toUpperCase()}`).join(", ")})`]
      : []),
    ...(needsVerdict.length > 0
      ? [
        `read the change yourself (git diff ${range ?? "<base>..<head>"}), run what you need, edit nothing, then for each item:`,
        '  maestro work verdict <id> pass|fail|partial "<file:line evidence; for partial, what could not be checked>"',
      ]
      : []),
  ];
  return { data, text: lines.join("\n") };
}

export function registerWorkReview(context: PluginContext): void {
  context.effect(() =>
    context.cli.register("work review", (invocation) => reviewWork(context, invocation), {
      description: "List the closed work of a range that needs a reviewer's verdict, without the closer's proof; with no range, what HEAD reaches that has none.",
      mutates: false,
      positionals: [{ name: "base..head", required: false }],
    }),
  );
}
