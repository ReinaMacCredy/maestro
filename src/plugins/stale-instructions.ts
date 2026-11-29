import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { hubRenderedFiles } from "./hub-files.ts";
import { encode } from "./memory/project.ts";
import { retiredForms } from "./retired.ts";

export interface StaleInstruction {
  file: string;
  form: string;
  line: number;
  reply: string;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const patterns = retiredForms.map(({ form, reply }) => {
  const [command = "", flag] = form.split(" --");
  const named = `\\bmaestro ${escape(command)}`;
  const source = flag === undefined ? `${named}(?![\\w-])` : `${named}\\b.*?(?<![\\w-])--${escape(flag)}(?![\\w-])`;
  return { form, pattern: new RegExp(source), reply };
});

function markdownFiles(directory: string, skip: readonly string[] = []): string[] {
  try {
    return readdirSync(directory)
      .filter((name) => name.endsWith(".md") && !skip.includes(name))
      .sort()
      .map((name) => join(directory, name));
  } catch {
    return [];
  }
}

function lineFindings(text: string): Array<{ form: string; reply: string }> {
  const found = patterns.flatMap((entry) => {
    const match = entry.pattern.exec(text);
    return match ? [{ ...entry, at: match.index, end: match.index + match[0].length }] : [];
  });
  return found
    .filter((entry) => !found.some((other) => other.at === entry.at && other.form.startsWith(`${entry.form} `)))
    .sort((left, right) => left.end - right.end)
    .map(({ form, reply }) => ({ form, reply }));
}

export function staleInstructions(home: string, repo: string): StaleInstruction[] {
  const files = [
    join(repo, "AGENTS.md"),
    join(repo, "CLAUDE.md"),
    join(home, ".claude", "CLAUDE.md"),
    join(home, ".codex", "AGENTS.md"),
    ...markdownFiles(join(home, ".agents")),
    ...markdownFiles(join(home, "maestro"), hubRenderedFiles),
    ...markdownFiles(join(home, ".claude", "projects", encode(repo), "memory")),
  ];
  const seen = new Set<string>();
  const findings: StaleInstruction[] = [];
  for (const file of files) {
    let text: string;
    try {
      const real = realpathSync(file);
      if (seen.has(real) || !statSync(real).isFile()) continue;
      seen.add(real);
      text = readFileSync(real, "utf8");
    } catch {
      continue;
    }
    for (const [index, line] of text.split("\n").entries()) {
      for (const { form, reply } of lineFindings(line)) findings.push({ file, form, line: index + 1, reply });
    }
  }
  return findings;
}

export function formatStaleInstructions(findings: readonly StaleInstruction[], shown = 20): string[] {
  if (findings.length === 0) return [];
  return [
    `stale instructions (${findings.length}):`,
    ...findings.slice(0, shown).map(({ file, form, line, reply }) => `${file}:${line} names maestro ${form}; ${reply}`),
    ...(findings.length > shown ? [`+${findings.length - shown} more`] : []),
  ];
}
