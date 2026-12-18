import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  closeFactsBaseTree,
  initializeGitRepository,
  runCli,
  runTool,
  runTreeCliAt,
  withFixture,
  type CliResult,
  type Fixture,
} from "./helpers.ts";

const close = (id: string) => [
  "close:",
  `  maestro work done ${id} --check "<command>"   runs the command and records it; a check that fails leaves the work open`,
  `  maestro work done ${id} --proof "<text>"   records text when no command can show it`,
];

async function ok(fixture: Fixture, args: string[]): Promise<CliResult> {
  const result = await runCli(fixture, args);
  expect({ args, code: result.exitCode, stderr: result.stderr }).toEqual({ args, code: 0, stderr: "" });
  return result;
}

function failure(result: CliResult): { code: string; message: string } {
  return JSON.parse(result.stderr.trim().split("\n").at(-1) ?? "").error as { code: string; message: string };
}

function rows<T>(fixture: Fixture, sql: string): T[] {
  const database = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
  try {
    return database.query<T, []>(sql).all();
  } finally {
    database.close();
  }
}

test("d926 work show is the one view a session resumes from", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "Add CSV export for invoices", "--acceptance", "a CSV downloads", "--authority", "edit src/export only"]);
    await ok(fixture, ["work", "note", "w1", "--state", "encoder written", "--next", "wire the route"]);
    await ok(fixture, ["work", "note", "w1", "the encoder lives in src/export"]);
    expect((await ok(fixture, ["work", "show", "w1"])).stdout).toBe([
      "w1 [open] Add CSV export for invoices",
      "acceptance: a CSV downloads",
      "authority: edit src/export only",
      "checkpoint:",
      "  state: encoder written",
      "  next: wire the route",
      "  avoid: none recorded",
      "note: the encoder lives in src/export",
      ...close("w1"),
    ].join("\n") + "\n");

    await ok(fixture, ["work", "add", "Currency support"]);
    await ok(fixture, ["work", "add", "Store a currency code per invoice", "--parent", "w2"]);
    await ok(fixture, ["work", "add", "Currency formatting in the PDF", "--parent", "w2"]);
    await ok(fixture, ["work", "done", "w4", "--proof", "bun test pdf: 4 pass"]);
    expect((await ok(fixture, ["work", "show", "w2"])).stdout).toBe([
      "w2 [open] Currency support",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "checkpoint: none recorded",
      "children:",
      "  w3 [open] Store a currency code per invoice",
      "  w4 [done, text] Currency formatting in the PDF",
      "closes when every child is done or cancelled and no closed child carries FAIL",
      ...close("w2"),
    ].join("\n") + "\n");
    expect((await ok(fixture, ["work", "show", "w4"])).stdout).toBe([
      "w4 [done, text] Currency formatting in the PDF",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "proof: bun test pdf: 4 pass",
      "checkpoint: none recorded",
      "parent: w2",
    ].join("\n") + "\n");

    await ok(fixture, ["work", "add", "Speed up the export"]);
    await ok(fixture, ["work", "note", "w5", "--failed", "streaming rows: the PDF writer needs the whole table"]);
    expect((await runCli(fixture, ["work", "done", "w5", "--check", "exit 3"])).exitCode).toBe(1);
    expect((await ok(fixture, ["work", "show", "w5"])).stdout).toBe([
      "w5 [open] Speed up the export",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "checkpoint: none recorded",
      "failed checks: 2",
      "  1. streaming rows: the PDF writer needs the whole table",
      "  2. check: exit 3 exited 3",
      ...close("w5"),
    ].join("\n") + "\n");

    expect((await ok(fixture, ["work", "done", "w5", "--proof", "timed by hand: 2 s"])).stdout).toBe("w5 done (text after a failed check)\n");
    expect((await ok(fixture, ["work", "show", "w5"])).stdout).toBe([
      "w5 [done, text after a failed check] Speed up the export",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "proof (text after a failed check): timed by hand: 2 s",
      "checkpoint: none recorded",
      "failed checks: 2",
      "  1. streaming rows: the PDF writer needs the whole table",
      "  2. check: exit 3 exited 3",
    ].join("\n") + "\n");

    await ok(fixture, ["work", "cancel", "w3", "--reason", "the owner dropped currencies"]);
    expect((await ok(fixture, ["work", "show", "w3"])).stdout).toBe([
      "w3 [cancelled] Store a currency code per invoice",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "cancel reason: the owner dropped currencies",
      "checkpoint: none recorded",
      "parent: w2",
    ].join("\n") + "\n");

    const json = JSON.parse((await ok(fixture, ["work", "show", "w1", "--json"])).stdout).data;
    expect(json.work).toMatchObject({
      id: "w1",
      state: "open",
      authority: "edit src/export only",
      proof: null,
      proofKind: null,
      checkpoint: { state: "encoder written", next: "wire the route", avoid: null },
    });
    expect(typeof json.work.checkpoint.at).toBe("string");
    expect(json).toMatchObject({ parent: null, children: [], failed: [], noteCount: 1, decisions: [] });
    expect(json.notes.map((note: { text: string }) => note.text)).toEqual(["the encoder lives in src/export"]);
    for (const key of ["kind", "evidence", "candidate", "atomicReason", "gates"]) {
      expect(Object.keys(json.work)).not.toContain(key);
      expect(Object.keys(json)).not.toContain(key);
    }
  });
}, 60_000);

