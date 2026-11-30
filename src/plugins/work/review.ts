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

function parseRange(range: string): [string, string] {
  const sides = range.split("..");
  const [base, head] = sides;
  if (base === undefined || head === undefined || sides.length !== 2 || sides.some((side) => side === "" || side.startsWith(".") || side.startsWith("-"))) {
    throw new CliError("INVALID_VALUE", `a range is two refs joined by two dots, not "${range}": ${rangeForm}`);
  }
  return [base, head];
}

function commitSet(stdout: string): Set<string> {
  return new Set(stdout.split("\n").filter((line) => line !== ""));
}

interface Placing {
  reached: Set<string>;
  since: number;
}

function commitsOf(root: string, range: string | null): { mergeBase: string | null; commits: Set<string>; placing: Placing | null } {
  const unknownRef = new CliError("INVALID_VALUE", `${range} names a ref this repository does not have: ${rangeForm}`);
  const sides = range === null ? null : parseRange(range);
  const listed = git(root, ["rev-list", range ?? "HEAD"]);
  if (!listed.ok) {
    if (listed.stderr.includes("not a git repository")) {
      throw new CliError("INVALID_STATE", "maestro work review reads commits; run it inside the git repository");
    }
    if (range === null) return { mergeBase: null, commits: new Set(), placing: null };
    throw unknownRef;
  }
  const commits = commitSet(listed.stdout);
  if (sides === null) return { mergeBase: null, commits, placing: null };
  const reached = git(root, ["rev-list", "--all", sides[1], "--"]);
  if (!reached.ok) throw unknownRef;
  const merged = git(root, ["merge-base", ...sides]);
  if (!merged.ok) return { mergeBase: null, commits, placing: null };
  const mergeBase = merged.stdout.trim();
  const dated = [
    git(root, ["show", "-s", "--format=%ct", mergeBase]),
    ...(commits.size === 0 ? [] : [git(root, ["rev-list", "--format=%at", sides.join("..")])]),
  ];
  let since = Number.POSITIVE_INFINITY;
  for (const line of dated.flatMap((result) => result.stdout.split("\n"))) {
    if (/^\d+$/.test(line)) since = Math.min(since, Number(line) * 1000);
  }
  return {
    mergeBase,
    commits,
    placing: dated.every((result) => result.ok) && Number.isFinite(since) ? { reached: commitSet(reached.stdout), since } : null,
  };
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

function named(works: WorkRecord[], around: (ids: string) => string): string {
  return works.length > shownLimit ? "" : around(works.map((work) => work.id).join(", "));
}

function unplacedLine(works: WorkRecord[]): string {
  const ids = named(works, (names) => `: ${names}`);
  return works.length === 1
    ? `1 closed item without a verdict was closed since the base at a commit no branch holds now (amended or rebased away); this list cannot place it${ids}`
    : `${works.length} closed items without a verdict were closed since the base at commits no branch holds now (amended or rebased away); this list cannot place them${ids}`;
}

function reviewWork(context: PluginContext, invocation: CliInvocation): CliResult {
  const range = invocation.positionals[0] ?? null;
  const { mergeBase, commits, placing } = commitsOf(resolveStoreLocation(process.cwd()).root, range);
  const done = context.store.database
    .query<WorkRow, []>("SELECT * FROM work WHERE state = 'done' ORDER BY CAST(SUBSTR(id, 2) AS INTEGER)")
    .all()
    .map(toWork);
  const matched = done.filter((work) =>
    work.doneCommit !== null &&
    (commits.has(work.doneCommit) || work.doneCommit === mergeBase) &&
    (range !== null || work.verdict === null)
  );
  const unreviewed = matched.filter((work) => work.verdict === null);
  const reviewed = matched.filter((work) => work.verdict !== null);
  const atBase = unreviewed.filter((work) => work.doneCommit === mergeBase);
  const inRange = unreviewed.filter((work) => work.doneCommit !== mergeBase);
  const byCheck = inRange.filter((work) => gradedByCheck.includes(work.grade));
  const needsVerdict = inRange.filter((work) => !gradedByCheck.includes(work.grade));
  const unplaced = placing === null ? [] : done.filter((work) =>
    work.doneCommit !== null &&
    work.verdict === null &&
    !gradedByCheck.includes(work.grade) &&
    !placing.reached.has(work.doneCommit) &&
    Date.parse(work.updatedAt) >= placing.since
  );
  const data = {
    range,
    needsVerdict: needsVerdict.map(item),
    byCheck: byCheck.map(item),
    atBase: atBase.map(item),
    reviewed: reviewed.map(item),
    unplaced: unplaced.map(item),
  };
  const unplacedLines = unplaced.length > 0 ? [unplacedLine(unplaced)] : [];
  if (matched.length === 0) {
    return {
      data,
      text: [
        range === null
          ? "review: no closed item reachable from HEAD is without a verdict"
          : `review: no closed item in ${range}`,
        ...unplacedLines,
      ].join("\n"),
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
      ? [`graded by a check: ${byCheck.length}${named(byCheck, (ids) => ` (${ids})`)}`]
      : []),
    ...(atBase.length > 0
      ? [`closed at the base commit, before the range's first commit: ${atBase.length}${named(atBase, (ids) => ` (${ids})`)}; give one a verdict only if this range holds its change`]
      : []),
    ...(reviewed.length > 0
      ? [`already reviewed: ${reviewed.length} (${reviewed.map((work) => `${work.id} ${work.verdict?.toUpperCase()}`).join(", ")})`]
      : []),
    ...unplacedLines,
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
