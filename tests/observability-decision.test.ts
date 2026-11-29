import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { idFrom, runCli, runCliAt, withFixture } from "./helpers.ts";

test("16 search JSON binds unique work, decision, and note tokens to explicit results", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(
      await runCli(fixture, ["work", "add", "work-surface-ember"]),
    );
    const decision = idFrom(
      await runCli(fixture, ["decision", "draft", "decision-surface-cobalt"]),
    );
    expect((await runCli(fixture, ["work", "note", work, "note-surface-violet"])).exitCode)
      .toBe(0);

    for (const [token, expected] of [
      ["work-surface-ember", { id: work, kind: "work" }],
      ["decision-surface-cobalt", { id: decision, kind: "decision" }],
      ["note-surface-violet", { id: work, kind: "work" }],
    ] satisfies Array<[string, { id: string; kind: string }]>) {
      const result = await runCli(fixture, ["search", token, "--json"]);
      expect(result.exitCode).toBe(0);
      const matches = (JSON.parse(result.stdout) as {
        data: { matches: Array<{ id: string; kind: string }> };
      }).data.matches;
      expect(matches).toContainEqual(expect.objectContaining(expected));
    }
  });
});

test("d925 R1 search reads the four records: work title, acceptance and proof, notes, decisions and active memory, and no event-log text", async () => {
  await withFixture(async (fixture) => {
    const buffer = join(fixture.home, ".claude", "projects", "-Users-x", "memory");
    await mkdir(buffer, { recursive: true });
    for (const [slug, description] of [["amber-rule", "memory-surface-amber"], ["slate-rule", "memory-retracted-slate"]]) {
      await writeFile(
        join(buffer, `${slug}.md`),
        ["---", `name: ${slug}`, `description: ${description}`, "metadata:", "  type: feedback", "  modified: 2026-06-01T00:00:00.000Z", "---", "", "Body.", ""].join("\n"),
      );
    }
    const room = join(fixture.home, "maestro");
    await mkdir(room, { recursive: true });
    for (const args of [["memory", "ingest", "--from", buffer], ["memory", "retract", "slate-rule", "--reason", "fixture"]]) {
      expect({ args, code: (await runCliAt(fixture, room, args)).exitCode }).toEqual({ args, code: 0 });
    }

    const work = idFrom(await runCli(fixture, ["work", "add", "work-title-ember", "--acceptance", "work-acceptance-jade"]));
    const closed = idFrom(await runCli(fixture, ["work", "add", "closed item"]));
    const cancelled = idFrom(await runCli(fixture, ["work", "add", "cancelled item"]));
    const decision = idFrom(await runCli(fixture, ["decision", "draft", "decision-surface-cobalt"]));
    for (const args of [
      ["work", "done", closed, "--proof", "work-proof-onyx"],
      ["work", "note", work, "note-surface-violet"],
      ["work", "cancel", cancelled, "--reason", "eventlog-only-zircon"],
    ]) {
      expect({ args, code: (await runCli(fixture, args)).exitCode }).toEqual({ args, code: 0 });
    }

    const search = async (token: string) => {
      const result = await runCli(fixture, ["search", token, "--json"]);
      expect({ token, code: result.exitCode }).toEqual({ token, code: 0 });
      return (JSON.parse(result.stdout) as { data: { matches: Array<{ id: string; kind: string; store: string }> } }).data.matches
        .map(({ id, kind, store }) => ({ id, kind, store }));
    };
    expect(await search("work-title-ember")).toEqual([{ id: work, kind: "work", store: "project" }]);
    expect(await search("work-acceptance-jade")).toEqual([{ id: work, kind: "work", store: "project" }]);
    expect(await search("work-proof-onyx")).toEqual([{ id: closed, kind: "work", store: "project" }]);
    expect(await search("note-surface-violet")).toEqual([{ id: work, kind: "work", store: "project" }]);
    expect(await search("decision-surface-cobalt")).toEqual([{ id: decision, kind: "decision", store: "project" }]);
    expect(await search("memory-surface-amber")).toEqual([{ id: "m1", kind: "memory", store: "hub" }]);
    expect(await search("memory-retracted-slate")).toEqual([]);
    expect(await search("eventlog-only-zircon")).toEqual([]);

    for (const [store, surfaces] of [
      [join(fixture.repo, ".maestro", "store.db"), ["decision", "note", "work"]],
      [join(room, ".maestro", "store.db"), ["memory"]],
    ] as const) {
      const database = new Database(store, { readonly: true });
      try {
        expect(database.query<{ surface: string }, []>("SELECT DISTINCT surface FROM search_index ORDER BY surface").all().map((row) => row.surface))
          .toEqual([...surfaces]);
      } finally {
        database.close();
      }
    }
  });
});