test("d926 R17 work note takes a plain note, a checkpoint, a failed attempt or an authority, one per call", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "Typed notes"]);
    await ok(fixture, ["work", "note", "w1", "a plain note"]);
    await ok(fixture, ["work", "note", "w1", "--state", "half done", "--next", "the other half", "--avoid", "the old parser"]);
    await ok(fixture, ["work", "note", "w1", "--failed", "a regex: too slow"]);
    await ok(fixture, ["work", "note", "w1", "--authority", "the owner allows edits under src/"]);
    expect(rows<{ type: string; text: string }>(fixture, "SELECT type, text FROM work_notes ORDER BY id")).toEqual([
      { type: "plain", text: "a plain note" },
      { type: "checkpoint", text: "state: half done\nnext: the other half\navoid: the old parser" },
      { type: "failed", text: "a regex: too slow" },
      { type: "authority", text: "the owner allows edits under src/" },
    ]);
    const [row] = rows<Record<string, string | null>>(
      fixture,
      "SELECT authority, checkpoint_state, checkpoint_next, checkpoint_avoid, checkpoint_at FROM work WHERE id = 'w1'",
    );
    expect(row).toMatchObject({
      authority: "the owner allows edits under src/",
      checkpoint_state: "half done",
      checkpoint_next: "the other half",
      checkpoint_avoid: "the old parser",
    });
    expect(row?.checkpoint_at).toBeTruthy();
    await ok(fixture, ["work", "note", "w1", "--state", "all done", "--next", "close it"]);
    expect(rows<{ text: string }>(fixture, "SELECT text FROM work_notes WHERE type = 'checkpoint' ORDER BY id DESC LIMIT 1")[0]?.text)
      .toBe("state: all done\nnext: close it");
    expect(rows<{ checkpoint_avoid: string | null }>(fixture, "SELECT checkpoint_avoid FROM work WHERE id = 'w1'")[0]?.checkpoint_avoid).toBeNull();

    const refusals: Array<[string[], string]> = [
      [["work", "note", "w1", "--state", "only the state"], "MISSING_ARGUMENT"],
      [["work", "note", "w1", "--next", "only the next"], "MISSING_ARGUMENT"],
      [["work", "note", "w1", "--avoid", "only the avoid"], "MISSING_ARGUMENT"],
      [["work", "note", "w1", "text", "--failed", "and a failure"], "INVALID_OPTION"],
      [["work", "note", "w1", "--failed", "one", "--authority", "two"], "INVALID_OPTION"],
      [["work", "note", "w1", "--state", "s", "--next", "n", "--failed", "f"], "INVALID_OPTION"],
    ];
    for (const [args, code] of refusals) {
      const result = await runCli(fixture, args);
      expect({ args, exit: result.exitCode, code: failure(result).code }).toEqual({ args, exit: 1, code });
    }

    const checkpointForm = 'maestro work note w1 --state "<text>" --next "<text>" [--avoid "<text>"]';
    const prefixes: Array<[string, string]> = [
      ["checkpoint: state: x", checkpointForm],
      ["Checkpoint: state: x", checkpointForm],
      ["failed: a regex", 'maestro work note w1 --failed "<text>"'],
      ["FAILED: a regex", 'maestro work note w1 --failed "<text>"'],
      ["grant: edit src", 'maestro work note w1 --authority "<text>"'],
      ["Authority: edit src", 'maestro work note w1 --authority "<text>"'],
      ["authorization: edit src", 'maestro work note w1 --authority "<text>"'],
    ];
    for (const [text, form] of prefixes) {
      const result = await runCli(fixture, ["work", "note", "w1", text]);
      expect({ text, exit: result.exitCode, stdout: result.stdout }).toEqual({ text, exit: 1, stdout: "" });
      const error = failure(result);
      expect(error.code).toBe("RETIRED");
      expect(error.message).toContain(form);
      expect(error.message).not.toContain("\n");
    }
    expect(rows<{ count: number }>(fixture, "SELECT count(*) AS count FROM work_notes")[0]?.count).toBe(5);
  });
}, 60_000);

