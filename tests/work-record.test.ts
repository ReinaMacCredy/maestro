import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  closeFactsBaseTree,
  initializeGitRepository,
  runCli,
  runCliAt,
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

test("d931 a verdict on closed work is stored and printed, the newest replaces the last, and the item stays done", async () => {
  await withFixture(async (fixture) => {
    await ok(fixture, ["work", "add", "README says what parse('') returns"]);
    await ok(fixture, ["work", "add", "Still open"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "README has a line for parse('')"]);
    const refusals = [
      ["w2", "pass", "parse.ts:2 returns []"],
      ["w1", "maybe", "parse.ts:2 returns []"],
      ["w1", "fail", ""],
    ];
    const refused = [];
    for (const args of refusals) {
      const result = await runCli(fixture, ["work", "verdict", ...args]);
      refused.push({ code: result.exitCode, error: failure(result) });
    }
    expect(refused).toEqual([
      { code: 1, error: { code: "INVALID_STATE", message: "w2 is open; a verdict is recorded on closed work" } },
      { code: 1, error: { code: "INVALID_VALUE", message: 'a verdict is pass, fail or partial, not "maybe": maestro work verdict w1 pass|fail|partial "<file:line evidence>"' } },
      { code: 1, error: { code: "INVALID_VALUE", message: 'a verdict needs its evidence: maestro work verdict w1 pass|fail|partial "<file:line evidence>"' } },
    ]);
    expect(rows(fixture, "SELECT count(*) AS count FROM event_log WHERE type = 'work.verdict'")).toEqual([{ count: 0 }]);

    expect((await ok(fixture, ["work", "verdict", "w1", "fail", "README.md:5 says null, parse.ts:2 returns []"])).stdout).toBe("w1 reviewed FAIL\n");
    expect((await ok(fixture, ["work", "list", "--all"])).stdout).toBe([
      "w1 [done, text; reviewed FAIL] README says what parse('') returns",
      "w2 [open] Still open",
    ].join("\n") + "\n");
    expect((await ok(fixture, ["work", "list"])).stdout).toBe([
      "w2 [open] Still open",
      "1 done (1 by text; 1 reviewed FAIL) not shown; maestro work list --all",
    ].join("\n") + "\n");

    const passed = await ok(fixture, ["work", "verdict", "w1", "pass", "README.md:5 says [], parse.test.ts:9 covers it", "--json"]);
    expect(JSON.parse(passed.stdout).data.work).toEqual(expect.objectContaining({
      id: "w1",
      state: "done",
      verdict: "pass",
      verdictText: "README.md:5 says [], parse.test.ts:9 covers it",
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
    expect(rows<{ payload: string }>(fixture, "SELECT payload FROM event_log WHERE type = 'work.verdict' AND entity_id = 'w1' ORDER BY id").map((row) => JSON.parse(row.payload))).toEqual([
      { verdict: "fail", text: "README.md:5 says null, parse.ts:2 returns []" },
      { verdict: "pass", text: "README.md:5 says [], parse.test.ts:9 covers it" },
    ]);
  });
}, 60_000);

const reviewClose = (range: string) => [
  `read the change yourself (git diff ${range}), run what you need, edit nothing, then for each item:`,
  '  maestro work verdict <id> pass|fail|partial "<file:line evidence; for partial, what could not be checked>"',
];

async function git(fixture: Fixture, args: string[]): Promise<string> {
  const result = await runTool(["git", "-c", "user.name=Maestro Tests", "-c", "user.email=maestro-tests@example.invalid", ...args], fixture.repo);
  expect({ args, code: result.exitCode, stderr: result.exitCode === 0 ? "" : result.stderr }).toEqual({ args, code: 0, stderr: "" });
  return result.stdout.trim();
}

async function commit(fixture: Fixture, message: string): Promise<string> {
  await git(fixture, ["commit", "--allow-empty", "-q", "-m", message]);
  return git(fixture, ["rev-parse", "HEAD"]);
}

test("d931 work review lists the closed items a reviewer must grade and never the closer's proof", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await git(fixture, ["tag", "start"]);
    const sealed = ["README has a line for parse('')", "side branch proof", "changelog proof", "throws proof", "CHANGES.md:1 is empty", "fix statement"];
    const review = async (args: string[] = []) => {
      const text = (await ok(fixture, ["work", "review", ...args])).stdout;
      const json = (await ok(fixture, ["work", "review", ...args, "--json"])).stdout;
      for (const proof of sealed) {
        expect(text).not.toContain(proof);
        expect(json).not.toContain(proof);
      }
      return { text, data: JSON.parse(json).data };
    };

    await ok(fixture, ["work", "add", "parse('') returns []", "--check", "test -e fixed"]);
    await writeFile(join(fixture.repo, "fixed"), "");
    const fix = await commit(fixture, "fix parse");
    await ok(fixture, ["work", "done", "w1", "--check", "test -e fixed", "--check", "true", "--proof", "fix statement"]);
    await ok(fixture, ["work", "add", "README says what parse('') returns"]);
    const readme = await commit(fixture, "readme");
    await git(fixture, ["tag", "-a", "v0.1.0", "-m", "readme release"]);
    await ok(fixture, ["work", "done", "w2", "--proof", "README has a line for parse('')"]);

    const first = await review();
    expect(first.text).toBe([
      "review: 2 closed items reachable from HEAD without a verdict",
      "needs a verdict:",
      "  w2 [done, text] README says what parse('') returns",
      "graded by a check: 1 (w1)",
      ...reviewClose("<base>..<head>"),
    ].join("\n") + "\n");
    expect(first.data).toEqual({
      range: null,
      needsVerdict: [{ id: "w2", title: "README says what parse('') returns", acceptance: null, grade: "text", doneCommit: readme, verdict: null }],
      byCheck: [{ id: "w1", title: "parse('') returns []", acceptance: null, grade: "red-then-green", doneCommit: fix, verdict: null }],
      atBase: [],
      reviewed: [],
      unplaced: [],
    });

    await git(fixture, ["checkout", "-q", "-b", "side"]);
    await commit(fixture, "side fix");
    await ok(fixture, ["work", "add", "Side fix"]);
    await ok(fixture, ["work", "done", "w3", "--proof", "side branch proof"]);
    await git(fixture, ["checkout", "-q", "main"]);
    await commit(fixture, "changelog");
    await ok(fixture, ["work", "add", "Changelog entry", "--acceptance", "CHANGES.md names parse('')"]);
    await ok(fixture, ["work", "done", "w4", "--proof", "changelog proof"]);
    await ok(fixture, ["work", "verdict", "w4", "fail", "CHANGES.md:1 is empty"]);
    await ok(fixture, ["work", "add", "Empty input throws", "--acceptance", "parse('x') throws"]);
    await ok(fixture, ["work", "done", "w5", "--proof", "throws proof"]);

    const reachable = await review();
    expect(reachable.text).toBe([
      "review: 3 closed items reachable from HEAD without a verdict",
      "needs a verdict:",
      "  w2 [done, text] README says what parse('') returns",
      "  w5 [done, text] Empty input throws",
      "    acceptance: parse('x') throws",
      "graded by a check: 1 (w1)",
      ...reviewClose("<base>..<head>"),
    ].join("\n") + "\n");

    const ranged = await review(["v0.1.0..main"]);
    expect(ranged.text).toBe([
      "review: 3 closed items in v0.1.0..main",
      "needs a verdict:",
      "  w5 [done, text] Empty input throws",
      "    acceptance: parse('x') throws",
      "closed at the base commit, before the range's first commit: 1 (w2); give one a verdict only if this range holds its change",
      "already reviewed: 1 (w4 FAIL)",
      ...reviewClose("v0.1.0..main"),
    ].join("\n") + "\n");
    expect(ranged.data.range).toBe("v0.1.0..main");
    expect(ranged.data.needsVerdict.map((item: { id: string }) => item.id)).toEqual(["w5"]);
    expect(ranged.data.atBase.map((item: { id: string }) => item.id)).toEqual(["w2"]);
    expect(ranged.data.unplaced).toEqual([]);
    expect(ranged.data.byCheck).toEqual([]);
    expect(ranged.data.reviewed).toEqual([
      { id: "w4", title: "Changelog entry", acceptance: "CHANGES.md names parse('')", grade: "text", doneCommit: await git(fixture, ["rev-parse", "HEAD"]), verdict: "fail" },
    ]);

    expect((await review(["start..start"])).text).toBe("review: no closed item in start..start\n");
  });
}, 60_000);

