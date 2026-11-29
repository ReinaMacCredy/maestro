import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CliResult } from "../kernel/cli.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { BriefService } from "./coordination.ts";
import type { DecisionRecord } from "./decision.ts";
import { runMaestroIn } from "./hub.ts";
import { oneLine } from "./observability.ts";

interface RepoBrief {
  repo: string;
  status: "missing" | "not-rebuilt" | "ok" | "unreadable";
  waiting: Array<{ id: string; text: string }>;
}

async function registeredRepos(home: string): Promise<string[]> {
  const registry = join(home, "maestro", "registry");
  if (!existsSync(registry)) return [];
  return (await readFile(registry, "utf8")).split(/\r?\n/).filter(Boolean);
}

async function scanRepo(repo: string): Promise<RepoBrief> {
  if (!existsSync(repo) || !existsSync(join(repo, ".maestro"))) return { repo, status: "missing", waiting: [] };
  try {
    const run = await runMaestroIn<{ decisions: DecisionRecord[] }>(
      repo,
      ["decision", "list", "--state", "waiting"],
      { MAESTRO_READ_ONLY: "1" },
    );
    if (!run.ok) {
      return { repo, status: run.failure.code === "STORE_NEEDS_UPDATE" ? "not-rebuilt" : "unreadable", waiting: [] };
    }
    return { repo, status: "ok", waiting: run.data.decisions.map(({ id, text }) => ({ id, text })) };
  } catch {
    return { repo, status: "unreadable", waiting: [] };
  }
}

export const briefPlugin: BuiltInPlugin = {
  name: "brief",
  inject: ["brief"],
  apply(context) {
    context.effect(() =>
      context.cli.register(
        "brief",
        async (invocation): Promise<CliResult> => {
          if (invocation.options.session === true) {
            // The SessionStart text otherwise reaches an agent only through a
            // hook or MCP instructions; this prints it so a shell can check it.
            const text = await (context.brief as BriefService).render();
            return { data: { brief: text }, text };
          }
          const repos = await registeredRepos(process.env.HOME ?? process.cwd());
          const results = await Promise.all(repos.map(scanRepo));
          const lines = [
            ...results.flatMap((result) =>
              result.status === "not-rebuilt"
                ? [`${result.repo}: store not rebuilt; run maestro update there`]
                : result.waiting.map((decision) => `${result.repo}: ${decision.id} waits on the owner: ${oneLine(decision.text, 120)}`)
            ),
            ...results.flatMap((result) =>
              result.status === "missing"
                ? [`skipped: ${result.repo} (missing)`]
                : result.status === "unreadable"
                  ? [`Unreadable repository: ${result.repo}`]
                  : []
            ),
          ];
          const text = lines.length > 0
            ? ["Needs attention:", ...lines].join("\n")
            : "No decision waits on the owner in a registered repository.";
          return { data: { results }, text };
        },
        {
          description: "List the decisions that wait on the owner in every registered repository, read-only.",
          flags: {
            "--session": { description: "Print this session's SessionStart brief instead (the hook and MCP text)." },
          },
          mutates: false,
        },
      ),
    );
  },
};
