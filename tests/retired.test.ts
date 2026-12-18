import { expect, test } from "bun:test";
import { runCli, withFixture } from "./helpers.ts";

const lesson = "a correction to maestro is a finding in the session report; the owner decides whether it becomes work in the maestro repository";
const term = "the glossary is retired; define a word where it is used";
const legacy = "imported legacy records stay in the older store file .maestro/maestro.db";
const attention = "attention signals are printed where they apply: the session brief and maestro work done";
const blockers = "blockers are retired; order work with --parent or with the next line of a checkpoint";
const start = "an open item is worked on directly; read it with maestro work show <id>";
const kind = "work has no kind; drop --kind";
const closeForms = 'close with --check "<command>" or --proof "<text>"';
const candidate = "name the commit in the --proof text";
const needsOwner = "a drafted decision always waits on the owner; drop --needs-owner";
const hubForget = "use maestro hub forget <path>";
const hubMark = "reserved for the Hub scaffolding code path; nothing to run";
const verdicts = "verdicts are retired; a verdict already recorded stays visible in maestro work show <id>";
const handoff = 'the resume source is the checkpoint on work: maestro work note <id> --state "<text>" --next "<text>"; NOTES.md in a topic folder is a free file';

const cases: Array<[string, string[], string]> = [
  ["lesson", ["lesson"], lesson],
  ["lesson", ["lesson", "render"], lesson],
  ["lesson file", ["lesson", "file", "skipped the red test", "--target", "maestro-work", "--expected", "a red test", "--why", "proof", "--evidence", "w1"], lesson],
  ["lesson list", ["lesson", "list", "--all"], lesson],
  ["lesson show", ["lesson", "show", "l1"], lesson],
  ["lesson process", ["lesson", "process", "l1", "--answer", "not a gap"], lesson],
  ["term list", ["term", "list"], term],
  ["term show", ["term", "show", "lease"], term],
  ["legacy show", ["legacy", "show", "c1", "--file", "record.yml"], legacy],
  ["attention", ["attention", "--json"], attention],
  ["work block", ["work", "block", "w1", "--by", "w2"], blockers],
  ["work unblock", ["work", "unblock", "w1", "--by", "w2"], blockers],
  ["work add --blocked-by", ["work", "add", "waits", "--blocked-by", "w1"], blockers],
  ["work start", ["work", "start", "w1"], start],
  ["work verdict", ["work", "verdict", "w1", "pass", "README.md:5 says []"], verdicts],
  ["work verdict", ["work", "verdict", "w1", "--json"], verdicts],
  ["work review", ["work", "review"], verdicts],
  ["work review", ["work", "review", "main..HEAD", "--json"], verdicts],
  ["work add --start", ["work", "add", "started", "--start"], start],
  ["work add --kind", ["work", "add", "kinded", "--kind", "feature"], kind],
  ["work done --evidence", ["work", "done", "w1", "--evidence", "bun test: 3 pass"], closeForms],
  ["work done --claim", ["work", "done", "w1", "--claim", "split", "--proof", "bun test: 3 pass"], closeForms],
  ["work done --candidate", ["work", "done", "w1", "--proof", "bun test", "--candidate", "abc1234"], candidate],
  ["decision draft --needs-owner", ["decision", "draft", "ask the owner", "--needs-owner"], needsOwner],
  ["decision add --needs-owner", ["decision", "add", "ask the owner", "--needs-owner"], needsOwner],
  ["bundle", ["bundle"], "use maestro topic <open|close|show|check|list> <slug>"],
  ["bundle open", ["bundle", "open", "plan", "--work", "w1"], "use maestro topic open <slug>"],
  ["bundle close", ["bundle", "close", "plan"], "use maestro topic close <slug>"],
  ["bundle show", ["bundle", "show", "plan", "--json"], "use maestro topic show <slug>"],
  ["bundle check", ["bundle", "check", "plan", "--final"], "use maestro topic check <slug>"],
  ["bundle list", ["bundle", "list", "--all"], "use maestro topic list"],
  ["handoff", ["handoff", "plan"], handoff],
  ["room", ["room"], hubForget],
  ["room forget", ["room", "forget", "/tmp/elsewhere"], hubForget],
  ["room mark", ["room", "mark"], hubMark],
];

const writes = new Set([
  "work add --blocked-by", "work add --start", "work add --kind", "work done --evidence", "work done --claim", "work done --candidate",
  "decision draft --needs-owner", "decision add --needs-owner",
]);

test("d925 every retired verb and flag answers RETIRED with the rule that replaced it", async () => {
  await withFixture(async (fixture) => {
    for (const [command, argv, reply] of cases) {
      for (const env of writes.has(command) ? [{}] : [{}, { MAESTRO_READ_ONLY: "1" }]) {
        const result = await runCli(fixture, argv, env);
        expect({ argv, exitCode: result.exitCode, stdout: result.stdout }).toEqual({ argv, exitCode: 1, stdout: "" });
        expect(JSON.parse(result.stderr).error).toEqual({ code: "RETIRED", message: `${command} is retired: ${reply}` });
      }
    }
    const listed = await runCli(fixture, ["work", "list", "--all", "--json"]);
    expect(JSON.parse(listed.stdout).data.works).toEqual([]);
    const decisions = await runCli(fixture, ["decision", "list", "--json"]);
    expect(JSON.parse(decisions.stdout).data.decisions).toEqual([]);
  });
});

test("d925 retired verbs and the retired flag are absent from help", async () => {
  await withFixture(async (fixture) => {
    const top = (await runCli(fixture, ["help"])).stdout;
    for (const verb of ["lesson", "term", "legacy", "attention", "bundle", "handoff", "room"]) {
      expect(top).not.toMatch(new RegExp(`^  ${verb} `, "m"));
    }
    for (const verb of ["term", "legacy"]) {
      const help = await runCli(fixture, [verb, "--help"]);
      expect(help.exitCode).toBe(2);
      expect(JSON.parse(help.stderr).error.code).toBe("UNKNOWN_VERB");
    }
    for (const argv of [["lesson"], ["attention"], ["bundle"], ["handoff"], ["room"], ["room", "forget"], ["term", "list"], ["work", "start"], ["work", "start", "w1"], ["work", "verdict"], ["work", "review"]]) {
      const help = await runCli(fixture, [...argv, "--help"]);
      expect(help.exitCode).toBe(1);
      expect(JSON.parse(help.stderr).error.code).toBe("RETIRED");
    }
    const work = (await runCli(fixture, ["work", "--help"])).stdout;
    expect(work).not.toMatch(/^  (block|unblock|start|verdict|review) /m);
    expect(work).not.toContain("--blocked-by");
    const add = (await runCli(fixture, ["work", "add", "--help"])).stdout;
    for (const flag of ["--blocked-by", "--start", "--kind", "--mode"]) expect(add).not.toContain(flag);
    const done = (await runCli(fixture, ["work", "done", "--help"])).stdout;
    for (const flag of ["--evidence", "--claim", "--candidate"]) expect(done).not.toContain(flag);
    for (const verb of ["draft", "add"]) expect((await runCli(fixture, ["decision", verb, "--help"])).stdout).not.toContain("--needs-owner");
  });
});