test("19 locked decisions reject edits while superseding links and child visibility remain", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(await runCli(fixture, ["decision", "draft", "parent choice"]));
    const first = idFrom(
      await runCli(fixture, ["decision", "draft", "first child", "--parent", parent]),
    );
    const second = idFrom(
      await runCli(fixture, ["decision", "draft", "second child", "--parent", parent]),
    );
    expect((await runCli(fixture, ["decision", "lock", first])).exitCode).toBe(0);

    const edit = await runCli(fixture, ["decision", "draft", first, "changed child"]);
    const supersede = await runCli(fixture, [
      "decision",
      "draft",
      "replacement child",
      "--parent",
      parent,
      "--supersedes",
      first,
    ]);
    const listed = await runCli(fixture, ["decision", "list"]);

    expect(edit.exitCode).not.toBe(0);
    expect(edit.stderr).toContain("locked");
    expect(supersede.exitCode).toBe(0);
    expect(listed.stdout).toContain(first);
    expect(listed.stdout).toContain(second);
    expect(listed.stdout).toContain("replacement child");
  });
});

test("428 decision dissent round-trips through draft and lock, and the review date flags are refused (d892)", async () => {
  await withFixture(async (fixture) => {
    const decision = idFrom(
      await runCli(fixture, [
        "decision",
        "draft",
        "adopt the reviewable boundary",
        "--dissent",
        "prefer the narrower boundary",
      ]),
    );
    const drafted = await runCli(fixture, ["decision", "show", decision]);
    expect(drafted.exitCode).toBe(0);
    expect(drafted.stdout).toContain("dissent: prefer the narrower boundary");

    for (const argv of [
      ["decision", "draft", "a scheduled review", "--review-at", "2027-03-01"],
      ["decision", "lock", decision, "--review-at", "2027-03-01"],
    ]) {
      const refused = await runCli(fixture, argv);
      expect(refused.exitCode).toBe(2);
      expect(refused.stderr).toContain('"code":"UNKNOWN_FLAG"');
    }

    const locked = await runCli(fixture, [
      "decision",
      "lock",
      decision,
      "--dissent",
      "retain the narrower alternative as dissent",
    ]);
    expect(locked.exitCode).toBe(0);
    expect(locked.stdout).toContain("dissent: retain the narrower alternative as dissent");

    const shown = await runCli(fixture, ["decision", "show", decision]);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain("dissent: retain the narrower alternative as dissent");
  });
});

test("451 decision withdraw stores the withdrawn state and every renderer reports it", async () => {
  await withFixture(async (fixture) => {
    const decision = idFrom(
      await runCli(fixture, ["decision", "draft", "duplicate council view"]),
    );

    const withdrawn = await runCli(fixture, [
      "decision",
      "withdraw",
      decision,
      "--reason",
      "duplicate of the locked reconciliation",
    ]);
    expect(withdrawn.exitCode).toBe(0);
    expect(withdrawn.stdout).toContain(`${decision} [withdrawn] duplicate council view`);
    expect(withdrawn.stdout).toContain("withdraw reason: duplicate of the locked reconciliation");

    const shown = await runCli(fixture, ["decision", "show", decision]);
    const listed = await runCli(fixture, ["decision", "list"]);
    const listedJson = await runCli(fixture, ["decision", "list", "--json"]);
    expect(shown.stdout).toContain(`${decision} [withdrawn]`);
    expect(shown.stdout).toContain("withdraw reason: duplicate of the locked reconciliation");
    expect(listed.stdout).toContain(
      `${decision} [withdrawn] duplicate council view | withdraw reason: duplicate of the locked reconciliation`,
    );
    expect({ exitCode: listedJson.exitCode, stderr: listedJson.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });

    const listedDecision = (JSON.parse(listedJson.stdout).data.decisions as Array<{
      id: string;
      state: string;
      withdrawReason: string | null;
      withdrawnAt: string | null;
    }>).find((candidate) => candidate.id === decision);
    expect(listedDecision).toEqual(expect.objectContaining({
      state: "withdrawn",
      withdrawReason: "duplicate of the locked reconciliation",
    }));
    expect(listedDecision?.withdrawnAt).toBeString();

    const database = new Database(join(fixture.repo, ".maestro", "store.db"), {
      readonly: true,
    });
    try {
      expect(database.query<{
        state: string;
        withdraw_reason: string | null;
        withdrawn_at: string | null;
      }, [string]>(
        "SELECT state, withdraw_reason, withdrawn_at FROM decisions WHERE id = ?",
      ).get(decision)).toEqual(expect.objectContaining({
        state: "withdrawn",
        withdraw_reason: "duplicate of the locked reconciliation",
        withdrawn_at: expect.any(String),
      }));
      const event = database.query<{ payload: string }, [string]>(
        "SELECT payload FROM event_log WHERE type = 'decision.withdraw' AND entity_id = ?",
      ).get(decision);
      expect(JSON.parse(event?.payload ?? "{}")).toEqual({
        reason: "duplicate of the locked reconciliation",
      });
    } finally {
      database.close();
    }
  });
});

