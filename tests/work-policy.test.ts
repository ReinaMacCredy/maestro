import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { idFrom, initializeGitRepository, runCli, runTool, withFixture, type Fixture } from "./helpers.ts";

test("631 disabling policy-proof keeps core proof completing verbatim, and a bare work done then closes", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["plugin", "disable", "policy-proof"])).exitCode).toBe(0);
    const added = await runCli(fixture, ["work", "add", "inspect"]);
    const id = idFrom(added);
    const proof = "raw: checks=missing; keep  spacing & punctuation";

    const completed = await runCli(fixture, [
      "work",
      "done",
      id,
      "--proof",
      proof,
    ]);
    const shown = await runCli(fixture, ["work", "show", id]);

    expect(completed.exitCode).toBe(0);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain(proof);

    const bare = idFrom(await runCli(fixture, ["work", "add", "bare"]));
    expect((await runCli(fixture, ["work", "done", bare])).exitCode).toBe(0);
  });
});

test("--atomic-reason is an unknown flag (d880)", async () => {
  await withFixture(async (fixture) => {
    for (const verb of [["work", "add", "late"], ["work", "done", "w1", "--proof", "x"]]) {
      const refused = await runCli(fixture, [...verb, "--atomic-reason", "one edit"]);
      expect(JSON.parse(refused.stderr).error.code).toBe("UNKNOWN_FLAG");
    }
  });
});

test("67 work list separates workable work from policy-breakdown gated work", async () => {
  await withFixture(async (fixture) => {
    const gated = idFrom(
      await runCli(fixture, ["work", "add", "gated root"]),
    );
    const startable = idFrom(
      await runCli(fixture, ["work", "add", "startable idea"]),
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
        "--parent",
        gated,
      ]),
    );
    // With an OPEN child the parent is gated (open-children predicate).
    expect(await gateOf(gated)).not.toBeNull();

    expect(
      (await runCli(fixture, ["work", "done", child, "--proof", "child done"])).exitCode,
    ).toBe(0);

    expect(await gateOf(gated)).toBeNull();
    expect((await runCli(fixture, ["work", "done", gated, "--proof", "children done"])).exitCode).toBe(0);
  });
});

test("11 release and reclaim are gone", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "shared"]));
    for (const verb of ["release", "reclaim"]) {
      expect((await runCli(fixture, ["work", verb, id, "--reason", "check"])).exitCode).toBe(2);
    }
  });
});

test("12 write verbs append events and the store rejects mutation of prior log rows", async () => {
  await withFixture(async (fixture) => {
    const added = await runCli(fixture, ["work", "add", "logged"]);
    expect(added.exitCode).toBe(0);

    const { Store } = await import("../src/kernel/store.ts");
    const store = new Store(join(fixture.repo, ".maestro", "store.db"));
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
    expect((await runCli(fixture, ["work", "add", "append-only replacement"])).exitCode)
      .toBe(0);
    const { Store } = await import("../src/kernel/store.ts");
    const store = new Store(join(fixture.repo, ".maestro", "store.db"));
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

test("22 a proof completes work and is recorded", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "paired proof"]));

    const completed = await runCli(fixture, [
      "work",
      "done",
      id,
      "--proof",
      "tests pass: bun test: 1 pass",
    ]);
    const shown = await runCli(fixture, ["work", "show", id]);

    expect(completed.exitCode).toBe(0);
    expect(shown.stdout).toContain("tests pass");
    expect(shown.stdout).toContain("bun test: 1 pass");
  });
});

test("23 policy-proof blocks completion without a check or proof", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "empty completion"]));

    const completed = await runCli(fixture, ["work", "done", id]);

    expect(completed.exitCode).not.toBe(0);
    expect(completed.stderr).toContain("policy-proof");
  });
});

test("24 unexpected positionals fail with UNKNOWN_ARGUMENT naming the token", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "strict arguments"]));

    const completed = await runCli(fixture, [
      "work",
      "done",
      id,
      "discarded text",
      "--proof",
      "real proof",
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
      await runCli(fixture, ["work", "add", "needs proof"]),
    );
    const proof = await runCli(fixture, [
      "work",
      "done",
      proofWork,
    ]);

    expect(proof.exitCode).not.toBe(0);
    expect(proof.stderr).toContain("work done");
    expect(proof.stderr).toContain(proofWork);
    expect(proof.stderr).toContain("--proof");
  });
});

test("a work item with nothing linked closes with the command its show prints (d923)", async () => {
  await withFixture(async (fixture) => {
    const gated = idFrom(await runCli(fixture, ["work", "add", "bare"]));
    expect((await runCli(fixture, ["work", "show", gated])).stdout).toContain(`maestro work done ${gated} --check "<command>"`);
    expect((await runCli(fixture, ["work", "done", gated, "--check", "true"])).exitCode).toBe(0);
  });
});

