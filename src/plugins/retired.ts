import { CliError } from "../kernel/cli.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";

const lessonReply =
  "a correction to maestro is a finding in the session report; the owner decides whether it becomes work in the maestro repository";
const termReply = "the glossary is retired; define a word where it is used";
const legacyReply = "imported legacy records stay in the older store file .maestro/maestro.db";
export const blockerReply = "blockers are retired; order work with --parent or with the next line of a checkpoint";

const retiredVerbs: ReadonlyArray<{ command: string; reply: string }> = [
  { command: "lesson", reply: lessonReply },
  { command: "lesson file", reply: lessonReply },
  { command: "lesson list", reply: lessonReply },
  { command: "lesson process", reply: lessonReply },
  { command: "lesson show", reply: lessonReply },
  { command: "term list", reply: termReply },
  { command: "term show", reply: termReply },
  { command: "legacy show", reply: legacyReply },
  {
    command: "attention",
    reply: "attention signals are printed where they apply: the session brief and maestro work done",
  },
  { command: "work block", reply: blockerReply },
  { command: "work unblock", reply: blockerReply },
];

export function retired(command: string, reply: string): CliError {
  return new CliError("RETIRED", `${command} is retired: ${reply}`);
}

export const retiredPlugin: BuiltInPlugin = {
  name: "retired",
  apply(context) {
    const replies = new Map(retiredVerbs.map(({ command, reply }) => [command, reply]));
    // A guard runs before flag parsing, so a retired verb answers whatever arguments its old callers pass.
    context.effect(() =>
      context.cli.guard({
        beforeInvoke(command) {
          const reply = replies.get(command);
          if (reply !== undefined) throw retired(command, reply);
        },
      })
    );
    for (const { command, reply } of retiredVerbs) {
      context.effect(() =>
        context.cli.register(command, () => {
          throw retired(command, reply);
        }, { hidden: true, mutates: false })
      );
    }
  },
};