test("d931 work review lists at most the 20 newest that need a verdict and the JSON holds them all", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await ok(fixture, ["work", "add", "Closed by a check"]);
    await ok(fixture, ["work", "done", "w1", "--check", "true"]);
    expect((await ok(fixture, ["work", "review"])).stdout).toBe("review: 1 closed item reachable from HEAD without a verdict\ngraded by a check: 1 (w1)\n");

    for (let index = 2; index <= 23; index += 1) {
      await ok(fixture, ["work", "add", `Text close ${index}`]);
      await ok(fixture, ["work", "done", `w${index}`, "--proof", `proof ${index}`]);
    }
    expect((await ok(fixture, ["work", "review"])).stdout).toBe([
      "review: 23 closed items reachable from HEAD without a verdict",
      "needs a verdict:",
      ...Array.from({ length: 20 }, (_, offset) => `  w${offset + 4} [done, text] Text close ${offset + 4}`),
      "2 more need a verdict; name a range: maestro work review <base>..<head>",
      "graded by a check: 1 (w1)",
      ...reviewClose("<base>..<head>"),
    ].join("\n") + "\n");
    const data = JSON.parse((await ok(fixture, ["work", "review", "--json"])).stdout).data;
    expect(data.needsVerdict.map((item: { id: string }) => item.id)).toEqual(Array.from({ length: 22 }, (_, offset) => `w${offset + 2}`));
    expect(data.byCheck.map((item: { id: string }) => item.id)).toEqual(["w1"]);
  });
}, 120_000);

