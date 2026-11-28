import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { idFrom, initializeGitRepository, runCli, runTool, withFixture, workEvents, type Fixture } from "./helpers.ts";

test("630 policy-proof blocks a claim without matching proof", async () => {
  await withFixture(async (fixture) => {
    const added = await runCli(fixture, ["work", "add", "inspect", "--kind", "idea"]);
    const id = idFrom(added);
    expect((await runCli(fixture, ["work", "start", id])).exitCode).toBe(0);

    const result = await runCli(fixture, [
      "work",
      "done",
      id,
      "--claim",
      "checks pass",
      "--evidence",
      "raw evidence without a proof",
    ]);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("policy-proof");
  });
});

test("631 disabling policy-proof removes its flags while core evidence still completes verbatim", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["plugin", "disable", "policy-proof"])).exitCode).toBe(0);
    const added = await runCli(fixture, ["work", "add", "inspect", "--kind", "idea"]);
    const id = idFrom(added);
    expect((await runCli(fixture, ["work", "start", id])).exitCode).toBe(0);
    const evidence = "raw: checks=missing; keep  spacing & punctuation";

    const rejected = await runCli(fixture, [
      "work",
      "done",
      id,
      "--claim",
      "checks pass",
      "--evidence",
      evidence,
    ]);
    const completed = await runCli(fixture, [
      "work",
      "done",
      id,
      "--evidence",
      evidence,
    ]);
    const shown = await runCli(fixture, ["work", "show", id]);

    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stderr).toContain("unknown flag");
    expect(rejected.stderr).toContain("--claim");
    expect(completed.exitCode).toBe(0);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain(evidence);
  });
});

test("427 work done and show round-trip an optional candidate into the completion event", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(
      await runCli(fixture, ["work", "add", "candidate completion", "--kind", "idea"]),
    );
    expect((await runCli(fixture, ["work", "start", work])).exitCode).toBe(0);
    const candidate = "tree digest: sha256:def456";

    const completed = await runCli(fixture, [
      "work",
      "done",
      work,
      "--evidence",
      "source: candidate round-trip",
      "--candidate",
      candidate,
    ]);
    expect(completed.exitCode).toBe(0);

    const shown = await runCli(fixture, ["work", "show", work]);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain(`candidate: ${candidate}`);

    expect(workEvents(fixture, work)).toContain(`\"candidate\":\"${candidate}\"`);
  });
});

test("--atomic-reason is an unknown flag and a stored atomic reason still shows (d880)", async () => {
  await withFixture(async (fixture) => {
    for (const verb of [["work", "add", "late"], ["work", "start", "w1"], ["work", "done", "w1", "--evidence", "x"]]) {
      const refused = await runCli(fixture, [...verb, "--atomic-reason", "one edit"]);
      expect(JSON.parse(refused.stderr).error.code).toBe("UNKNOWN_FLAG");
    }
    const id = idFrom(await runCli(fixture, ["work", "add", "old card"]));
    const database = new Database(join(fixture.repo, ".maestro", "maestro.db"));
    database.query("UPDATE work SET atomic_reason = 'one edit' WHERE id = ?").run(id);
    database.close();
    expect((await runCli(fixture, ["work", "show", id])).stdout).toContain("atomic reason: one edit");
    const json = await runCli(fixture, ["work", "show", id, "--json"]);
    expect(JSON.parse(json.stdout).data.work.atomicReason).toBe("one edit");
  });
});