test("d926 R18 R19 work done closes with --check or --proof, and a failing check leaves the work open", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "Checked close"]);
    const neither = await runCli(fixture, ["work", "done", "w1"]);
    expect(neither.exitCode).toBe(1);
    expect(failure(neither).code).toBe("GATE_BLOCKED");
    expect(failure(neither).message).toContain('--check "<command>"');
    expect(failure(neither).message).toContain('--proof "<text>"');
    expect(failure(neither).message).not.toMatch(/evidence|claim/);
    const empty = await runCli(fixture, ["work", "done", "w1", "--proof", ""]);
    expect({ exit: empty.exitCode, code: failure(empty).code }).toEqual({ exit: 1, code: "GATE_BLOCKED" });

    for (const attempt of [1, 2, 3, 4]) {
      const failed = await runCli(fixture, ["work", "done", "w1", "--check", "exit 2"]);
      expect(failed.exitCode).toBe(1);
      const error = failure(failed);
      expect(error.code).toBe("CHECK_FAILED");
      const head =
        'w1 stays open: check exited 2: exit 2; fix it and run the check again, or close with maestro work done w1 --proof "<text>" when no command can show it';
      const tail = attempt === 3
        ? " | third failed check on w1: stop and report to the owner before another attempt"
        : attempt === 4
        ? " | failed check 4 on w1: stop and report to the owner before another attempt"
        : "";
      expect(error.message).toBe(head + tail);
    }
    expect(rows<{ state: string }>(fixture, "SELECT state FROM work WHERE id = 'w1'")[0]?.state).toBe("open");
    expect(rows<{ type: string; text: string }>(fixture, "SELECT type, text FROM work_notes WHERE work_id = 'w1'")).toEqual(
      Array.from({ length: 4 }, () => ({ type: "failed", text: "check: exit 2 exited 2" })),
    );
    const events = rows<{ type: string; payload: string }>(
      fixture,
      "SELECT type, payload FROM event_log WHERE entity_id = 'w1' AND type = 'work.check-failed'",
    );
    expect(events).toHaveLength(4);
    expect(JSON.parse(events[0]?.payload ?? "{}")).toMatchObject({ command: "exit 2", exitCode: 2 });

    const passed = await ok(fixture, ["work", "done", "w1", "--check", "true"]);
    expect(passed.stdout).toMatch(/^w1 done\ncheck passed: true exited 0 in \d+ ms\n$/);
    const [closed] = rows<{ state: string; proof: string; proof_kind: string }>(fixture, "SELECT state, proof, proof_kind FROM work WHERE id = 'w1'");
    expect(closed).toMatchObject({ state: "done", proof_kind: "check" });
    expect(closed?.proof).toMatch(/^check: true \(exit 0, \d+ ms, commit none, no tree\)$/);
    const done = rows<{ payload: string }>(fixture, "SELECT payload FROM event_log WHERE entity_id = 'w1' AND type = 'work.done'");
    expect(JSON.parse(done[0]?.payload ?? "{}").proof).toMatchObject({ kind: "check", command: "true", exitCode: 0 });
    expect((await ok(fixture, ["work", "show", "w1"])).stdout).toMatch(/\nchecks \(run by maestro\):\n  true \(exit 0, \d+ ms, commit none, no tree\)\ncheckpoint: /);

    await ok(fixture, ["work", "add", "Text close"]);
    expect((await ok(fixture, ["work", "done", "w2", "--proof", "read the diff"])).stdout).toBe("w2 done\n");
    expect(rows<{ proof: string; proof_kind: string }>(fixture, "SELECT proof, proof_kind FROM work WHERE id = 'w2'")[0])
      .toEqual({ proof: "read the diff", proof_kind: "text" });
  });
}, 60_000);

