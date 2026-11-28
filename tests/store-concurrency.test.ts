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

test("290 concurrent starts from two worktrees both mark the card active and print the same lines, and the store holds one audit event", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const worktree = join(fixture.root, "lease-worktree");
    await addLinkedWorktree(fixture.repo, worktree);
    const parent = idFrom(await runCli(fixture, ["work", "add", "lease parent"]));

    for (let trial = 0; trial < 6; trial += 1) {
      const target = idFrom(
        await runCli(fixture, ["work", "add", `lease target ${trial}`, "--parent", parent]),
      );
      const contenders = [`lease-${trial}-a`, `lease-${trial}-b`];
      const results = await Promise.all([
        runFixturePluginCliAt(
          fixture,
          fixture.repo,
          ["start-delay"],
          ["work", "start", target],
          sessionEnvironment(contenders[0] as string),
        ),
        runFixturePluginCliAt(
          fixture,
          worktree,
          ["start-delay"],
          ["work", "start", target],
          sessionEnvironment(contenders[1] as string),
        ),
      ]);
      expect(results.map((result) => result.exitCode)).toEqual([0, 0]);
      const startedText = `${target} started\nclose: maestro work done ${target} --check "<command>"\n`;
      expect(results.map((result) => result.stdout)).toEqual([startedText, startedText]);

      const database = new Database(join(fixture.repo, ".maestro", "maestro.db"), {
        readonly: true,
      });
      const persisted = database
        .query<{ held_by: string | null; state: string }, [string]>(
          "SELECT state, held_by FROM work WHERE id = ?",
        )
        .get(target);
      const events = database
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM event_log WHERE type = 'work.start' AND entity_id = ?",
        )
        .get(target)?.count;
      database.close();
      expect(persisted).toEqual({ held_by: null, state: "active" });
      expect(events).toBe(1);
    }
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

    const database = new Database(join(fixture.repo, ".maestro", "maestro.db"), {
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
    const startThenCancel = idFrom(
      await runCli(fixture, ["work", "add", "start then cancel"]),
    );
    const delayedStart = runFixturePluginCliAt(
      fixture,
      fixture.repo,
      ["transition-delay"],
      ["work", "start", startThenCancel],
      { ...sessionEnvironment("start-lane"), MAESTRO_TEST_DELAY_EVENT: "work.start" },
    );
    await Bun.sleep(75);
    const cancellation = await runCli(
      fixture,
      ["work", "cancel", startThenCancel, "--reason", "cancelled during start gate"],
      sessionEnvironment("cancel-lane"),
    );
    const started = await delayedStart;
    expect(cancellation.exitCode).toBe(0);
    expect(started.exitCode).not.toBe(0);
    const cancelled = JSON.parse(
      (await runCli(fixture, ["work", "show", startThenCancel, "--json"])).stdout,
    ) as { data: { work: { state: string } } };
    expect(cancelled.data.work).toEqual(expect.objectContaining({ state: "cancelled" }));

    const cancelThenStart = idFrom(
      await runCli(fixture, ["work", "add", "cancel then start"]),
    );
    const delayedCancel = runFixturePluginCliAt(
      fixture,
      fixture.repo,
      ["transition-delay"],
      ["work", "cancel", cancelThenStart, "--reason", "cancelled during start"],
      { ...sessionEnvironment("cancel-lane"), MAESTRO_TEST_DELAY_EVENT: "work.cancel" },
    );
    await Bun.sleep(75);
    const claimed = await runCli(
      fixture,
      ["work", "start", cancelThenStart],
      sessionEnvironment("new-holder"),
    );
    const cancelledAfterClaim = await delayedCancel;
    expect(claimed.exitCode).toBe(0);
    expect(cancelledAfterClaim.exitCode).not.toBe(0);
    const active = JSON.parse(
      (await runCli(fixture, ["work", "show", cancelThenStart, "--json"])).stdout,
    ) as { data: { work: { state: string } } };
    expect(active.data.work).toEqual(expect.objectContaining({ state: "active" }));

    const doneThenCancel = idFrom(
      await runCli(fixture, ["work", "add", "done then cancel"]),
    );
    expect(
      (await runCli(fixture, ["work", "start", doneThenCancel], sessionEnvironment("done-lane"))).exitCode,
    ).toBe(0);
    const delayedDone = runFixturePluginCliAt(
      fixture,
      fixture.repo,
      ["transition-delay"],
      [
        "work",
        "done",
        doneThenCancel,
        "--claim",
        "transition finished",
        "--proof",
        "source: focused race",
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
          ["work", "done", doneTwice, "--claim", `finished by ${lane}`, "--proof", "source: focused race"],
          { MAESTRO_TEST_DELAY_EVENT: "work.done" },
        ),
      ),
    );
    expect(finishes.filter((result) => result.exitCode === 0)).toHaveLength(1);
    const losers = finishes.filter((result) => result.exitCode !== 0);
    expect(losers).toHaveLength(1);
    expect(JSON.parse(losers[0]!.stderr).error.code).toBe("INVALID_STATE");
    const raced = new Database(join(fixture.repo, ".maestro", "maestro.db"), { readonly: true });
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

test("306 concurrent attention scans raise one row and one event", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const worktree = join(fixture.root, "attention-worktree");
    await addLinkedWorktree(fixture.repo, worktree);
    const work = idFrom(await runCli(fixture, ["work", "add", "attention race"]));
    const decision = idFrom(
      await runCli(fixture, ["decision", "draft", "owner attention race", "--needs-owner", "--work", work]),
    );
    const databasePath = join(fixture.repo, ".maestro", "maestro.db");

    const scans = await Promise.all([
      runCli(
        fixture,
        ["attention", "--json"],
        sessionEnvironment("attention-a"),
      ),
      runCliAt(
        fixture,
        worktree,
        ["attention", "--json"],
        sessionEnvironment("attention-b"),
      ),
    ]);
    expect(scans.map((result) => result.exitCode)).toEqual([0, 0]);
    const raised = scans.map((result) => {
      const envelope = JSON.parse(result.stdout) as {
        data: { detections: Array<{ fingerprint: string; raised: boolean }> };
      };
      return envelope.data.detections.find(
        (detection) => detection.fingerprint === `human-decision:${decision}`,
      )?.raised;
    });
    expect(raised.sort()).toEqual([false, true]);

    const stored = new Database(databasePath, { readonly: true });
    expect(
      stored
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM attention WHERE fingerprint = ?",
        )
        .get(`human-decision:${decision}`)?.count,
    ).toBe(1);
    expect(
      stored
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM event_log WHERE type = 'attention.raise' AND entity_id = ?",
        )
        .get(decision)?.count,
    ).toBe(1);
    stored.close();
  });
}, 120_000);