test("633 work list names the blocker of blocked work and clears it after its blocker completes", async () => {
  await withFixture(async (fixture) => {
    const first = idFrom(await runCli(fixture, ["work", "add", "first", "--kind", "idea"]));
    const second = idFrom(
      await runCli(fixture, ["work", "add", "second", "--kind", "idea", "--blocked-by", first]),
    );
    type Listed = { blockedBy: Array<{ id: string; state: string }>; gate: unknown; id: string };
    const listed = async (): Promise<Map<string, Listed>> => {
      const result = await runCli(fixture, ["work", "list", "--json"]);
      expect(result.exitCode).toBe(0);
      const works = (JSON.parse(result.stdout).data as { works: Listed[] }).works;
      return new Map(works.map((work) => [work.id, work]));
    };

    const before = await listed();
    expect(before.get(first)).toEqual(expect.objectContaining({ blockedBy: [], gate: null }));
    expect(before.get(second)?.blockedBy).toEqual([{ id: first, state: "open" }]);
    const refused = await runCli(fixture, ["work", "start", second]);
    expect((JSON.parse(refused.stderr) as { error: { command: string; message: string } }).error)
      .toEqual(expect.objectContaining({
        command: `maestro work start ${first}`,
        message:
          `${second} is blocked by unresolved work: ${first} [open]; ` +
          `run: maestro work start ${first}`,
      }));

    expect((await runCli(fixture, ["work", "start", first])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "done", first, "--evidence", "finished"])).exitCode).toBe(0);
    const after = await listed();
    expect(after.get(second)).toEqual(expect.objectContaining({ blockedBy: [], gate: null }));
  });
});

test("67 work list separates startable work from policy-breakdown gated work", async () => {
  await withFixture(async (fixture) => {
    const gated = idFrom(
      await runCli(fixture, ["work", "add", "gated root", "--kind", "feature"]),
    );
    const startable = idFrom(
      await runCli(fixture, ["work", "add", "startable idea", "--kind", "idea"]),
    );
    type Listed = { gate: { command: string | null; origin: string; reason: string } | null; id: string };
    const gateOf = async (id: string): Promise<Listed["gate"] | undefined> => {
      const json = await runCli(fixture, ["work", "list", "--json"]);
      expect(json.exitCode).toBe(0);
      return (JSON.parse(json.stdout).data as { works: Listed[] }).works
        .find((work) => work.id === id)?.gate;
    };

    expect(await gateOf(startable)).toBeNull();
    expect(await gateOf(gated)).toBeNull();

    const child = idFrom(
      await runCli(fixture, [
        "work",
        "add",
        "gated child",
        "--kind",
        "task",
        "--parent",
        gated,
      ]),
    );
    // With an OPEN child the parent is gated (open-children predicate).
    expect(await gateOf(gated)).not.toBeNull();

    expect((await runCli(fixture, ["work", "start", child])).exitCode).toBe(0);
    expect(
      (await runCli(fixture, ["work", "done", child, "--evidence", "child done"])).exitCode,
    ).toBe(0);

    expect(await gateOf(gated)).toBeNull();
    expect((await runCli(fixture, ["work", "start", gated])).exitCode).toBe(0);
  });
});

test("11 a second session may start an active card again, release and reclaim are gone, and an active card never expires", async () => {
  await withFixture(async (fixture) => {
    const host = Bun.spawn(["sleep", "30"]);
    try {
      const id = idFrom(await runCli(fixture, ["work", "add", "shared", "--kind", "idea"]));
      const first = { MAESTRO_SESSION_ID: "session-a", MAESTRO_SESSION_PID: String(host.pid) };
      const second = { MAESTRO_SESSION_ID: "session-b", MAESTRO_SESSION_PID: String(process.pid) };
      const started = await runCli(fixture, ["work", "start", id], first);
      expect(started.exitCode).toBe(0);
      expect(started.stdout).toBe(`${id} started\nclose: maestro work done ${id} --check "<command>"\n`);
      const stamp = () => {
        const stored = new Database(join(fixture.repo, ".maestro", "maestro.db"), { readonly: true });
        try {
          return stored.query<{ updated_at: string }, [string]>("SELECT updated_at FROM work WHERE id = ?").get(id)?.updated_at;
        } finally {
          stored.close();
        }
      };
      const startedAt = stamp();
      const again = await runCli(fixture, ["work", "start", id], second);
      expect(again.exitCode).toBe(0);
      expect(again.stdout).toBe(started.stdout);
      expect(stamp()).toBe(startedAt);
      for (const verb of ["release", "reclaim"]) {
        expect((await runCli(fixture, ["work", verb, id, "--reason", "check"], second)).exitCode).toBe(2);
      }

      host.kill();
      await host.exited;
      const shown = await runCli(fixture, ["work", "show", id], second);
      expect(shown.stdout).toStartWith(`${id} [active] shared\nkind: idea\n`);
      expect(shown.stdout).not.toContain("held by");
      const database = new Database(join(fixture.repo, ".maestro", "maestro.db"), { readonly: true });
      try {
        expect(database.query("SELECT state, held_by FROM work WHERE id = ?").get(id)).toEqual({ state: "active", held_by: null });
        const payloads = database
          .query<{ payload: string }, [string]>("SELECT payload FROM event_log WHERE type = 'work.start' AND entity_id = ? ORDER BY id")
          .all(id)
          .map((row) => JSON.parse(row.payload));
        expect(payloads).toEqual([{}]);
      } finally {
        database.close();
      }
    } finally {
      host.kill();
    }
  });
});

