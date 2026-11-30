import { expect, test } from "bun:test";
import { idFrom, runCli, withFixture } from "./helpers.ts";

function sessionEnvironment(id: string, pid = process.pid): Record<string, string> {
  return {
    MAESTRO_SESSION_ID: id,
    MAESTRO_SESSION_PID: String(pid),
  };
}


test("B3.6 the SessionStart brief prints the next: of the 3 most recently noted open work items and counts the rest; a prompt brief and other sessions print no peers", async () => {
  await withFixture(async (fixture) => {
    const ids: string[] = [];
    for (const title of ["first card", "second card", "third card", "fourth card", "unnoted card"]) {
      ids.push(idFrom(await runCli(fixture, ["work", "add", title])));
    }
    const [first, second, third, fourth, unnoted] = ids as [string, string, string, string, string];
    for (const [id, note] of [
      [first, ["--state", "begun", "--next", "stale first step"]],
      [second, ["--state", "half done", "--next", "finish the seam"]],
      [third, ["--state", "drafted", "--next", "write the tests"]],
      [fourth, ["--state", "green", "--next", "run the suite"]],
      [unnoted, ["a plain note"]],
      [first, ["--state", "begun", "--next", "newest first step"]],
    ] as const) {
      expect((await runCli(fixture, ["work", "note", id, ...note], sessionEnvironment("peer-a"))).exitCode).toBe(0);
    }

    const brief = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      sessionEnvironment("peer-b"),
    );
    expect(brief.exitCode).toBe(0);
    expect(brief.stdout).toContain(
      [
        `${first} next: newest first step`,
        `${fourth} next: run the suite`,
        `${third} next: write the tests`,
        "+1 more open work items with a next step; maestro work list",
      ].join("\n"),
    );
    expect(brief.stdout).not.toContain("finish the seam");
    expect(brief.stdout).not.toContain(unnoted);
    expect(brief.stdout).not.toContain("live peers");
    expect(brief.stdout).not.toContain("peer-a");
    expect(brief.stdout).not.toContain("held work");

    const prompt = await runCli(
      fixture,
      ["hook", "record", "--event", "UserPromptSubmit"],
      sessionEnvironment("peer-a"),
    );
    expect(prompt.exitCode).toBe(0);
    expect(prompt.stdout).toBe("");
  });

  await withFixture(async (fixture) => {
    const brief = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart"],
      sessionEnvironment("solo"),
    );
    expect(brief.stdout).not.toContain(" next: ");
    expect(brief.stdout).not.toContain("more open work items");
    expect(brief.stdout).not.toContain("waits on the owner");
  });
});

const fixedLines = [
  'maestro: track work with maestro work add "<title>" [--check "<command>"]; read or resume it with maestro work show <id>; close it with maestro work done <id> --check "<command>" or --proof "<text>"; maestro work list shows what is open',
  "  files made while discussing or researching go in the folder maestro topic path <slug> prints",
  "  SPEC.md and VERIFY.md for high-risk scope, coordinated writers or the user's ask: maestro topic open <slug> --work <workId>",
  "  a finding is a note or a report, never a new work item; rules: ~/maestro/WORKFLOW.md",
];

test("d925 R13, R15, d928 R22 the SessionStart brief lists each open item whose checkpoint has a next, newest first, and each decision that waits on the owner", async () => {
  await withFixture(async (fixture) => {
    const first = idFrom(await runCli(fixture, ["work", "add", "first item"]));
    const second = idFrom(await runCli(fixture, ["work", "add", "second item"]));
    const unnoted = idFrom(await runCli(fixture, ["work", "add", "unnoted item"]));
    for (const note of [
      [first, "--state", "drafted", "--next", "write the tests"],
      [second, "--state", "parked", "--next", ""],
    ]) {
      expect((await runCli(fixture, ["work", "note", ...note])).exitCode).toBe(0);
    }
    expect((await runCli(fixture, ["decision", "add", "Settled already"])).exitCode).toBe(0);
    const waiting = idFrom(await runCli(fixture, [
      "decision",
      "draft",
      "Keep the archive file\nfor one year, then ask again: the owner rules on retention because the store is hers and the only cost is disk space",
    ]));

    const brief = await runCli(fixture, ["brief", "--session"]);
    expect(brief).toEqual({
      exitCode: 0,
      stderr: "",
      stdout: [
        ...fixedLines,
        `${first} next: write the tests`,
        `${waiting} waits on the owner: Keep the archive file for one year, then ask again: the owner rules on retention because the store is hers and the on…`,
        "recipes are guidance to read when one fits: maestro recipe list",
        "",
      ].join("\n"),
    });
    expect(brief.stdout).not.toContain(unnoted);
    expect(brief.stdout).not.toContain(second);
    expect((await runCli(fixture, ["hook", "record", "--event", "SessionStart"])).stdout).toBe(brief.stdout);
    expect((await runCli(fixture, ["hook", "record", "--event", "UserPromptSubmit"])).stdout).toBe("");
  });
});

test("d925 R15 the SessionStart brief prints the three oldest waiting decisions and counts the rest", async () => {
  await withFixture(async (fixture) => {
    const ids: string[] = [];
    for (const text of ["first ruling", "second ruling", "withdrawn ruling", "third ruling", "fourth ruling", "fifth ruling"]) {
      ids.push(idFrom(await runCli(fixture, ["decision", "draft", text])));
    }
    const [first, second, withdrawn, third] = ids as [string, string, string, string];
    expect((await runCli(fixture, ["decision", "withdraw", withdrawn, "--reason", "fixture"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["decision", "lock", second])).exitCode).toBe(0);

    const brief = await runCli(fixture, ["hook", "record", "--event", "SessionStart"]);
    expect(brief.exitCode).toBe(0);
    expect(brief.stdout).toContain(
      [
        `${first} waits on the owner: first ruling`,
        `${third} waits on the owner: third ruling`,
        `${ids[4]} waits on the owner: fourth ruling`,
        "+1 more decisions wait on the owner; maestro decision list --state waiting",
      ].join("\n"),
    );
    expect(brief.stdout).not.toContain("second ruling");
    expect(brief.stdout).not.toContain("withdrawn ruling");
    expect(brief.stdout).not.toContain("fifth ruling");
  });
});