test("d934 R3 work done runs each --check in order beside a statement, and the first failing one leaves the work open with one failed note", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const head = (await runTool(["git", "rev-parse", "HEAD"], fixture.repo)).stdout.trim();
    const ran = join(fixture.root, "ran");
    await ok(fixture, ["work", "add", "Two checks and a statement"]);
    const red = await runCli(fixture, [
      "work", "done", "w1", "--check", `echo a >> '${ran}'`, "--check", "exit 2", "--check", `echo c >> '${ran}'`, "--proof", "never recorded",
    ]);
    expect({ exit: red.exitCode, code: failure(red).code }).toEqual({ exit: 1, code: "CHECK_FAILED" });
    expect(failure(red).message).toStartWith("w1 stays open: check exited 2: exit 2; ");
    expect(await readFile(ran, "utf8")).toBe("a\n");
    expect(rows(fixture, "SELECT state, proof, checks, statement FROM work WHERE id = 'w1'"))
      .toEqual([{ state: "open", proof: null, checks: null, statement: null }]);
    expect(rows(fixture, "SELECT type, text FROM work_notes WHERE work_id = 'w1'")).toEqual([{ type: "failed", text: "check: exit 2 exited 2" }]);

    const passed = await ok(fixture, ["work", "done", "w1", "--check", "true", "--check", "test -d .", "--proof", "Dev capture at shot.png; not pushed"]);
    expect(passed.stdout).toMatch(/^w1 done\ncheck passed: true exited 0 in \d+ ms\ncheck passed: test -d \. exited 0 in \d+ ms\n$/);
    const shown = (await ok(fixture, ["work", "show", "w1"])).stdout;
    expect(shown).toMatch(new RegExp([
      "^w1 \\[done, check\\] Two checks and a statement",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "checks \\(run by maestro\\):",
      `  true \\(exit 0, \\d+ ms, commit ${head}, (clean|dirty) tree\\)`,
      `  test -d \\. \\(exit 0, \\d+ ms, commit ${head}, (clean|dirty) tree\\)`,
      "statement \\(the closer's own words\\): Dev capture at shot.png; not pushed",
      "checkpoint: none recorded",
      "failed checks: 1",
      "  1. check: exit 2 exited 2",
    ].join("\n") + "\n$"));
    expect((await ok(fixture, ["search", "shot.png"])).stdout).toContain("w1");
    const check = (command: string) => ({ command, exitCode: 0, durationMs: expect.any(Number), commit: head, clean: expect.any(Boolean) });
    const json = JSON.parse((await ok(fixture, ["work", "show", "w1", "--json"])).stdout).data.work;
    expect(json).toMatchObject({ grade: "check", proofKind: "check", statement: "Dev capture at shot.png; not pushed" });
    expect(json.checks).toEqual([check("true"), check("test -d .")]);
    const [done] = rows<{ payload: string }>(fixture, "SELECT payload FROM event_log WHERE entity_id = 'w1' AND type = 'work.done'");
    expect(JSON.parse(done?.payload ?? "{}")).toMatchObject({
      proof: { kind: "check", ...check("true") },
      proofKind: "check",
      checks: [check("true"), check("test -d .")],
      statement: "Dev capture at shot.png; not pushed",
    });

    await ok(fixture, ["work", "add", "Stated among the checks", "--check", "true"]);
    await ok(fixture, ["work", "done", "w2", "--check", ":", "--check", "true", "--proof", "read it too"]);
    await ok(fixture, ["work", "add", "Stated not among the checks", "--check", "true"]);
    await ok(fixture, ["work", "done", "w3", "--check", "test -n y", "--check", ":"]);
    await ok(fixture, ["work", "add", "Text beside a stated check", "--check", "true"]);
    await ok(fixture, ["work", "done", "w4", "--proof", "read by hand"]);
    await ok(fixture, ["work", "add", "An empty check"]);
    const empty = await runCli(fixture, ["work", "done", "w5", "--check", "true", "--check", " "]);
    expect({ exit: empty.exitCode, code: failure(empty).code }).toEqual({ exit: 1, code: "INVALID_VALUE" });
    expect((await ok(fixture, ["work", "list", "--all"])).stdout).toBe([
      "w1 [done, check] Two checks and a statement",
      "w2 [done, check: green before] Stated among the checks",
      "w3 [done, check: not the stated one] Stated not among the checks",
      "w4 [done, text: the stated check was not run] Text beside a stated check",
      "w5 [open] An empty check",
    ].join("\n") + "\n");
    expect(rows(fixture, "SELECT id, check_command, check_exit, statement FROM work WHERE id IN ('w2', 'w3', 'w4') ORDER BY id")).toEqual([
      { id: "w2", check_command: "true", check_exit: 0, statement: "read it too" },
      { id: "w3", check_command: "test -n y", check_exit: 0, statement: null },
      { id: "w4", check_command: null, check_exit: null, statement: "read by hand" },
    ]);
  });
}, 60_000);

