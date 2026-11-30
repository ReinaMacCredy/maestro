import { CliError, requiredPosition, type CliResult } from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { requireWork, type WorkRecord, type WorkService } from "./records.ts";

const verdicts = ["pass", "fail", "partial"] as const;
type Verdict = (typeof verdicts)[number];

function isVerdict(word: string): word is Verdict {
  return verdicts.some((verdict) => verdict === word);
}

export function registerWorkVerdict(context: PluginContext, service: WorkService): void {
  context.effect(() =>
    context.cli.register("work verdict", (invocation): CliResult => {
      const id = requiredPosition(invocation, 0, "work id");
      const word = requiredPosition(invocation, 1, "verdict");
      const evidence = invocation.positionals[2] ?? "";
      const usage = `maestro work verdict ${id} pass|fail|partial "<file:line evidence>"`;
      if (!isVerdict(word)) {
        throw new CliError("INVALID_VALUE", `a verdict is pass, fail or partial, not "${word}": ${usage}`);
      }
      if (evidence.trim() === "") throw new CliError("INVALID_VALUE", `a verdict needs its evidence: ${usage}`);
      const work = context.store.database.transaction((): WorkRecord | null => {
        const current = requireWork(context, id);
        if (current.state !== "done") {
          throw new CliError("INVALID_STATE", `${id} is ${current.state}; a verdict is recorded on closed work`);
        }
        const now = new Date().toISOString();
        context.store.database
          .query("UPDATE work SET verdict = ?, verdict_text = ?, verdict_at = ?, updated_at = ? WHERE id = ?")
          .run(word, evidence, now, now, id);
        context.log.append({ type: "work.verdict", entityType: "work", entityId: id, payload: { verdict: word, text: evidence } });
        return service.get(id);
      }).immediate();
      return { data: { work }, text: `${id} reviewed ${word.toUpperCase()}` };
    }, {
      description: "Record a reviewer's verdict on closed work: pass, fail or partial, with its evidence; a closed child that carries FAIL holds its parent open.",
      positionals: [
        { name: "id", required: true },
        { name: "verdict", required: true },
        { name: "evidence", required: true },
      ],
    }),
  );
}