test("12 write verbs append events and the store rejects mutation of prior log rows", async () => {
  await withFixture(async (fixture) => {
    const added = await runCli(fixture, ["work", "add", "logged", "--kind", "idea"]);
    expect(added.exitCode).toBe(0);

    const { Store } = await import("../src/kernel/store.ts");
    const store = new Store(join(fixture.repo, ".maestro", "maestro.db"));
    try {
      const count = store.database
        .query<{ count: number }, []>("SELECT count(*) AS count FROM event_log")
        .get()?.count;
      expect(count).toBeGreaterThan(0);
      expect(() => store.database.run("UPDATE event_log SET type = 'changed'")).toThrow();
      expect(() => store.database.run("DELETE FROM event_log")).toThrow();
    } finally {
      store.close();
    }
  });
});

test("294 INSERT OR REPLACE cannot rewrite an existing event log row", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["work", "add", "append-only replacement", "--kind", "idea"])).exitCode)
      .toBe(0);
    const { Store } = await import("../src/kernel/store.ts");
    const store = new Store(join(fixture.repo, ".maestro", "maestro.db"));
    try {
      const original = store.database
        .query<Record<string, unknown> & { id: number }, []>("SELECT * FROM event_log ORDER BY id LIMIT 1")
        .get();
      expect(original).not.toBeNull();
      if (!original) throw new Error("missing original event log row");
      expect(() =>
        store.database
          .query(
            `INSERT OR REPLACE INTO event_log
              (id, type, entity_type, entity_id, session_id, payload, created_at)
             VALUES (?, 'rewritten', NULL, NULL, NULL, '{}', ?)`,
          )
          .run(original?.id, new Date().toISOString())
      ).toThrow("event log is append-only");
      expect(
        store.database
          .query<Record<string, unknown>, [number]>("SELECT * FROM event_log WHERE id = ?")
          .get(original?.id),
      ).toEqual(original);
    } finally {
      store.close();
    }
  });
});

test("22 paired claims and proofs complete work and are recorded in evidence", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "paired proof", "--kind", "idea"]));
    expect((await runCli(fixture, ["work", "start", id])).exitCode).toBe(0);

    const completed = await runCli(fixture, [
      "work",
      "done",
      id,
      "--claim",
      "tests pass",
      "--proof",
      "bun test: 1 pass",
    ]);
    const shown = await runCli(fixture, ["work", "show", id]);

    expect(completed.exitCode).toBe(0);
    expect(shown.stdout).toContain("tests pass");
    expect(shown.stdout).toContain("bun test: 1 pass");
  });
});

test("23 policy-proof blocks completion without evidence or claims", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "empty completion", "--kind", "idea"]));
    expect((await runCli(fixture, ["work", "start", id])).exitCode).toBe(0);

    const completed = await runCli(fixture, ["work", "done", id]);

    expect(completed.exitCode).not.toBe(0);
    expect(completed.stderr).toContain("policy-proof");
  });
});