test("d931 work review refuses a malformed range or unknown ref, needs a git repository, and reads only", async () => {
  await withFixture(async (fixture) => {
    const outside = await runCli(fixture, ["work", "review"]);
    expect({ code: outside.exitCode, error: failure(outside) }).toEqual({
      code: 1,
      error: { code: "INVALID_STATE", message: "maestro work review reads commits; run it inside the git repository" },
    });

    await initializeGitRepository(fixture.repo);
    await ok(fixture, ["work", "add", "Closed by text"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "read it"]);
    await ok(fixture, ["work", "add", "Closed by another check", "--check", "true"]);
    await ok(fixture, ["work", "done", "w2", "--check", "test -d ."]);
    const refused = [];
    for (const range of ["main", "main...main", "..main", "main..", "-p..main", "main..nope", "nope..main"]) {
      const result = await runCli(fixture, ["work", "review", range]);
      refused.push({ range, code: result.exitCode, error: failure(result) });
    }
    const form = "maestro work review <base>..<head>";
    expect(refused).toEqual([
      ...["main", "main...main", "..main", "main..", "-p..main"].map((range) => ({
        range,
        code: 1,
        error: { code: "INVALID_VALUE", message: `a range is two refs joined by two dots, not "${range}": ${form}` },
      })),
      ...["main..nope", "nope..main"].map((range) => ({
        range,
        code: 1,
        error: { code: "INVALID_VALUE", message: `${range} names a ref this repository does not have: ${form}` },
      })),
    ]);
    await mkdir(join(fixture.repo, "docs"));
    await git(fixture, ["branch", "docs"]);
    expect((await ok(fixture, ["work", "review", "main..docs"])).stdout).toBe([
      "review: 2 closed items in main..docs",
      "closed at the base commit, before the range's first commit: 2 (w1, w2); give one a verdict only if this range holds its change",
    ].join("\n") + "\n");

    const stored = () => [rows(fixture, "SELECT * FROM work"), rows(fixture, "SELECT * FROM event_log")];
    const before = stored();
    const observed = await runCli(fixture, ["work", "review"], { MAESTRO_READ_ONLY: "1" });
    expect({ code: observed.exitCode, stderr: observed.stderr }).toEqual({ code: 0, stderr: "" });
    expect(observed.stdout).toBe([
      "review: 2 closed items reachable from HEAD without a verdict",
      "needs a verdict:",
      "  w1 [done, text] Closed by text",
      "  w2 [done, check: not the stated one] Closed by another check",
      ...reviewClose("<base>..<head>"),
    ].join("\n") + "\n");
    expect(stored()).toEqual(before);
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
    expect({ code: observed.exitCode, stderr: observed.stderr, stdout: observed.stdout }).toEqual({
      code: 0,
      stderr: "",
      stdout: "review: no closed item reachable from HEAD is without a verdict\n",
    });
    expect(columns()).not.toContain("verdict_at");
  });
}, 120_000);

async function okAt(fixture: Fixture, cwd: string, args: string[]): Promise<string> {
  const result = await runCliAt(fixture, cwd, args);
  expect({ args, code: result.exitCode, stderr: result.stderr }).toEqual({ args, code: 0, stderr: "" });
  return result.stdout;
}

