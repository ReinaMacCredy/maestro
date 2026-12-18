import { CliError } from "../kernel/cli.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";

const lessonReply =
  "a correction to maestro is a finding in the session report; the owner decides whether it becomes work in the maestro repository";
const termReply = "the glossary is retired; define a word where it is used";
const legacyReply = "imported legacy records stay in the older store file .maestro/maestro.db";
const blockerReply = "blockers are retired; order work with --parent or with the next line of a checkpoint";
const startReply = "an open item is worked on directly; read it with maestro work show <id>";
const closeFormsReply = 'close with --check "<command>" or --proof "<text>"';
const needsOwnerReply = "a drafted decision always waits on the owner; drop --needs-owner";
const hubForgetReply = "use maestro hub forget <path>";
const verdictReply = "verdicts are retired; a verdict already recorded stays visible in maestro work show <id>";
const handoffReply =
  'the resume source is the checkpoint on work: maestro work note <id> --state "<text>" --next "<text>"; NOTES.md in a topic folder is a free file';

export const retiredForms: ReadonlyArray<{ form: string; reply: string }> = [
  { form: "lesson", reply: lessonReply },
  { form: "lesson file", reply: lessonReply },
  { form: "lesson list", reply: lessonReply },
  { form: "lesson process", reply: lessonReply },
  { form: "lesson show", reply: lessonReply },
  { form: "term list", reply: termReply },
  { form: "term show", reply: termReply },
  { form: "legacy show", reply: legacyReply },
  {
    form: "attention",
    reply: "attention signals are printed where they apply: the session brief and maestro work done",
  },
  { form: "work block", reply: blockerReply },
  { form: "work unblock", reply: blockerReply },
  { form: "work start", reply: startReply },
  { form: "work verdict", reply: verdictReply },
  { form: "work review", reply: verdictReply },
  { form: "bundle", reply: "use maestro topic <open|close|show|check|list> <slug>" },
  { form: "bundle open", reply: "use maestro topic open <slug>" },
  { form: "bundle close", reply: "use maestro topic close <slug>" },
  { form: "bundle show", reply: "use maestro topic show <slug>" },
  { form: "bundle check", reply: "use maestro topic check <slug>" },
  { form: "bundle list", reply: "use maestro topic list" },
  { form: "handoff", reply: handoffReply },
  { form: "room", reply: hubForgetReply },
  { form: "room forget", reply: hubForgetReply },
  { form: "room mark", reply: "reserved for the Hub scaffolding code path; nothing to run" },
  { form: "work add --blocked-by", reply: blockerReply },
  { form: "work add --start", reply: startReply },
  { form: "work add --kind", reply: "work has no kind; drop --kind" },
  { form: "work done --evidence", reply: closeFormsReply },
  { form: "work done --claim", reply: closeFormsReply },
  { form: "work done --candidate", reply: "name the commit in the --proof text" },
  { form: "decision add --needs-owner", reply: needsOwnerReply },
  { form: "decision draft --needs-owner", reply: needsOwnerReply },
];

const retiredVerbs = retiredForms.filter(({ form }) => !form.includes(" --"));

export function retired(command: string, reply: string): CliError {
  return new CliError("RETIRED", `${command} is retired: ${reply}`);
}

export function refuseRetiredFlags(command: string, options: Record<string, unknown>): void {
  for (const { form, reply } of retiredForms) {
    if (form.startsWith(`${command} --`) && options[form.slice(command.length + 3)] !== undefined) throw retired(form, reply);
  }
}

export const retiredPlugin: BuiltInPlugin = {
  name: "retired",
  apply(context) {
    const replies = new Map(retiredVerbs.map(({ form, reply }) => [form, reply]));
    // A guard runs before flag parsing, so a retired verb answers whatever arguments its old callers pass.
    context.effect(() =>
      context.cli.guard({
        beforeInvoke(command) {
          const reply = replies.get(command);
          if (reply !== undefined) throw retired(command, reply);
        },
      })
    );
    for (const { form, reply } of retiredVerbs) {
      context.effect(() =>
        context.cli.register(form, () => {
          throw retired(form, reply);
        }, { hidden: true, mutates: false })
      );
    }
  },
};