test("452 withdrawn decisions refuse edits, locks, supersession, and invalid withdrawal states", async () => {
  await withFixture(async (fixture) => {
    const draft = idFrom(await runCli(fixture, ["decision", "draft", "losing first view"]));
    for (const args of [
      ["decision", "withdraw", draft],
      ["decision", "withdraw", draft, "--reason", ""],
    ]) {
      const missing = await runCli(fixture, args);
      expect(missing.exitCode).not.toBe(0);
      expect(JSON.parse(missing.stderr).error).toEqual(expect.objectContaining({
        code: "MISSING_ARGUMENT",
        message: expect.stringContaining("decision withdraw requires --reason <text>; run: maestro decision withdraw"),
      }));
    }

    expect((await runCli(fixture, [
      "decision",
      "withdraw",
      draft,
      "--reason",
      "another decision won",
    ])).exitCode).toBe(0);

    const refused = [
      await runCli(fixture, ["decision", "draft", draft, "edited losing view"]),
      await runCli(fixture, ["decision", "lock", draft]),
      await runCli(fixture, [
        "decision",
        "draft",
        "replacement targeting a withdrawal",
        "--supersedes",
        draft,
      ]),
      await runCli(fixture, ["decision", "withdraw", draft, "--reason", "again"]),
    ];
    for (const result of refused) {
      expect(result.exitCode).not.toBe(0);
      expect(JSON.parse(result.stderr).error).toEqual(expect.objectContaining({
        code: "INVALID_STATE",
        message: expect.stringContaining(`${draft} is withdrawn`),
      }));
    }

    const locked = idFrom(await runCli(fixture, ["decision", "draft", "locked choice"]));
    expect((await runCli(fixture, ["decision", "lock", locked])).exitCode).toBe(0);
    const lockedWithdrawal = await runCli(fixture, [
      "decision",
      "withdraw",
      locked,
      "--reason",
      "retire it",
    ]);
    expect(JSON.parse(lockedWithdrawal.stderr).error).toEqual(expect.objectContaining({
      code: "INVALID_STATE",
      message: expect.stringContaining(
        `maestro decision add "<replacement>" --supersedes ${locked}`,
      ),
    }));

    const replacement = idFrom(await runCli(fixture, [
      "decision",
      "draft",
      "replacement choice",
      "--supersedes",
      locked,
    ]));
    expect((await runCli(fixture, ["decision", "lock", replacement])).exitCode).toBe(0);
    const supersededWithdrawal = await runCli(fixture, [
      "decision",
      "withdraw",
      locked,
      "--reason",
      "retire it again",
    ]);
    const supersededError = JSON.parse(supersededWithdrawal.stderr).error;
    expect(supersededError).toEqual(expect.objectContaining({
      code: "INVALID_STATE",
      command: `maestro decision show ${replacement}`,
      message: expect.stringContaining(`${locked} is superseded by ${replacement}`),
      supersededById: replacement,
    }));
    expect(supersededError.message).not.toContain("--supersedes");
  });
});

test("460 decision edit refuses a lost conditional update without appending an event", async () => {
  await withFixture(async (fixture) => {
    const decision = idFrom(await runCli(fixture, ["decision", "draft", "stable draft text"]));
    const path = join(fixture.repo, ".maestro", "store.db");
    const database = new Database(path);
    database.run(`
      CREATE TRIGGER ignore_decision_edit
      BEFORE UPDATE OF text ON decisions
      BEGIN
        SELECT RAISE(IGNORE);
      END
    `);
    const beforeEvents = database
      .query<{ count: number }, [string]>(
        "SELECT count(*) AS count FROM event_log WHERE type = 'decision.draft' AND entity_id = ?",
      )
      .get(decision)?.count;
    database.close();

    const edited = await runCli(fixture, ["decision", "draft", decision, "racing edit"]);
    expect(edited.exitCode).toBe(1);
    expect(edited.stderr).toContain('"code":"INVALID_STATE"');

    const stored = new Database(path, { readonly: true });
    try {
      expect(
        stored.query<{ text: string }, [string]>("SELECT text FROM decisions WHERE id = ?").get(decision),
      ).toEqual({ text: "stable draft text" });
      expect(
        stored
          .query<{ count: number }, [string]>(
            "SELECT count(*) AS count FROM event_log WHERE type = 'decision.draft' AND entity_id = ?",
          )
          .get(decision)?.count,
      ).toBe(beforeEvents);
    } finally {
      stored.close();
    }
  });
});

