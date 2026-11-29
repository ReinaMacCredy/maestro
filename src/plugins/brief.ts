import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CliResult } from "../kernel/cli.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { BriefService } from "./coordination.ts";

interface RepoBrief {
  missing: boolean;
  repo: string;
}

async function registeredRepos(home: string): Promise<string[]> {
  const registry = join(home, "maestro", "registry");
  if (!existsSync(registry)) return [];
  return (await readFile(registry, "utf8")).split(/\r?\n/).filter(Boolean);
}

function scanRepo(repo: string): RepoBrief {
  return { missing: !existsSync(repo) || !existsSync(join(repo, ".maestro")), repo };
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
          const results = repos.map(scanRepo);
          const skipped = results.flatMap((result) => result.missing ? [`skipped: ${result.repo} (missing)`] : []);
          const text = skipped.length > 0
            ? ["Needs attention:", ...skipped].join("\n")
            : "All registered projects are running normally.";
          return { data: { results }, text };
        },
        {
          description: "Summarize registered repository work without changing project stores.",
          flags: {
            "--session": { description: "Print this session's SessionStart brief instead (the hook and MCP text)." },
          },
          mutates: false,
        },
      ),
    );
  },
};