test("24 unexpected positionals fail with UNKNOWN_ARGUMENT naming the token", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "strict arguments", "--kind", "idea"]));
    expect((await runCli(fixture, ["work", "start", id])).exitCode).toBe(0);

    const completed = await runCli(fixture, [
      "work",
      "done",
      id,
      "discarded text",
      "--evidence",
      "real evidence",
    ]);
    expect(completed.exitCode).not.toBe(0);
    const error = JSON.parse(completed.stderr.trim());
    expect(error.error.code).toBe("UNKNOWN_ARGUMENT");
    expect(error.error.message).toContain("discarded text");

    const drafted = await runCli(fixture, [
      "decision",
      "draft",
      "kept decision text",
      "discarded decision text",
    ]);
    expect(drafted.exitCode).not.toBe(0);
    const draftError = JSON.parse(drafted.stderr.trim());
    expect(draftError.error.code).toBe("UNKNOWN_ARGUMENT");
    expect(draftError.error.message).toContain("discarded decision text");

    const emptyCreate = await runCli(fixture, [
      "decision",
      "draft",
      "kept empty decision text",
      "",
    ]);
    expect(emptyCreate.exitCode).not.toBe(0);
    const emptyCreateError = JSON.parse(emptyCreate.stderr.trim());
    expect(emptyCreateError.error.code).toBe("UNKNOWN_ARGUMENT");
    expect(emptyCreateError.error.argument).toBe("");

    const editable = idFrom(await runCli(fixture, ["decision", "draft", "editable decision"]));
    const emptyEdit = await runCli(fixture, ["decision", "draft", editable, ""]);
    expect(emptyEdit.exitCode).not.toBe(0);
    const emptyEditError = JSON.parse(emptyEdit.stderr.trim());
    expect(emptyEditError.error.code).toBe("MISSING_ARGUMENT");
  });
});

test("30 proof blocks name concrete unblocking commands", async () => {
  await withFixture(async (fixture) => {
    const proofWork = idFrom(
      await runCli(fixture, ["work", "add", "needs proof", "--kind", "idea"]),
    );
    expect((await runCli(fixture, ["work", "start", proofWork])).exitCode).toBe(0);
    const proof = await runCli(fixture, [
      "work",
      "done",
      proofWork,
      "--claim",
      "tests pass",
    ]);

    expect(proof.exitCode).not.toBe(0);
    expect(proof.stderr).toContain("work done");
    expect(proof.stderr).toContain(proofWork);
    expect(proof.stderr).toContain("--proof");
  });
});

test("work start returns the card's acceptance, newest locked decisions, open children, checkpoint next and close command under 1,200 bytes, in UTF-8 bytes for non-ASCII text (d923)", async () => {
  await withFixture(async (fixture) => {
    const long = (label: string) => `${label} ${"word ".repeat(200)}\nsecond line`;
    const card = idFrom(await runCli(fixture, ["work", "add", "context card", "--kind", "idea", "--acceptance", `accept ${"Tiếng Việt chấp nhận ".repeat(40)}`]));
    for (let index = 1; index <= 10; index += 1) {
      expect((await runCli(fixture, ["decision", "add", long(`ruling ${index}`), "--work", card])).exitCode).toBe(0);
    }
    expect((await runCli(fixture, ["decision", "draft", "a draft ruling", "--work", card])).exitCode).toBe(0);
    expect((await runCli(fixture, ["decision", "add", `replacement ${"決定する".repeat(100)}`, "--work", card, "--supersedes", "d10"])).exitCode).toBe(0);
    const withdrawn = idFrom(await runCli(fixture, ["decision", "draft", "a withdrawn ruling", "--work", card]));
    expect((await runCli(fixture, ["decision", "withdraw", withdrawn, "--reason", "dropped"])).exitCode).toBe(0);
    const children: string[] = [];
    for (let index = 1; index <= 14; index += 1) {
      children.push(idFrom(await runCli(fixture, ["work", "add", `child ${index}`, "--kind", "idea", "--parent", card])));
    }
    expect((await runCli(fixture, ["work", "done", children[0] as string, "--evidence", "done"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "cancel", children[1] as string, "--reason", "dropped"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "start", children[2] as string])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "note", card, "checkpoint:\nstate: old\nnext: an older step"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "note", card, `checkpoint:\nstate: mid\nnext: ${"🙂".repeat(200)}\navoid: none`])).exitCode).toBe(0);

    const started = await runCli(fixture, ["work", "start", card]);
    expect(started.exitCode).toBe(0);
    const lines = started.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe(`${card} started`);
    for (const line of lines.slice(1)) {
      expect(line).toMatch(/^(accept:|decision |decisions:|open children:|next:|close:)/);
    }
    expect(lines[1]).toStartWith("accept: accept Tiếng Việt");
    expect(lines.filter((line) => line.startsWith("decision ")).map((line) => line.split(":")[0])).toEqual([
      "decision d12",
      "decision d9",
      "decision d8",
    ]);
    expect(lines[2]).toStartWith("decision d12: replacement 決定する");
    expect(lines).toContain(`decisions: +7 more; maestro decision list --work ${card}`);
    const childLine = lines.find((line) => line.startsWith("open children:")) ?? "";
    expect(childLine).toStartWith(`open children: ${children.slice(2, 12).join(", ")}, +2 more`);
    expect(lines.find((line) => line.startsWith("next:"))).toStartWith("next: 🙂🙂");
    expect(lines.at(-1)).toBe(`close: maestro work done ${card} --check "<command>"`);
    for (const [prefix, cap] of [["accept: ", 160], ["decision d12: ", 140], ["decision d9: ", 140], ["next: ", 160]] as const) {
      const line = lines.find((candidate) => candidate.startsWith(prefix)) ?? "";
      expect(line).toEndWith("…");
      expect(Buffer.byteLength(line.slice(prefix.length))).toBeLessThanOrEqual(cap);
    }
    expect(started.stdout).not.toContain("\uFFFD");
    expect(Buffer.byteLength(started.stdout)).toBeLessThan(1200);
  });
});