test("298 a replacement supersedes its predecessor only when the replacement locks", async () => {
  await withFixture(async (fixture) => {
    const predecessor = idFrom(
      await runCli(fixture, ["decision", "draft", "binding strategy A"]),
    );
    expect((await runCli(fixture, ["decision", "lock", predecessor])).exitCode).toBe(0);
    const firstReplacement = idFrom(
      await runCli(fixture, [
        "decision",
        "draft",
        "candidate strategy B",
        "--supersedes",
        predecessor,
      ]),
    );
    const secondReplacement = idFrom(
      await runCli(fixture, [
        "decision",
        "draft",
        "candidate strategy C",
        "--supersedes",
        predecessor,
      ]),
    );

    const beforeLockResult = await runCli(fixture, ["decision", "show", predecessor]);
    expect(beforeLockResult.exitCode).toBe(0);
    expect(beforeLockResult.stdout).toContain(`${predecessor} [locked]`);
    expect(beforeLockResult.stdout).not.toContain("superseded by:");

    expect((await runCli(fixture, ["decision", "lock", firstReplacement])).exitCode).toBe(0);
    const afterLockResult = await runCli(fixture, ["decision", "show", predecessor]);
    expect(afterLockResult.exitCode).toBe(0);
    expect(afterLockResult.stdout).toContain(`${predecessor} [superseded]`);
    expect(afterLockResult.stdout).toContain(`superseded by: ${firstReplacement}`);

    const conflict = await runCli(fixture, ["decision", "lock", secondReplacement]);
    expect(conflict.exitCode).not.toBe(0);
    expect(conflict.stderr).toContain("SUPERSESSION_CONFLICT");
    expect(conflict.stderr).toContain(firstReplacement);
    const losingDraftResult = await runCli(fixture, [
      "decision",
      "show",
      secondReplacement,
    ]);
    expect(losingDraftResult.exitCode).toBe(0);
    expect(losingDraftResult.stdout).toContain(`${secondReplacement} [waiting]`);
  });
});

test("20 gate blocks return nonzero with a structured reason on stderr", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(await runCli(fixture, ["work", "add", "gate"]));

    const result = await runCli(fixture, ["work", "done", work]);
    const error = JSON.parse(result.stderr.trim());

    expect(result.exitCode).not.toBe(0);
    expect(error.ok).toBe(false);
    expect(error.error.code).toBe("GATE_BLOCKED");
    expect(error.error.origin).toBe("policy-proof");
    expect(error.error.message).toBeString();
    expect("reason" in error.error).toBe(false);
  });
});

test("21 --json list output is one compact single-line envelope", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["work", "add", "dense"])).exitCode).toBe(0);

    const result = await runCli(fixture, ["work", "list", "--json"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    expect(result.stdout.trim()).toBe(JSON.stringify(JSON.parse(result.stdout)));
    expect(JSON.parse(result.stdout).ok).toBe(true);
    expect(JSON.parse(result.stdout).data.works).toBeArray();
  });
});