test("d926 work list stamps a close by text after a failed check", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "Plain close"]);
    await ok(fixture, ["work", "add", "Close after a failure"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "read it"]);
    await runCli(fixture, ["work", "done", "w2", "--check", "false"]);
    await ok(fixture, ["work", "done", "w2", "--proof", "checked by hand"]);
    expect((await ok(fixture, ["work", "list", "--all"])).stdout).toBe(
      "w1 [done, text] Plain close\nw2 [done, text after a failed check] Close after a failure\n",
    );
    expect((await ok(fixture, ["work", "list"])).stdout).toBe("2 done (2 by text) not shown; maestro work list --all\n");
  });
}, 60_000);

test("d931 the bracket of a closed item names the grade its close facts give", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const head = (await runTool(["git", "rev-parse", "HEAD"], fixture.repo)).stdout.trim();
    await ok(fixture, ["work", "add", "Closed by a check"]);
    await ok(fixture, ["work", "add", "Closed by text"]);
    await ok(fixture, ["work", "add", "Closed by text after a red check"]);
    await ok(fixture, ["work", "add", "Closed bare"]);
    expect((await runCli(fixture, ["topic", "open", "grades", "--work", "w2"])).exitCode).toBe(0);
    expect((await ok(fixture, ["work", "done", "w1", "--check", "true"])).stdout).toMatch(/^w1 done\ncheck passed: true exited 0 in \d+ ms\n$/);
    await ok(fixture, ["work", "done", "w2", "--proof", "read the diff"]);
    expect((await runCli(fixture, ["work", "done", "w3", "--check", "exit 4"])).exitCode).toBe(1);
    await ok(fixture, ["work", "done", "w3", "--proof", "timed by hand"]);
    expect((await runCli(fixture, ["plugin", "disable", "policy-proof"])).exitCode).toBe(0);
    await ok(fixture, ["work", "done", "w4"]);

    expect((await ok(fixture, ["work", "list", "--all"])).stdout).toBe([
      "w1 [done, check] Closed by a check",
      "w2 [done, text] Closed by text",
      "w3 [done, text after a failed check] Closed by text after a red check",
      "w4 [done, no proof] Closed bare",
    ].join("\n") + "\n");
    expect((await ok(fixture, ["work", "list"])).stdout).toBe("4 done (1 by check, 2 by text, 1 with no proof) not shown; maestro work list --all\n");
    expect((await ok(fixture, ["work", "show", "w1"])).stdout).toStartWith("w1 [done, check] Closed by a check\n");
    expect((await ok(fixture, ["topic", "show", "grades"])).stdout).toContain("--- work\nw2 [done, text] Closed by text\n");
    expect(JSON.parse((await ok(fixture, ["work", "show", "w4", "--json"])).stdout).data.work.grade).toBe("none");

    expect(rows(fixture, "SELECT id, check_command, check_exit, done_commit FROM work ORDER BY id")).toEqual([
      { id: "w1", check_command: "true", check_exit: 0, done_commit: head },
      { id: "w2", check_command: null, check_exit: null, done_commit: head },
      { id: "w3", check_command: null, check_exit: null, done_commit: head },
      { id: "w4", check_command: null, check_exit: null, done_commit: head },
    ]);
  });
}, 60_000);