test("work start on a card with nothing linked adds only the close line, and that command closes the card (d923)", async () => {
  await withFixture(async (fixture) => {
    const gated = idFrom(await runCli(fixture, ["work", "add", "bare", "--kind", "idea"]));
    const started = await runCli(fixture, ["work", "start", gated]);
    expect(started.stdout).toBe(`${gated} started\nclose: maestro work done ${gated} --check "<command>"\n`);
    expect((await runCli(fixture, ["work", "done", gated, "--check", "true"])).exitCode).toBe(0);

    expect((await runCli(fixture, ["plugin", "disable", "policy-proof"])).exitCode).toBe(0);
    const open = idFrom(await runCli(fixture, ["work", "add", "bare too", "--kind", "idea"]));
    const ungated = await runCli(fixture, ["work", "start", open]);
    expect(ungated.stdout).toBe(`${open} started\nclose: maestro work done ${open}\n`);
    expect((await runCli(fixture, ["work", "done", open])).exitCode).toBe(0);
  });
});

test("work add --start creates the card and starts it in one command (d919)", async () => {
  await withFixture(async (fixture) => {
    const session = { MAESTRO_SESSION_ID: "starter", MAESTRO_SESSION_PID: String(process.pid) };
    const added = await runCli(fixture, ["work", "add", "one step", "--start"], session);
    expect(added.exitCode).toBe(0);
    expect(added.stdout).toBe("w1 added: one step\nw1 started\n");
    const shown = (await runCli(fixture, ["work", "show", "w1"])).stdout;
    expect(shown).toStartWith("w1 [active] one step\nkind: task\n");
    expect(shown).not.toContain("held by");
    expect(workEvents(fixture, "w1").split("\n").map((line) => line.split(" ")[1])).toEqual(["work.add", "work.start"]);
    const again = await runCli(fixture, ["work", "start", "w1"], { MAESTRO_SESSION_ID: "other", MAESTRO_SESSION_PID: String(process.pid) });
    expect(again.exitCode).toBe(0);
    expect(again.stdout).toBe('w1 started\nclose: maestro work done w1 --check "<command>"\n');

    const plain = await runCli(fixture, ["work", "add", "unstarted"]);
    expect(plain.stdout).toBe("w2 added: unstarted\n");
    expect((await runCli(fixture, ["work", "show", "w2"])).stdout).toContain("w2 [open] unstarted");
  });
});

test("work add --start refuses like work start and leaves no card behind (d919)", async () => {
  await withFixture(async (fixture) => {
    const blocker = idFrom(await runCli(fixture, ["work", "add", "first"]));
    const blocked = await runCli(fixture, ["work", "add", "second", "--blocked-by", blocker, "--start"]);
    expect(JSON.parse(blocked.stderr).error.code).toBe("BLOCKED");
    const listed = JSON.parse((await runCli(fixture, ["work", "list", "--all", "--json"])).stdout);
    expect(listed.data.works.map((work: { id: string }) => work.id)).toEqual([blocker]);
  });
});