test("work add creates an open work item (d919)", async () => {
  await withFixture(async (fixture) => {
    const plain = await runCli(fixture, ["work", "add", "unstarted"]);
    expect(plain.stdout).toBe("w1 added: unstarted\n");
    expect((await runCli(fixture, ["work", "show", "w1"])).stdout).toContain("w1 [open] unstarted");
  });
});

function doneRow(fixture: Fixture, id: string): { events: Array<{ payload: string; type: string }>; row: { state: string } | null } {
  const database = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
  try {
    return {
      events: database.query<{ payload: string; type: string }, [string]>("SELECT payload, type FROM event_log WHERE entity_id = ? ORDER BY id").all(id),
      row: database.query<{ state: string }, [string]>("SELECT state FROM work WHERE id = ?").get(id),
    };
  } finally {
    database.close();
  }
}

test("540 work done closes an open work item in one command and writes no start (w548/d720)", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(await runCli(fixture, ["work", "add", "relay card"]));
    const done = await runCli(fixture, ["work", "done", work, "--proof", "relayed: reported done: source: report"], {
      MAESTRO_SESSION_ID: "relay-session",
      MAESTRO_SESSION_PID: String(process.pid),
    });
    expect(done.exitCode).toBe(0);
    expect(done.stdout).toStartWith(`${work} done`);
    const { events, row } = doneRow(fixture, work);
    expect(row).toEqual({ state: "done" });
    expect(events.map((event) => event.type)).toEqual(["work.add", "work.done"]);
    expect(JSON.parse(events[1]?.payload ?? "{}")).not.toHaveProperty("claimedOnDone");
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

function recordedProof(fixture: Fixture, id: string): ShownProof | undefined {
  const done = doneRow(fixture, id).events.find((event) => event.type === "work.done");
  return done ? JSON.parse(done.payload).proof : undefined;
}

function shownWork(result: { stdout: string }): { proof: string | null; proofKind: string | null; state: string } {
  return JSON.parse(result.stdout).data.work;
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
    const expected = {
      kind: "check",
      command: "echo check-output; pwd -P",
      exitCode: 0,
      durationMs: expect.any(Number),
      commit: head,
      clean: true,
    };
    expect(envelope.data.proof).toEqual(expected);
    expect(recordedProof(fixture, id)).toEqual(expected);
    expect(shownWork(await runCli(fixture, ["work", "show", id, "--json"])).proofKind).toBe("check");
    const shown = (await runCli(fixture, ["work", "show", id])).stdout;
    expect(shown).toContain("\nchecks (run by maestro):\n  echo check-output; pwd -P (exit 0, ");
    expect(shown).toContain(`commit ${head}, clean tree)`);
  });
});

test("work done --check records a failing check on a dirty tree and leaves the work item open (d883)", async () => {
  await withFixture(async (fixture) => {
    await cleanGitRepository(fixture);
    await writeFile(join(fixture.repo, "scratch.txt"), "dirty\n");
    const id = idFrom(await runCli(fixture, ["work", "add", "failing"]));
    const done = await runCli(fixture, ["work", "done", id, "--check", "exit 3"]);
    expect(done.exitCode).toBe(1);
    const error = JSON.parse(done.stderr).error;
    expect(error.code).toBe("CHECK_FAILED");
    expect(error.check).toEqual(expect.objectContaining({ command: "exit 3", exitCode: 3, clean: false }));
    const shown = (await runCli(fixture, ["work", "show", id])).stdout;
    expect(shown).toContain(`${id} [open] failing`);
    expect(shown).toContain("  1. check: exit 3 exited 3");
  });
});

test("work done with text only is stamped as text, and a refused close never runs the check (d883)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "texted"]));
    expect((await runCli(fixture, ["work", "done", id, "--proof", "read it"])).exitCode).toBe(0);
    expect(recordedProof(fixture, id)).toEqual({ kind: "text" });
    expect(shownWork(await runCli(fixture, ["work", "show", id, "--json"]))).toEqual(
      expect.objectContaining({ proof: "read it", proofKind: "text" }),
    );
    expect((await runCli(fixture, ["work", "show", id])).stdout).toContain("proof: read it");

    const parent = idFrom(await runCli(fixture, ["work", "add", "parent"]));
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
    expect(recordedProof(fixture, id)).toEqual(expect.objectContaining({ exitCode: 0 }));
    expect((await runCli(fixture, ["work", "show", id])).stdout).toContain("note: inner");
    const killed = idFrom(await runCli(fixture, ["work", "add", "killed"]));
    const refused = await runCli(fixture, ["work", "done", killed, "--check", "kill -9 $$"]);
    expect(JSON.parse(refused.stderr).error.check).toEqual(expect.objectContaining({ exitCode: 137 }));
  });
});