async function reviewAt(fixture: Fixture, cwd: string, args: string[]): Promise<{ text: string; data: Record<string, unknown> }> {
  const text = await okAt(fixture, cwd, ["work", "review", ...args]);
  return { text, data: JSON.parse(await okAt(fixture, cwd, ["work", "review", ...args, "--json"])).data };
}

const ids = (items: unknown) => (items as Array<{ id: string }>).map((item) => item.id);

test("d931 work review puts an item another worktree closed at the shared base on its own line", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const fork = await git(fixture, ["rev-parse", "HEAD"]);
    const a = join(fixture.root, "worktree-a");
    const b = join(fixture.root, "worktree-b");
    await git(fixture, ["worktree", "add", "-q", "-b", "a", a]);
    await git(fixture, ["worktree", "add", "-q", "-b", "b", b]);
    await okAt(fixture, b, ["work", "add", "B investigates"]);
    await okAt(fixture, b, ["work", "done", "w1", "--proof", "b proof"]);
    await git(fixture, ["-C", a, "commit", "--allow-empty", "-q", "-m", "a1"]);
    const a1 = await git(fixture, ["-C", a, "rev-parse", "HEAD"]);
    await okAt(fixture, a, ["work", "add", "A feature"]);
    await okAt(fixture, a, ["work", "done", "w2", "--proof", "a proof"]);
    expect(rows(fixture, "SELECT id, done_commit FROM work ORDER BY id")).toEqual([
      { id: "w1", done_commit: fork },
      { id: "w2", done_commit: a1 },
    ]);

    const review = await reviewAt(fixture, a, ["main..HEAD"]);
    expect(review.text).toBe([
      "review: 2 closed items in main..HEAD",
      "needs a verdict:",
      "  w2 [done, text] A feature",
      "closed at the base commit, before the range's first commit: 1 (w1); give one a verdict only if this range holds its change",
      ...reviewClose("main..HEAD"),
    ].join("\n") + "\n");
    expect({ needsVerdict: ids(review.data.needsVerdict), atBase: ids(review.data.atBase), unplaced: review.data.unplaced })
      .toEqual({ needsVerdict: ["w2"], atBase: ["w1"], unplaced: [] });
  });
}, 60_000);

test("d931 work review compares to the merge-base, so a base that moved on still finds an item closed at the fork", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await git(fixture, ["checkout", "-q", "-b", "feat2"]);
    await ok(fixture, ["work", "add", "Planned before the first commit"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "planned"]);
    await commit(fixture, "g1");
    await git(fixture, ["checkout", "-q", "main"]);
    await commit(fixture, "main moves on");
    await git(fixture, ["checkout", "-q", "feat2"]);

    const review = await reviewAt(fixture, fixture.repo, ["main..HEAD"]);
    expect(review.text).toBe([
      "review: 1 closed item in main..HEAD",
      "closed at the base commit, before the range's first commit: 1 (w1); give one a verdict only if this range holds its change",
    ].join("\n") + "\n");
    expect({ needsVerdict: ids(review.data.needsVerdict), atBase: ids(review.data.atBase), unplaced: review.data.unplaced })
      .toEqual({ needsVerdict: [], atBase: ["w1"], unplaced: [] });
  });
}, 60_000);

test("d931 work review counts the items it cannot place after an amend instead of dropping them", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await git(fixture, ["checkout", "-q", "-b", "feat"]);
    await commit(fixture, "f1");
    await ok(fixture, ["work", "add", "Did f"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "did f"]);
    await ok(fixture, ["work", "add", "Checked f"]);
    await ok(fixture, ["work", "done", "w2", "--check", "true"]);
    await git(fixture, ["commit", "--amend", "--allow-empty", "-q", "-m", "f1 amended"]);

    const ranged = await reviewAt(fixture, fixture.repo, ["main..HEAD"]);
    expect(ranged.text).toBe([
      "review: no closed item in main..HEAD",
      "1 closed item without a verdict was closed since the base at a commit no branch holds now (amended or rebased away); this list cannot place it: w1",
    ].join("\n") + "\n");
    expect(ids(ranged.data.unplaced)).toEqual(["w1"]);
    const reachable = await reviewAt(fixture, fixture.repo, []);
    expect(reachable.text).toBe("review: no closed item reachable from HEAD is without a verdict\n");
    expect(reachable.data.unplaced).toEqual([]);
  });
}, 60_000);