function doneRow(fixture: Fixture, id: string): { events: Array<{ payload: string; type: string }>; row: { held_by: string | null; state: string } | null } {
  const database = new Database(join(fixture.repo, ".maestro", "maestro.db"), { readonly: true });
  try {
    return {
      events: database.query<{ payload: string; type: string }, [string]>("SELECT payload, type FROM event_log WHERE entity_id = ? ORDER BY id").all(id),
      row: database.query<{ held_by: string | null; state: string }, [string]>("SELECT held_by, state FROM work WHERE id = ?").get(id),
    };
  } finally {
    database.close();
  }
}

test("540 work done closes an open card in one command and writes no start (w548/d720)", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(await runCli(fixture, ["work", "add", "relay card"]));
    const done = await runCli(fixture, ["work", "done", work, "--claim", "relayed: reported done", "--proof", "source: report"], {
      MAESTRO_SESSION_ID: "relay-session",
      MAESTRO_SESSION_PID: String(process.pid),
    });
    expect(done.exitCode).toBe(0);
    expect(done.stdout).toStartWith(`${work} done`);
    const { events, row } = doneRow(fixture, work);
    expect(row).toEqual({ held_by: null, state: "done" });
    expect(events.map((event) => event.type)).toEqual(["work.add", "work.done"]);
    expect(JSON.parse(events[1]?.payload ?? "{}")).not.toHaveProperty("claimedOnDone");
  });
});

test("541 work done closes a card another session started (w548/d720)", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(await runCli(fixture, ["work", "add", "started card"]));
    expect((await runCli(fixture, ["work", "start", work], { MAESTRO_SESSION_ID: "first", MAESTRO_SESSION_PID: String(process.pid) })).exitCode).toBe(0);
    const closed = await runCli(fixture, ["work", "done", work, "--claim", "finished it", "--proof", "source: test"], {
      MAESTRO_SESSION_ID: "second",
      MAESTRO_SESSION_PID: String(process.pid),
    });
    expect(closed.exitCode).toBe(0);
    expect(closed.stdout).toStartWith(`${work} done`);
    expect(doneRow(fixture, work).row).toEqual({ held_by: null, state: "done" });
  });
});

test("542 work done answers to blockers on an open card (w548/d720)", async () => {
  await withFixture(async (fixture) => {
    const blocker = idFrom(await runCli(fixture, ["work", "add", "blocker"]));
    const blocked = idFrom(await runCli(fixture, ["work", "add", "blocked card", "--blocked-by", blocker]));
    const done = await runCli(fixture, ["work", "done", blocked, "--claim", "skipped ahead", "--proof", "source: none"]);
    expect(done.exitCode).not.toBe(0);
    expect(done.stderr).toContain("BLOCKED");
    expect(done.stderr).toContain(blocker);
    expect(doneRow(fixture, blocked).row).toEqual({ held_by: null, state: "open" });
  });
});

test("cards v0.127 left active with a dead holder start without a write, list, close and cancel", async () => {
  await withFixture(async (fixture) => {
    const closed = idFrom(await runCli(fixture, ["work", "add", "left active"]));
    const cancelled = idFrom(await runCli(fixture, ["work", "add", "left active too"]));
    const seeded = new Database(join(fixture.repo, ".maestro", "maestro.db"));
    seeded
      .query("UPDATE work SET state = 'active', held_by = 'dead-holder' WHERE id IN (?, ?)")
      .run(closed, cancelled);
    seeded.close();

    const started = await runCli(fixture, ["work", "start", closed]);
    expect(started.exitCode).toBe(0);
    expect(started.stdout).toBe(`${closed} started\nclose: maestro work done ${closed} --check "<command>"\n`);
    const listed = await runCli(fixture, ["work", "list"]);
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toContain(`${closed} [active] left active`);
    expect(listed.stdout).toContain(`${cancelled} [active] left active too`);
    expect(listed.stdout).not.toContain("dead-holder");

    const done = await runCli(fixture, ["work", "done", closed, "--claim", "finished the old card", "--proof", "source: test"]);
    expect(done.exitCode).toBe(0);
    expect(done.stdout).toStartWith(`${closed} done`);
    const closedRow = doneRow(fixture, closed);
    expect(closedRow.row).toEqual({ held_by: "dead-holder", state: "done" });
    expect(closedRow.events.map((event) => event.type)).toEqual(["work.add", "work.done"]);

    const cancel = await runCli(fixture, ["work", "cancel", cancelled, "--reason", "left by v0.127"]);
    expect(cancel.exitCode).toBe(0);
    const shown = JSON.parse((await runCli(fixture, ["work", "show", cancelled, "--json"])).stdout) as {
      data: { work: { state: string } };
    };
    expect(shown.data.work.state).toBe("cancelled");
  });
});

