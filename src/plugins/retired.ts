import { CliError } from "../kernel/cli.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";

const lessonReply =
  "a correction to maestro is a finding in the session report; the owner decides whether it becomes work in the maestro repository";
const termReply = "the glossary is retired; define a word where it is used";
const legacyReply = "imported legacy records stay in the older store file .maestro/maestro.db";
export const blockerReply = "blockers are retired; order work with --parent or with the next line of a checkpoint";
export const startReply = "an open item is worked on directly; read it with maestro work show <id>";
export const kindReply = "work has no kind; drop --kind";
export const closeFormsReply = 'close with --check "<command>" or --proof "<text>"';
export const candidateReply = "name the commit in the --proof text";
const hubForgetReply = "use maestro hub forget <path>";
const handoffReply =
  'the resume source is the checkpoint on work: maestro work note <id> --state "<text>" --next "<text>"; NOTES.md in a topic folder is a free file';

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
  { command: "work start", reply: startReply },
  { command: "bundle", reply: "use maestro topic <open|close|show|check|list> <slug>" },
  { command: "bundle open", reply: "use maestro topic open <slug>" },
  { command: "bundle close", reply: "use maestro topic close <slug>" },
  { command: "bundle show", reply: "use maestro topic show <slug>" },
  { command: "bundle check", reply: "use maestro topic check <slug>" },
  { command: "bundle list", reply: "use maestro topic list" },
  { command: "handoff", reply: handoffReply },
  { command: "room", reply: hubForgetReply },
  { command: "room forget", reply: hubForgetReply },
  { command: "room mark", reply: "reserved for the Hub scaffolding code path; nothing to run" },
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
