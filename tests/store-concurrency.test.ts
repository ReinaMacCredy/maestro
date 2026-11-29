import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import {
  addLinkedWorktree,
  idFrom,
  initializeGitRepository,
  runCli,
  runCliAt,
  runFixturePluginCliAt,
  withFixture,
} from "./helpers.ts";

// Every test here stages a real race by spawning many CLI processes, so wall
// time tracks machine load rather than the code under test. Bun's 5s default
// made them pass on an idle laptop and fail on a busy one; 293 failed a release
// verification that way. The explicit timeout is not slack for slow code, it is
// the acknowledgement that these measure concurrency, not speed.
function sessionEnvironment(id: string): Record<string, string> {
  return {
    MAESTRO_SESSION_ID: id,
    MAESTRO_SESSION_PID: String(process.pid),
  };
}

test("B3.10 concurrent shared-store startup and work creation avoid locks and duplicate IDs", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const worktree = join(fixture.root, "concurrent-worktree");
    await addLinkedWorktree(fixture.repo, worktree);

    const statuses = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        runCliAt(
          fixture,
          index % 2 === 0 ? fixture.repo : worktree,
          ["work", "list"],
          sessionEnvironment(`status-${index}`),
        ),
      ),
    );
    expect(
      statuses
        .filter((result) => result.exitCode !== 0)
        .map((result) => result.stderr.trim()),
    ).toEqual([]);

    const additions = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        runCliAt(
          fixture,
          index % 2 === 0 ? fixture.repo : worktree,
          ["work", "add", `concurrent item ${index}`],
          sessionEnvironment(`add-${index}`),
        ),
      ),
    );
    expect(
      additions
        .filter((result) => result.exitCode !== 0)
        .map((result) => result.stderr.trim()),
    ).toEqual([]);
    const ids = additions.map(idFrom);
    expect(new Set(ids).size).toBe(additions.length);
  });
}, 120_000);

test("291 concurrent decision allocation stays serialized", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const worktree = join(fixture.root, "entity-id-worktree");
    await addLinkedWorktree(fixture.repo, worktree);

    const decisions = await Promise.all([
      runCli(fixture, ["decision", "draft", "concurrent decision A"], sessionEnvironment("decision-a")),
      runCliAt(
        fixture,
        worktree,
        ["decision", "draft", "concurrent decision B"],
        sessionEnvironment("decision-b"),
      ),
    ]);
    expect(decisions.map((result) => result.exitCode)).toEqual([0, 0]);
    expect(decisions.map((result) => result.stderr).join("\n")).not.toMatch(
      /INTERNAL|database is locked|UNIQUE constraint/,
    );
    expect(new Set(decisions.map(idFrom)).size).toBe(2);

    const database = new Database(join(fixture.repo, ".maestro", "store.db"), {
      readonly: true,
    });
    const eventCounts = database
      .query<{ count: number; type: string }, []>(
        `SELECT type, COUNT(*) AS count
         FROM event_log
         WHERE type IN ('decision.draft')
         GROUP BY type
         ORDER BY type`,
      )
      .all();
    database.close();
    expect(eventCounts).toEqual([
      { count: 2, type: "decision.draft" },
    ]);
  });
}, 120_000);

test("292 delayed work transitions cannot commit after their authorizing state changes", async () => {
  await withFixture(async (fixture) => {
    const cancelThenDone = idFrom(
      await runCli(fixture, ["work", "add", "cancel then done"]),
    );
    const delayedCancel = runFixturePluginCliAt(
      fixture,
      fixture.repo,
      ["transition-delay"],
      ["work", "cancel", cancelThenDone, "--reason", "cancelled during done"],
      { ...sessionEnvironment("cancel-lane"), MAESTRO_TEST_DELAY_EVENT: "work.cancel" },
    );
    await Bun.sleep(75);
    const finished = await runCli(
      fixture,
      ["work", "done", cancelThenDone, "--proof", "source: focused race"],
      sessionEnvironment("done-lane"),
    );
    const cancelledAfterDone = await delayedCancel;
    expect(finished.exitCode).toBe(0);
    expect(cancelledAfterDone.exitCode).not.toBe(0);
    const closed = JSON.parse(
      (await runCli(fixture, ["work", "show", cancelThenDone, "--json"])).stdout,
    ) as { data: { work: { state: string } } };
    expect(closed.data.work).toEqual(expect.objectContaining({ state: "done" }));

    const doneThenCancel = idFrom(
      await runCli(fixture, ["work", "add", "done then cancel"]),
    );
    const delayedDone = runFixturePluginCliAt(
      fixture,
      fixture.repo,
      ["transition-delay"],
      [
        "work",
        "done",
        doneThenCancel,
        "--proof",
        "transition finished: source: focused race",
      ],
      { ...sessionEnvironment("done-lane"), MAESTRO_TEST_DELAY_EVENT: "work.done" },
    );
    await Bun.sleep(75);
    const cancelledDuringDone = await runCli(
      fixture,
      ["work", "cancel", doneThenCancel, "--reason", "cancelled during completion"],
      sessionEnvironment("cancel-lane"),
    );
    const completed = await delayedDone;
    expect(cancelledDuringDone.exitCode).toBe(0);
    expect(completed.exitCode).not.toBe(0);
    const afterCancel = JSON.parse(
      (await runCli(fixture, ["work", "show", doneThenCancel, "--json"])).stdout,
    ) as { data: { work: { state: string } } };
    expect(afterCancel.data.work).toEqual(expect.objectContaining({ state: "cancelled" }));

    const doneTwice = idFrom(await runCli(fixture, ["work", "add", "done twice"]));
    const finishes = await Promise.all(
      ["a", "b"].map((lane) =>
        runFixturePluginCliAt(
          fixture,
          fixture.repo,
          ["transition-delay"],
          ["work", "done", doneTwice, "--proof", `finished by ${lane}: source: focused race`],
          { MAESTRO_TEST_DELAY_EVENT: "work.done" },
        ),
      ),
    );
    expect(finishes.filter((result) => result.exitCode === 0)).toHaveLength(1);
    const losers = finishes.filter((result) => result.exitCode !== 0);
    expect(losers).toHaveLength(1);
    expect(JSON.parse(losers[0]!.stderr).error.code).toBe("INVALID_STATE");
    const raced = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
    try {
      expect(
        raced
          .query<{ count: number }, [string]>(
            "SELECT COUNT(*) AS count FROM event_log WHERE type = 'work.done' AND entity_id = ?",
          )
          .get(doneTwice)?.count,
      ).toBe(1);
    } finally {
      raced.close();
    }
  });
}, 120_000);