async function cleanGitRepository(fixture: Fixture): Promise<string> {
  await initializeGitRepository(fixture.repo);
  await writeFile(join(fixture.repo, ".gitignore"), ".maestro/\n");
  for (const command of [
    ["git", "add", ".gitignore"],
    ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-m", "ignore"],
  ]) expect((await runTool(command, fixture.repo)).exitCode).toBe(0);
  return (await runTool(["git", "rev-parse", "HEAD"], fixture.repo)).stdout.trim();
}

type ShownProof = { clean?: boolean | null; command?: string; commit?: string | null; durationMs?: number; exitCode?: number; kind: string };

async function shownProof(fixture: Fixture, id: string): Promise<ShownProof> {
  return JSON.parse((await runCli(fixture, ["work", "show", id, "--json"])).stdout).data.proof;
}

test("work done --check runs the command in the repository root and records it; --json stays one envelope (d883)", async () => {
  await withFixture(async (fixture) => {
    const head = await cleanGitRepository(fixture);
    const id = idFrom(await runCli(fixture, ["work", "add", "checked"]));
    const done = await runCli(fixture, ["work", "done", id, "--check", "echo check-output; pwd -P", "--json"]);
    expect(done.exitCode).toBe(0);
    expect(done.stderr).toContain(`check-output\n${realpathSync(fixture.repo)}\n`);
    const envelope = JSON.parse(done.stdout);
    expect(envelope.data.work.state).toBe("done");
    const proof = await shownProof(fixture, id);
    expect(proof).toEqual({
      kind: "check",
      command: "echo check-output; pwd -P",
      exitCode: 0,
      durationMs: expect.any(Number),
      commit: head,
      clean: true,
    });
    const shown = (await runCli(fixture, ["work", "show", id])).stdout;
    expect(shown).toContain("proof kind: check\ncheck: echo check-output; pwd -P (exit 0, ");
    expect(shown).toContain(`commit ${head}, clean tree)`);
  });
});

test("work done --check records a failing check on a dirty tree and still closes the card (d883)", async () => {
  await withFixture(async (fixture) => {
    await cleanGitRepository(fixture);
    await writeFile(join(fixture.repo, "scratch.txt"), "dirty\n");
    const id = idFrom(await runCli(fixture, ["work", "add", "failing"]));
    const done = await runCli(fixture, ["work", "done", id, "--check", "exit 3"]);
    expect(done.exitCode).toBe(0);
    expect(done.stdout).toContain(`${id} done`);
    expect(done.stdout).toContain("check failed: exit 3 exited 3");
    expect(await shownProof(fixture, id)).toEqual(expect.objectContaining({ kind: "check", exitCode: 3, clean: false }));
    expect((await runCli(fixture, ["work", "show", id])).stdout).toContain(`${id} [done] failing`);
  });
});

test("work done with text only is stamped as text, and a refused close never runs the check (d883)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "texted"]));
    expect((await runCli(fixture, ["work", "done", id, "--evidence", "read it"])).exitCode).toBe(0);
    expect(await shownProof(fixture, id)).toEqual({ kind: "text" });
    expect((await runCli(fixture, ["work", "show", id])).stdout).toContain("proof kind: text");

    const parent = idFrom(await runCli(fixture, ["work", "add", "parent", "--kind", "feature"]));
    await runCli(fixture, ["work", "add", "child", "--parent", parent]);
    const refused = await runCli(fixture, ["work", "done", parent, "--check", "touch ran"]);
    expect(JSON.parse(refused.stderr).error.origin).toBe("policy-breakdown");
    expect(await Bun.file(join(fixture.repo, "ran")).exists()).toBe(false);
  });
});