test("d931 a check stated at add runs once at add, and a close with neither flag runs it again", async () => {
  await withFixture(async (fixture) => {
    const lines = async (name: string) => (await readFile(join(fixture.repo, name), "utf8")).split("\n").length - 1;
    expect((await ok(fixture, ["work", "add", "No stated check"])).stdout).toBe("w1 added: No stated check\n");

    expect((await ok(fixture, ["work", "add", "Red then green", "--check", "echo x >> ran; test -e fixed"])).stdout).toBe(
      "w2 added: Red then green\nstated check is red (exit 1); maestro work done w2 runs it again\n",
    );
    expect(await lines("ran")).toBe(1);
    expect((await ok(fixture, ["work", "show", "w2"])).stdout).toBe([
      "w2 [open] Red then green",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "stated check: echo x >> ran; test -e fixed (exit 1 at add)",
      "checkpoint: none recorded",
      "close:",
      "  maestro work done w2   runs the stated check: echo x >> ran; test -e fixed",
      ...close("w2").slice(1),
    ].join("\n") + "\n");
    const red = await runCli(fixture, ["work", "done", "w2"]);
    expect({ exit: red.exitCode, code: failure(red).code }).toEqual({ exit: 1, code: "CHECK_FAILED" });
    expect(await lines("ran")).toBe(2);
    expect(rows<{ state: string }>(fixture, "SELECT state FROM work WHERE id = 'w2'")[0]?.state).toBe("open");
    await writeFile(join(fixture.repo, "fixed"), "");
    expect((await ok(fixture, ["work", "done", "w2"])).stdout).toMatch(/^w2 done\ncheck passed: echo x >> ran; test -e fixed exited 0 in \d+ ms\n$/);
    expect(await lines("ran")).toBe(3);

    expect((await ok(fixture, ["work", "add", "Green before", "--check", "true"])).stdout).toBe(
      "w3 added: Green before\nstated check already passes (exit 0); a close by it is graded green before\n",
    );
    await ok(fixture, ["work", "done", "w3"]);
    const shown = (await ok(fixture, ["work", "show", "w3"])).stdout;
    expect(shown).toContain("\nstated check: true (exit 0 at add)\n");
    expect(shown).not.toContain("close:");

    await ok(fixture, ["work", "add", "Other check", "--check", "true"]);
    await ok(fixture, ["work", "done", "w4", "--check", "test -e fixed"]);

    await ok(fixture, ["work", "add", "Text over a stated check", "--check", "echo x >> ran5; exit 3"]);
    expect((await ok(fixture, ["work", "done", "w5", "--proof", "read by hand"])).stdout).toBe("w5 done\n");
    expect(await lines("ran5")).toBe(1);

    const missing = await runCli(fixture, ["work", "add", "Not on PATH", "--check", "no-such-command-u2"]);
    expect({ exit: missing.exitCode, stdout: missing.stdout }).toEqual({
      exit: 0,
      stdout: "w6 added: Not on PATH\ncheck not runnable (exit 127): no-such-command-u2; w6 is added without a stated check\n",
    });
    await writeFile(join(fixture.repo, "plain.sh"), "true\n");
    const denied = await runCli(fixture, ["work", "add", "Not executable", "--check", "./plain.sh"]);
    expect({ exit: denied.exitCode, stdout: denied.stdout }).toEqual({
      exit: 0,
      stdout: "w7 added: Not executable\ncheck not runnable (exit 126): ./plain.sh; w7 is added without a stated check\n",
    });
    expect(failure(await runCli(fixture, ["work", "done", "w6"])).code).toBe("GATE_BLOCKED");

    const empty = await runCli(fixture, ["work", "add", "Empty check", "--check", ""]);
    expect({ exit: empty.exitCode, code: failure(empty).code }).toEqual({ exit: 1, code: "INVALID_VALUE" });
    const closedParent = await runCli(fixture, ["work", "add", "Under a closed item", "--parent", "w3", "--check", "echo x >> ran8"]);
    expect({ exit: closedParent.exitCode, code: failure(closedParent).code }).toEqual({ exit: 1, code: "INVALID_STATE" });
    expect(await Bun.file(join(fixture.repo, "ran8")).exists()).toBe(false);

    const writer = `'${process.execPath}' '${join(import.meta.dir, "..", "bin", "maestro.ts")}' work note w1 'written by a stated check'`;
    const concurrent = await runCli(fixture, ["work", "add", "Writes while its check runs", "--check", writer]);
    expect({ exit: concurrent.exitCode, stdout: concurrent.stdout }).toEqual({
      exit: 0,
      stdout: "w8 added: Writes while its check runs\nstated check already passes (exit 0); a close by it is graded green before\n",
    });

    expect((await ok(fixture, ["work", "list", "--all"])).stdout).toBe([
      "w1 [open] No stated check",
      "w2 [done, check: red then green] Red then green",
      "w3 [done, check: green before] Green before",
      "w4 [done, check: not the stated one] Other check",
      "w5 [done, text: the stated check was not run] Text over a stated check",
      "w6 [open] Not on PATH",
      "w7 [open] Not executable",
      "w8 [open] Writes while its check runs",
    ].join("\n") + "\n");
    expect(rows(fixture, "SELECT id, stated_check, stated_exit FROM work ORDER BY id")).toEqual([
      { id: "w1", stated_check: null, stated_exit: null },
      { id: "w2", stated_check: "echo x >> ran; test -e fixed", stated_exit: 1 },
      { id: "w3", stated_check: "true", stated_exit: 0 },
      { id: "w4", stated_check: "true", stated_exit: 0 },
      { id: "w5", stated_check: "echo x >> ran5; exit 3", stated_exit: 3 },
      { id: "w6", stated_check: null, stated_exit: null },
      { id: "w7", stated_check: null, stated_exit: null },
      { id: "w8", stated_check: writer, stated_exit: 0 },
    ]);
    const added = rows<{ entity_id: string; payload: string }>(
      fixture,
      "SELECT entity_id, payload FROM event_log WHERE type = 'work.add' AND entity_id IN ('w2', 'w6') ORDER BY id",
    ).map((event) => [event.entity_id, JSON.parse(event.payload)]);
    expect(added).toEqual([
      ["w2", { title: "Red then green", parentId: null, acceptance: null, authority: null, statedCheck: "echo x >> ran; test -e fixed", statedExit: 1 }],
      ["w6", { title: "Not on PATH", parentId: null, acceptance: null, authority: null, statedCheck: null, statedExit: null }],
    ]);
    expect(rows(fixture, "SELECT entity_id FROM event_log WHERE type = 'work.check-failed' ORDER BY id")).toEqual([{ entity_id: "w2" }]);
    expect(rows(fixture, "SELECT text FROM work_notes WHERE work_id = 'w1'")).toEqual([{ text: "written by a stated check" }]);
  });
}, 60_000);

