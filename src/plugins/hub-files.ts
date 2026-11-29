import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openReadOnly, resolveStoreLocation } from "../kernel/store.ts";
import type { RecordRule } from "./migrate.ts";

export const installInHubMessage =
  "~/maestro is the Hub, not a repository; run maestro install from a repository checkout, which maintains the Hub";

export function isHub(database: Database): boolean {
  const table = database
    .query<{ present: number }, []>(
      "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'meta'",
    )
    .get();
  if (!table) return false;
  return database
    .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
    .get("kind")?.value === "hub";
}

export function cwdIsHub(cwd: string): boolean {
  let database: Database | null = null;
  try {
    const store = resolveStoreLocation(cwd);
    if (!existsSync(store.path)) return false;
    database = openReadOnly(store.path);
    return isHub(database);
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

export const hubKindCarry: RecordRule = {
  name: "hub-kind",
  tables: [],
  carries: [{
    from: "meta",
    into: "meta",
    rows: (database) =>
      database.query<{ count: number }, []>("SELECT count(*) AS count FROM older.meta WHERE key = 'kind' AND value = 'room'").get()?.count ?? 0,
  }],
  fill(database) {
    const older = database.query<{ value: string }, []>("SELECT value FROM older.meta WHERE key = 'kind'").get()?.value;
    database.run("DELETE FROM main.meta WHERE key = 'kind'");
    if (older !== "room") return { meta: 0 };
    database.run("INSERT INTO main.meta (key, value) VALUES ('kind', 'hub')");
    return { meta: 1 };
  },
};

const agents = `# Maestro Hub

Read \`OWNER.md\`. This workspace is the Hub: the machine's registry and
global memory store. The method every repository follows is \`WORKFLOW.md\`
here; the procedures are the skills under \`skills/\`.
`;

const identity = `# IDENTITY — Hub

Owner approval remains required for external effects unless \`OWNER.md\`
explicitly delegates that authority.

## Evidence

A tool verdict is an observation, and a document is weaker still: a comment, a
constant's name or a README describes the machine as it was when written,
never the machine in front of you. Read a constant through the function that
consumes it, and measure an environment precondition in the environment. The
link to verify is the one the remedy hangs on, not the ones that were
interesting to verify (l21, l22).

Measure the instrument too. Before an instrument asserts a negative it must
first show a positive on this machine; its label names only what the
measurement separates, so a symptom with more than one cause is written
\`<symptom> observed, cause not measured\`; and where an error path supplies a
value (\`|| echo\`, a default, a bare \`except\`) it must read differently from a
true zero. State the question the instrument answers before quoting its
answer (l23, l25).

A tool's refusal is evidence about the tool. Where it implies that the owner
is present, watching or reachable, measure that claim yourself before
recording anything that rests on it, and treat a message with a deadline as
undelivered until a channel independent of that screen has carried it (l16).

A gate result names the machine's concurrent load beside the variables the
runner saw: what else was running - lanes, installs, other suites. A red that
is only a timeout on a loaded machine is re-run on a quiet one before it is
called a red or used to hold an external effect, because a green on a quiet
machine and a red on a loaded one for the same tree is one fact about the box,
not two facts about the tree (l12).

## Monitors

A monitor you will cite as cover emits a liveness line every cycle, separate
from its event lines, so its silence reads as failure rather than as quiet;
and its input set never empties when the work goes right, or the empty set is
an explicit state that reports itself. Re-measure the monitor before citing
it, never the things it is supposed to be holding: a watcher that fails only
on new arrivals passes every spot-check, because it looks perfect exactly
where anyone would look (l17, l18).
`;

const owner = `# OWNER — stable model

This file belongs to the owner and is created only when absent. Record stable
machine constraints, communication preferences, delegated decisions, and
actions that always require confirmation.
`;

const retiredHubFiles = [
  "lane.md",
  "lead.md",
  "observer.md",
  "supervisor.md",
  "observer-watch.sh",
] as const;

const resource = (name: string) => readFile(join(import.meta.dir, "resources", name), "utf8");

const hubRenders: ReadonlyArray<readonly [string, () => string | Promise<string>]> = [
  ["IDENTITY.md", () => identity],
  ["AGENTS.md", () => agents],
  ["CLAUDE.md", () => agents],
  ["WORKFLOW.md", () => resource("WORKFLOW.md")],
  // hub:d138: the anti-pattern vocabulary is a shipped contract resource,
  // so the Hub's copy is this render and a reinstall refreshes it.
  ["ANTI_PATTERN.md", () => resource("ANTI_PATTERN.md")],
  ["PRINCIPLES.md", () => resource("PRINCIPLES.md")],
];

export const hubRenderedFiles: readonly string[] = hubRenders.map(([name]) => name);

export async function scaffoldHub(home: string): Promise<string> {
  const directory = join(home, "maestro");
  await mkdir(directory, { recursive: true });
  await chmod(directory, 0o700);
  for (const [name, render] of hubRenders) {
    await writeFile(join(directory, name), await render());
  }
  for (const retired of retiredHubFiles) {
    await rm(join(directory, retired), { force: true });
  }
  try {
    await writeFile(join(directory, "OWNER.md"), owner, { flag: "wx" });
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
  }
  await chmod(join(directory, "OWNER.md"), 0o600);
  return directory;
}