test("work done --check runs outside the store write lock, so the check may write the store itself (d883)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "self noting"]));
    const note = `${process.execPath} ${join(import.meta.dir, "..", "bin", "maestro.ts")} work note ${id} inner`;
    expect((await runCli(fixture, ["work", "done", id, "--check", note])).exitCode).toBe(0);
    expect(await shownProof(fixture, id)).toEqual(expect.objectContaining({ exitCode: 0 }));
    expect((await runCli(fixture, ["work", "show", id])).stdout).toContain("note: inner");
    const killed = idFrom(await runCli(fixture, ["work", "add", "killed"]));
    await runCli(fixture, ["work", "done", killed, "--check", "kill -9 $$"]);
    expect(await shownProof(fixture, killed)).toEqual(expect.objectContaining({ exitCode: 137 }));
  });
});

test("a check-only close writes its command, on one line capped at 160 bytes, and exit code into the evidence, so search and handoff find the card", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const command = "printf u19-probe";
    const checked = idFrom(await runCli(fixture, ["work", "add", "checked only"]));
    const open = idFrom(await runCli(fixture, ["work", "add", "still open"]));
    expect((await runCli(fixture, ["work", "done", checked, "--check", command])).exitCode).toBe(0);
    const shown = JSON.parse((await runCli(fixture, ["work", "show", checked, "--json"])).stdout).data;
    expect(shown.work.evidence).toBe(`check: ${command} exited 0`);

    const found = (await runCli(fixture, ["search", command, "--local"])).stdout;
    expect(found).toContain(`${checked} (task, done): checked only — checked only check: ${command} exited 0`);

    expect((await runCli(fixture, ["bundle", "open", "check-evidence", "--work", checked, "--work", open])).exitCode).toBe(0);
    expect((await runCli(fixture, ["handoff", "check-evidence"])).exitCode).toBe(0);
    const notes = await Bun.file(join(fixture.repo, ".maestro", "bundle", "check-evidence", "NOTES.md")).text();
    expect(notes).toContain(`  evidence: check: ${command} exited 0`);

    const failing = idFrom(await runCli(fixture, ["work", "add", "failing check"]));
    expect((await runCli(fixture, ["work", "done", failing, "--check", "exit 3"])).exitCode).toBe(0);
    expect(JSON.parse((await runCli(fixture, ["work", "show", failing, "--json"])).stdout).data.work.evidence).toBe("check: exit 3 exited 3");

    const long = `true\n\ttrue # ${"é".repeat(200)}`;
    const capped = idFrom(await runCli(fixture, ["work", "add", "long check"]));
    expect((await runCli(fixture, ["work", "done", capped, "--check", long])).exitCode).toBe(0);
    const evidence = JSON.parse((await runCli(fixture, ["work", "show", capped, "--json"])).stdout).data.work.evidence as string;
    expect(evidence).toStartWith("check: true true # éé");
    expect(evidence).toEndWith("… exited 0");
    expect(evidence).not.toContain("\n");
    expect(Buffer.byteLength(evidence.slice("check: ".length, -" exited 0".length))).toBeLessThanOrEqual(160);
    expect((await runCli(fixture, ["work", "show", capped])).stdout).toContain(`check: ${long} (exit 0, `);

    const both = idFrom(await runCli(fixture, ["work", "add", "check and text"]));
    expect((await runCli(fixture, ["work", "done", both, "--check", "true", "--evidence", "read the diff"])).exitCode).toBe(0);
    expect(JSON.parse((await runCli(fixture, ["work", "show", both, "--json"])).stdout).data.work.evidence).toBe("read the diff");
  });
});

test("work done --check outside a git repository records no commit and no tree state (d883)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "loose"]));
    expect((await runCli(fixture, ["work", "done", id, "--check", "true"])).exitCode).toBe(0);
    expect(await shownProof(fixture, id)).toEqual(expect.objectContaining({ kind: "check", exitCode: 0, commit: null, clean: null }));
  });
});
