export const namedFiles = ["SPEC.md", "VERIFY.md", "DECISIONS.md"] as const;

export function specTemplate(slug: string): string {
  return `# SPEC — ${slug}

## Problem

## Solution

## Scope

## Anti-goals

Each anti-goal gets a matching VERIFY.md check.

## Decisions

The owner's picks inside this one feature go in DECISIONS.md in this folder; a decision that binds beyond the topic or supersedes an earlier ruling is a store decision listed here by id. Ids only: record via \`maestro decision add "<text>" --rationale "<why>"\` and list the ids here; a decision taken in the Hub store is listed as \`hub:<id>\`. \`maestro topic show ${slug}\` renders each with its ruling and rejected alternative.

## Units

One unit is one commit, or one PR under a grant, with its own evidence. Write one \`### U<n>: <title>\` block per unit in build order. \`Depends on\` names the units it waits for, or none. \`Files\` lists each path as edit, create or delete. \`Build\` is the one change, naming the symbol and the file. \`You will see\` is the observable result once it lands, the exact output line or screen state. Each unit gets a VERIFY.md row whose Scenario names its id. Delete this section when the change is one or two files with an obvious approach. \`maestro topic check ${slug}\` checks that every unit has a VERIFY.md row.

### U1: <title>

Depends on:
Files:
Build:
You will see:

## Derived artifacts

A table, map, graph or measurement any decision above rests on ships in this topic beside SPEC.md, named here with the command or script that produced it and what that method over- or under-approximates. The conclusion is not the evidence. Leave empty when no decision here rests on a derivation.

## Red tests

Apply Testing discipline in \`~/maestro/WORKFLOW.md#testing-discipline\`. List necessary new tests and the gaps they cover; reference existing checks in VERIFY.md. Leave empty when existing evidence suffices. This is not a quota or an exhaustive whitelist.
`;
}

export function verifyTemplate(slug: string): string {
  return `# VERIFY — ${slug}

One row per SPEC unit, its Scenario naming the unit id, and one row per anti-goal. The unit, live and perf cells hold the row's evidence, and the Commit cell stamps the row. \`maestro topic check ${slug} --final\` requires every row's last cell, its result, to be filled.

| # | Scenario | unit | live | perf | Commit |
|---|----------|------|------|------|--------|
| 1 | U1: <scenario> | | | | |
`;
}

interface PlanLine {
  n: number;
  text: string;
}

function proseLines(text: string): PlanLine[] {
  let fenced = false;
  return text.split("\n").flatMap((line, index) => {
    if (/^ {0,3}(```|~~~)/.test(line)) {
      fenced = !fenced;
      return [];
    }
    return fenced ? [] : [{ n: index + 1, text: line }];
  });
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

function verifyRows(verify: string): PlanLine[] {
  const lines = proseLines(verify);
  const headerAt = lines.findIndex((line) => line.text.trim().startsWith("|"));
  if (headerAt === -1) return [];
  const end = lines.findIndex((line, index) => index > headerAt && !line.text.trim().startsWith("|"));
  return lines
    .slice(headerAt + 1, end === -1 ? lines.length : end)
    .filter((line) => !/^[\s|:-]*-[\s|:-]*$/.test(line.text));
}

const hasResult = (row: PlanLine): boolean => tableCells(row.text).at(-1) !== "";

export function verifyCount(verify: string): { filled: number; rows: number } {
  const rows = verifyRows(verify);
  return { filled: rows.filter(hasResult).length, rows: rows.length };
}

export function checkPlan(
  spec: string,
  verify: string,
  verifyPath: string,
  final: boolean,
): { problems: string[]; rows: number; units: number } {
  const units = proseLines(spec).flatMap((line) => line.text.match(/^### (U\d+)\b/)?.[1] ?? []);
  const rows = verifyRows(verify);
  const problems = [
    ...units
      .filter((id) => !rows.some((row) => new RegExp(`\\b${id}\\b`).test(row.text)))
      .map((id) => `${verifyPath} ${id} is missing a row`),
    ...(final ? rows.filter((row) => !hasResult(row)).map((row) => `${verifyPath}:${row.n} row has no result`) : []),
  ];
  return { problems, rows: rows.length, units: units.length };
}