test("a check-only close writes its command, on one line capped at 160 bytes, and exit code into the proof, so search finds the work item", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const command = "printf u19-probe";
    const checked = idFrom(await runCli(fixture, ["work", "add", "checked only"]));
    expect((await runCli(fixture, ["work", "done", checked, "--check", command])).exitCode).toBe(0);
    const proof = shownWork(await runCli(fixture, ["work", "show", checked, "--json"])).proof as string;
    expect(proof).toStartWith(`check: ${command} (exit 0, `);

    const found = (await runCli(fixture, ["search", command, "--local"])).stdout;
    expect(found).toContain(`${checked} (work, done): checked only — checked only check: ${command} (exit 0, `);

    const long = `true\n\ttrue # ${"é".repeat(200)}`;
    const capped = idFrom(await runCli(fixture, ["work", "add", "long check"]));
    expect((await runCli(fixture, ["work", "done", capped, "--check", long])).exitCode).toBe(0);
    const cappedProof = shownWork(await runCli(fixture, ["work", "show", capped, "--json"])).proof as string;
    expect(cappedProof).toStartWith("check: true true # éé");
    expect(cappedProof).toContain("… (exit 0, ");
    expect(cappedProof).not.toContain("\n");
    expect(Buffer.byteLength(cappedProof.slice("check: ".length, cappedProof.indexOf(" (exit 0, ")))).toBeLessThanOrEqual(160);
  });
});

test("work done --check outside a git repository records no commit and no tree state (d883)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "loose"]));
    expect((await runCli(fixture, ["work", "done", id, "--check", "true"])).exitCode).toBe(0);
    expect(recordedProof(fixture, id)).toEqual(expect.objectContaining({ kind: "check", exitCode: 0, commit: null, clean: null }));
  });
});

test("d931 a closed child that carries FAIL, recorded before verdicts were retired (d937), holds its parent until a pass verdict replaces it", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(await runCli(fixture, ["work", "add", "Parse empty input"]));
    const reviewed = idFrom(await runCli(fixture, ["work", "add", "README names the result", "--parent", parent]));
    const checked = idFrom(await runCli(fixture, ["work", "add", "parse('') returns []", "--parent", parent]));
    expect((await runCli(fixture, ["work", "done", reviewed, "--proof", "README updated"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "done", checked, "--check", "true"])).exitCode).toBe(0);
    const write = (sql: string, ...values: Array<string | number>) => {
      const store = new Database(join(fixture.repo, ".maestro", "store.db"));
      try {
        store.query(sql).run(...values);
      } finally {
        store.close();
      }
    };
    const verdict = (id: string, word: string, text: string) =>
      write("UPDATE work SET verdict = ?, verdict_text = ?, verdict_at = ? WHERE id = ?", word, text, new Date().toISOString(), id);
    write("UPDATE work SET check_exit = 2 WHERE id = ?", checked);
    verdict(reviewed, "fail", "README.md:5 says null");

    const held = async (ids: string[]) => {
      const reason = `${parent} has a closed child that carries FAIL: ${ids.join(", ")}; it stays open while one does: maestro work show ${ids[0]}`;
      const refused = await runCli(fixture, ["work", "done", parent, "--proof", "x"]);
      expect({ code: refused.exitCode, error: JSON.parse(refused.stderr).error }).toEqual({
        code: 1,
        error: {
          code: "GATE_BLOCKED",
          message: reason,
          origin: "policy-breakdown",
          blockers: ids.map((id) => ({ id, state: "done" })),
          command: `maestro work show ${ids[0]}`,
        },
      });
      return reason;
    };

    const both = await held([reviewed, checked]);
    expect((await runCli(fixture, ["work", "list"])).stdout).toBe([
      `${parent} [open] Parse empty input`,
      `  gated by policy-breakdown: ${both}`,
      "2 done (1 with a failed check, 1 by text; 1 reviewed FAIL) not shown; maestro work list --all",
    ].join("\n") + "\n");
    expect((await runCli(fixture, ["work", "show", parent])).stdout).toContain(
      "\ncloses when every child is done or cancelled and no closed child carries FAIL\n",
    );

    const late = idFrom(await runCli(fixture, ["work", "add", "late child", "--parent", parent]));
    const open = await runCli(fixture, ["work", "done", parent, "--proof", "x"]);
    expect(JSON.parse(open.stderr).error.message).toStartWith(`${parent} has open children: ${late}; `);
    expect((await runCli(fixture, ["work", "cancel", late, "--reason", "dropped"])).exitCode).toBe(0);

    verdict(reviewed, "pass", "README.md:5 says []");
    await held([checked]);
    verdict(checked, "partial", "parse.ts:2 read; the suite did not run");
    await held([checked]);
    verdict(checked, "pass", "parse.test.ts:9 passes");
    expect((await runCli(fixture, ["work", "done", parent, "--proof", "children reviewed"])).stdout).toBe(`${parent} done\n`);
  });
}, 60_000);