test("567 decision draft edits a field on an existing draft id and refuses a bare id (w562, w587)", async () => {
  await withFixture(async (fixture) => {
    const locked = idFrom(await runCli(fixture, ["decision", "draft", "the ruling being edited"]));
    expect((await runCli(fixture, ["decision", "lock", locked])).exitCode).toBe(0);
    const open = idFrom(await runCli(fixture, ["decision", "draft", "the draft still open"]));

    // What this cost: a draft whose text was the literal string d727, minted
    // beside the decision it was meant to edit, because one positional never
    // reached the edit branch and the create path cannot tell them apart.
    // Then three rationale edits typed as "draft <id> --rationale" were
    // refused and the ids locked in the same command (w587).
    const onLocked = await runCli(fixture, [
      "decision",
      "draft",
      locked,
      "--rationale",
      "the reason it was locked",
    ]);
    expect(onLocked.exitCode).not.toBe(0);
    expect(onLocked.stderr).toContain(locked);
    expect(onLocked.stderr).toContain("LOCKED_DECISION");
    expect(onLocked.stderr).toContain("--supersedes");

    const bare = await runCli(fixture, ["decision", "draft", open]);
    expect(bare.exitCode).not.toBe(0);
    expect(bare.stderr).toContain("replacement text");
    expect(bare.stderr).toContain(`--rationale`);

    const onDraft = await runCli(fixture, ["decision", "draft", open, "--rationale", "a reason"]);
    expect(onDraft.exitCode).toBe(0);
    expect(onDraft.stdout).toContain(`${open} [waiting] the draft still open`);
    expect(onDraft.stdout).toContain("rationale: a reason");
    const shown = await runCli(fixture, ["decision", "show", open]);
    expect(shown.stdout).toContain("the draft still open");
    expect(shown.stdout).toContain("rationale: a reason");

    // Neither refusal nor the field edit wrote a new decision: two exist, not four.
    expect((await runCli(fixture, ["decision", "show", "d3"])).exitCode).not.toBe(0);
    const listed = await runCli(fixture, ["decision", "list"]);
    expect(listed.stdout).not.toContain(`${locked}\n`);
  });
});

test("568 decision draft refuses the links an edit would drop (w562)", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(await runCli(fixture, ["decision", "draft", "parent choice"]));
    const target = idFrom(await runCli(fixture, ["decision", "draft", "the ruling retired"]));
    expect((await runCli(fixture, ["decision", "lock", target])).exitCode).toBe(0);
    const work = idFrom(
      await runCli(fixture, ["work", "add", "the card"]),
    );
    const open = idFrom(await runCli(fixture, ["decision", "draft", "the draft still open"]));

    // The edit UPDATE sets text, rationale and dissent
    // and nothing else, so these three were parsed and discarded in silence.
    for (const flag of [["--supersedes", target], ["--parent", parent], ["--work", work]]) {
      const refused = await runCli(fixture, [
        "decision",
        "draft",
        open,
        "the draft reworded",
        ...flag,
      ]);
      expect(refused.exitCode).not.toBe(0);
      expect(refused.stderr).toContain(flag[0] as string);
    }

    const shown = await runCli(fixture, ["decision", "show", open]);
    expect(shown.stdout).toContain("the draft still open");
    // The text-only edit is untouched.
    const edited = await runCli(fixture, ["decision", "draft", open, "the draft reworded"]);
    expect(edited.exitCode).toBe(0);
    expect(edited.stdout).toContain("the draft reworded");
  });
});

test("d884 decision add records and locks in one command; --needs-owner is retired", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(await runCli(fixture, ["work", "add", "the card"]));
    const first = await runCli(fixture, ["decision", "add", "keep the store in one file"]);
    expect(first.exitCode).toBe(0);
    const predecessor = idFrom(first);
    expect(first.stdout).toContain(`${predecessor} [locked] keep the store in one file`);

    const added = await runCli(fixture, [
      "decision",
      "add",
      "split the store per project",
      "--rationale",
      "projects never share rows",
      "--dissent",
      "one file is simpler to back up",
      "--work",
      work,
      "--supersedes",
      predecessor,
      "--json",
    ]);
    expect(added.exitCode).toBe(0);
    expect(JSON.parse(added.stdout).data.decision).toEqual(expect.objectContaining({
      state: "locked",
      text: "split the store per project",
      rationale: "projects never share rows",
      dissent: "one file is simpler to back up",
      workId: work,
      supersedesId: predecessor,
    }));
    const successor = JSON.parse(added.stdout).data.decision.id as string;
    const old = await runCli(fixture, ["decision", "show", predecessor]);
    expect(old.stdout).toContain(`${predecessor} [superseded]`);
    expect(old.stdout).toContain(`superseded by: ${successor}`);

    const forOwner = await runCli(fixture, ["decision", "add", "ask about retention", "--needs-owner"]);
    expect(forOwner.exitCode).not.toBe(0);
    expect(JSON.parse(forOwner.stderr).error.code).toBe("RETIRED");
    expect(forOwner.stderr).toContain("--needs-owner");

    const emptyAdd = await runCli(fixture, ["decision", "add", ""]);
    const emptyDraft = await runCli(fixture, ["decision", "draft", ""]);
    expect(emptyAdd.exitCode).not.toBe(0);
    expect(JSON.parse(emptyAdd.stderr).error).toEqual(JSON.parse(emptyDraft.stderr).error);

    const listed = await runCli(fixture, ["decision", "list", "--json"]);
    expect(JSON.parse(listed.stdout).data.decisions).toHaveLength(2);
  });
});