test("d925 R5 every open child holds its parent until each child is done or cancelled", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "Parent"]);
    await ok(fixture, ["work", "add", "First child", "--parent", "w1"]);
    await ok(fixture, ["work", "add", "Second child", "--parent", "w1"]);
    const held = await runCli(fixture, ["work", "done", "w1", "--proof", "too early"]);
    expect(held.exitCode).toBe(1);
    const error = JSON.parse(held.stderr).error;
    expect(error.code).toBe("GATE_BLOCKED");
    expect(error.message).toContain("w2, w3");
    expect(error.message).toContain("maestro work show w2");
    expect(error.command).toBe("maestro work show w2");
    expect((await ok(fixture, ["work", "list"])).stdout).toContain("  gated by policy-breakdown: ");
    await ok(fixture, ["work", "done", "w2", "--proof", "done"]);
    await ok(fixture, ["work", "cancel", "w3", "--reason", "dropped"]);
    expect((await ok(fixture, ["work", "done", "w1", "--proof", "children closed"])).stdout).toBe("w1 done\n");
  });
}, 60_000);

function write(fixture: Fixture, sql: string, ...values: string[]): void {
  const database = new Database(join(fixture.repo, ".maestro", "store.db"));
  try {
    database.query(sql).run(...values);
  } finally {
    database.close();
  }
}

const verdictsRetired = "verdicts are retired; a verdict already recorded stays visible in maestro work show <id>";