test("d931 work review counts an item whose commit an amend with a later author date took away", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await git(fixture, ["checkout", "-q", "-b", "feat"]);
    await commit(fixture, "f1");
    await ok(fixture, ["work", "add", "Did f"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "did f"]);
    await git(fixture, ["commit", "--amend", "--allow-empty", "-q", "--date", "2099-01-01T00:00:00+00:00", "-m", "f1 amended"]);

    const ranged = await reviewAt(fixture, fixture.repo, ["main..HEAD"]);
    expect(ranged.text).toBe([
      "review: no closed item in main..HEAD",
      "1 closed item without a verdict was closed since the base at a commit no branch holds now (amended or rebased away); this list cannot place it: w1",
    ].join("\n") + "\n");
    expect(ids(ranged.data.unplaced)).toEqual(["w1"]);
  });
}, 60_000);

test("d931 work review counts an item whose commit a rebase onto a later base took away", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await git(fixture, ["checkout", "-q", "-b", "feat"]);
    await writeFile(join(fixture.repo, "f"), "f\n");
    await git(fixture, ["add", "f"]);
    await commit(fixture, "f1");
    await ok(fixture, ["work", "add", "Did f"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "did f"]);
    const authoredLater = await runTool(
      ["env", "GIT_AUTHOR_DATE=2099-01-01T00:00:00+00:00", "git", "-c", "user.name=Maestro Tests", "-c", "user.email=maestro-tests@example.invalid", "commit", "--allow-empty", "-q", "-m", "f2"],
      fixture.repo,
    );
    expect(authoredLater.exitCode).toBe(0);
    await git(fixture, ["checkout", "-q", "main"]);
    const later = await runTool(
      ["env", "GIT_COMMITTER_DATE=2099-01-01T00:00:00+00:00", "git", "-c", "user.name=Maestro Tests", "-c", "user.email=maestro-tests@example.invalid", "commit", "--allow-empty", "-q", "-m", "main moves on"],
      fixture.repo,
    );
    expect(later.exitCode).toBe(0);
    await git(fixture, ["checkout", "-q", "feat"]);
    await git(fixture, ["rebase", "-q", "main"]);

    const ranged = await reviewAt(fixture, fixture.repo, ["main..HEAD"]);
    expect(ranged.text).toBe([
      "review: no closed item in main..HEAD",
      "1 closed item without a verdict was closed since the base at a commit no branch holds now (amended or rebased away); this list cannot place it: w1",
    ].join("\n") + "\n");
    expect(ids(ranged.data.unplaced)).toEqual(["w1"]);
  });
}, 60_000);

test("d931 work review does not count a close whose commit is gone when it closed before the range's base existed", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await commit(fixture, "f1");
    await ok(fixture, ["work", "add", "Closed before the base"]);
    await ok(fixture, ["work", "done", "w1", "--proof", "old proof"]);
    await git(fixture, ["reset", "--hard", "-q", "HEAD~1"]);
    const later = await runTool(
      ["env", "GIT_COMMITTER_DATE=2099-01-01T00:00:00+00:00", "git", "-c", "user.name=Maestro Tests", "-c", "user.email=maestro-tests@example.invalid", "commit", "--allow-empty", "-q", "-m", "base made later"],
      fixture.repo,
    );
    expect(later.exitCode).toBe(0);

    const review = await reviewAt(fixture, fixture.repo, ["main..HEAD"]);
    expect(review.text).toBe("review: no closed item in main..HEAD\n");
    expect(review.data.unplaced).toEqual([]);

    await git(fixture, ["checkout", "-q", "-b", "feat"]);
    const authoredLater = await runTool(
      ["env", "GIT_AUTHOR_DATE=2099-01-01T00:00:00+00:00", "GIT_COMMITTER_DATE=2099-01-01T00:00:00+00:00", "git", "-c", "user.name=Maestro Tests", "-c", "user.email=maestro-tests@example.invalid", "commit", "--allow-empty", "-q", "-m", "first branch commit"],
      fixture.repo,
    );
    expect(authoredLater.exitCode).toBe(0);
    const branched = await reviewAt(fixture, fixture.repo, ["main..HEAD"]);
    expect(branched.text).toBe("review: no closed item in main..HEAD\n");
    expect(branched.data.unplaced).toEqual([]);
  });
}, 60_000);