test("d937 work verdict answers RETIRED and writes nothing; a verdict an earlier release recorded stays readable", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "README says what parse('') returns"]);
    await ok(fixture, ["work", "add", "Still open"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "README has a line for parse('')"]);
    const stored = () => [rows(fixture, "SELECT * FROM work"), rows(fixture, "SELECT * FROM event_log")];
    const before = stored();
    const attempts = [
      ["w2", "pass", "parse.ts:2 returns []"],
      ["w1", "maybe", "parse.ts:2 returns []"],
      ["w1", "fail", ""],
      ["w1", "fail", "README.md:5 says null, parse.ts:2 returns []"],
    ];
    const refused = [];
    for (const args of attempts) {
      const result = await runCli(fixture, ["work", "verdict", ...args]);
      refused.push({ code: result.exitCode, stdout: result.stdout, error: failure(result) });
    }
    expect(refused).toEqual(attempts.map(() => ({
      code: 1,
      stdout: "",
      error: { code: "RETIRED", message: `work verdict is retired: ${verdictsRetired}` },
    })));
    expect(stored()).toEqual(before);
    expect(rows(fixture, "SELECT count(*) AS count FROM event_log WHERE type = 'work.verdict'")).toEqual([{ count: 0 }]);

    write(fixture, "UPDATE work SET verdict = 'fail', verdict_text = ?, verdict_at = ? WHERE id = 'w1'", "README.md:5 says null, parse.ts:2 returns []", "2026-12-01T00:00:00.000Z");
    expect((await ok(fixture, ["work", "list", "--all"])).stdout).toBe([
      "w1 [done, text; reviewed FAIL] README says what parse('') returns",
      "w2 [open] Still open",
    ].join("\n") + "\n");
    expect((await ok(fixture, ["work", "list"])).stdout).toBe([
      "w2 [open] Still open",
      "1 done (1 by text; 1 reviewed FAIL) not shown; maestro work list --all",
    ].join("\n") + "\n");

    write(fixture, "UPDATE work SET verdict = 'pass', verdict_text = ?, verdict_at = ? WHERE id = 'w1'", "README.md:5 says [], parse.test.ts:9 covers it", "2026-12-02T00:00:00.000Z");
    const shown = await ok(fixture, ["work", "show", "w1", "--json"]);
    expect(JSON.parse(shown.stdout).data.work).toEqual(expect.objectContaining({
      id: "w1",
      state: "done",
      verdict: "pass",
      verdictText: "README.md:5 says [], parse.test.ts:9 covers it",
      verdictAt: "2026-12-02T00:00:00.000Z",
    }));
    expect((await ok(fixture, ["work", "show", "w1"])).stdout).toBe([
      "w1 [done, text; reviewed PASS] README says what parse('') returns",
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "proof: README has a line for parse('')",
      "verdict: PASS: README.md:5 says [], parse.test.ts:9 covers it",
      "checkpoint: none recorded",
    ].join("\n") + "\n");
    expect((await ok(fixture, ["work", "list"])).stdout).toBe([
      "w2 [open] Still open",
      "1 done (1 by text) not shown; maestro work list --all",
    ].join("\n") + "\n");
    expect(rows(fixture, "SELECT state, verdict, verdict_text, verdict_at IS NOT NULL AS stamped FROM work WHERE id = 'w1'")).toEqual([
      { state: "done", verdict: "pass", verdict_text: "README.md:5 says [], parse.test.ts:9 covers it", stamped: 1 },
    ]);
  });
}, 60_000);

test("d937 work review answers RETIRED in and outside a git repository, under read-only mode, and on a store from before the close facts", async () => {
  const retiredReview = { code: "RETIRED", message: `work review is retired: ${verdictsRetired}` };
  await withFixture(async (fixture) => {
    for (const args of [["work", "review"], ["work", "review", "main..HEAD", "--json"]]) {
      const outside = await runCli(fixture, args);
      expect({ args, code: outside.exitCode, stdout: outside.stdout, error: failure(outside) }).toEqual({ args, code: 1, stdout: "", error: retiredReview });
    }
    await initializeGitRepository(fixture.repo);
    await ok(fixture, ["work", "add", "Closed by text"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "read it"]);
    for (const args of [["work", "review"], ["work", "review", "main..nope"], ["work", "review", "main..HEAD", "--json"]]) {
      const inside = await runCli(fixture, args);
      expect({ args, code: inside.exitCode, stdout: inside.stdout, error: failure(inside) }).toEqual({ args, code: 1, stdout: "", error: retiredReview });
    }
  });

  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const tree = await closeFactsBaseTree();
    for (const args of [["work", "add", "closed before the close facts"], ["work", "done", "w1", "--check", "true"]]) {
      expect((await runTreeCliAt(fixture, tree, fixture.repo, args)).exitCode).toBe(0);
    }
    const columns = () => rows<{ name: string }>(fixture, "PRAGMA table_info(work)").map((column) => column.name);
    expect(columns()).not.toContain("verdict_at");
    const observed = await runCli(fixture, ["work", "review"], { MAESTRO_READ_ONLY: "1" });
    expect({ code: observed.exitCode, stdout: observed.stdout, error: failure(observed) }).toEqual({ code: 1, stdout: "", error: retiredReview });
    expect(columns()).not.toContain("verdict_at");
  });
}, 60_000);
