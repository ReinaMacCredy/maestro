import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AttentionKind } from "../src/plugins/attention.ts";
import {
  idFrom,
  prepareInstallFixture,
  runCli,
  runInstalledCliAt,
  storedSessions,
  type CliResult,
  type Fixture,
  withFixture,
  recordedPrompts,
} from "./helpers.ts";

interface HookConfig {
  hooks: Record<string, Array<{
    hooks: Array<{ command: string; type: "command" }>;
    matcher?: string;
  }>>;
}

function errorFrom(result: CliResult): { code: string; message: string; verb?: string } {
  return (
    JSON.parse(result.stderr) as {
      error: { code: string; message: string; verb?: string };
    }
  ).error;
}

function openDatabase(fixture: Fixture): Database {
  return new Database(join(fixture.repo, ".maestro", "maestro.db"));
}

async function addWork(fixture: Fixture, title: string, parent?: string): Promise<string> {
  return idFrom(
    await runCli(fixture, [
      "work",
      "add",
      title,
      ...(parent ? ["--parent", parent] : []),
    ]),
  );
}

async function startWork(fixture: Fixture, work: string, holder: string): Promise<void> {
  const started = await runCli(fixture, ["work", "start", work], {
    MAESTRO_SESSION_ID: holder,
    MAESTRO_SESSION_PID: String(process.pid),
  });
  expect(started.exitCode).toBe(0);
}

async function seedRetiredHook(path: string, command: string): Promise<void> {
  const config = JSON.parse(await readFile(path, "utf8")) as HookConfig;
  config.hooks.PostToolUse = [
    {
      matcher: "foreign",
      hooks: [{ type: "command", command: "foreign-post-tool-hook" }],
    },
    { hooks: [{ type: "command", command }] },
  ];
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
}

function v127HookSource(harness: "claude" | "codex"): string {
  return `#!/usr/bin/env bun
const raw = await Bun.stdin.text();
const input = raw.trim() ? JSON.parse(raw) : {};
const event = typeof input.hook_event_name === "string" ? input.hook_event_name : "SessionStart";
const sessionId = typeof input.session_id === "string" ? input.session_id : undefined;
// room d137/d140: SessionStart carries why it fired; "compact" is one
// completed compaction, counted per session and pane.
const source = typeof input.source === "string" ? input.source : "";
const args = ["maestro", "hook", "record", "--event", event, "--harness", "${harness}"];
if (source) args.push("--source", source);
const child = Bun.spawn(args, {
  cwd: typeof input.cwd === "string" ? input.cwd : process.cwd(),
  env: { ...process.env, ...(sessionId ? { MAESTRO_SESSION_ID: sessionId } : {}) },
  stdin: new TextEncoder().encode(raw),
  stdout: "pipe",
  stderr: "pipe",
});
const [stdout, stderr, exitCode] = await Promise.all([
  new Response(child.stdout).text(),
  new Response(child.stderr).text(),
  child.exited,
]);
if (stdout) process.stdout.write(stdout);
if (stderr) process.stderr.write(stderr);
process.exitCode = exitCode;
`;
}
async function runConfiguredHook(
  fixture: Fixture,
  harness: "claude" | "codex",
  path: string,
  input: Record<string, string>,
): Promise<{ exitCode: number; stderr: string; stdout: string }> {
  const config = JSON.parse(
    await readFile(join(fixture.repo, `.${harness}`, harness === "claude" ? "settings.json" : "hooks.json"), "utf8"),
  ) as HookConfig;
  const handler = config.hooks.SessionStart
    ?.flatMap((group) => group.hooks)
    .find((candidate) => candidate.command.includes("maestro-record.ts"));
  expect(handler).toBeDefined();
  // Claude expands $CLAUDE_PROJECT_DIR and runs the command through a shell,
  // so the configured string only proves anything when run the same way.
  const adapter = handler?.command.replace(/^bun /, `${process.execPath} `) ?? "";
  const hook = Bun.spawn(["sh", "-c", adapter], {
    // Claude hooks inherit a cwd that drifts out of the repo, so the claude
    // leg only proves anything from a foreign one. Codex has no project-dir
    // variable and stays relative, so its leg runs at the repo root.
    cwd: harness === "claude" ? fixture.home : fixture.repo,
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: fixture.repo,
      HOME: fixture.home,
      PATH: path,
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  hook.stdin.write(JSON.stringify({ cwd: fixture.repo, ...input }));
  hook.stdin.end();
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(hook.stdout).text(),
    new Response(hook.stderr).text(),
    hook.exited,
  ]);
  return { exitCode, stderr, stdout };
}

function hookSessionRows(fixture: Fixture): string[] {
  return storedSessions(fixture)
    .filter((session) => ["SessionStart", "UserPromptSubmit"].includes(session.last_event))
    .map((session) => session.id);
}

test("256 msg send is absent and returns the ordinary UNKNOWN_VERB error", async () => {
  await withFixture(async (fixture) => {
    const legacy = openDatabase(fixture);
    legacy.exec(`
      CREATE TABLE messages (id TEXT);
      CREATE TABLE message_cursors (id TEXT);
    `);
    legacy.close();

    const sent = await runCli(fixture, ["msg", "send", "former-peer", "handoff context"]);
    const error = errorFrom(sent);

    expect(sent.exitCode).toBe(2);
    expect(error.code).toBe("UNKNOWN_VERB");
    expect(error.verb).toBe("msg");
    expect(error.message).toContain("unknown verb: msg");

    const database = openDatabase(fixture);
    try {
      const retiredTables = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('messages', 'message_cursors') ORDER BY name",
        )
        .all();
      expect(retiredTables).toEqual([]);
    } finally {
      database.close();
    }
  });
});

test("257 hook record still accepts --harness and a session id, records the prompt with no session id and writes no session row", async () => {
  await withFixture(async (fixture) => {
    const environment = {
      HERDR_ENV: undefined,
      MAESTRO_SESSION_ID: "outside-pane-codex",
      MAESTRO_SESSION_PID: String(process.pid),
    };
    const started = await runCli(
      fixture,
      ["hook", "record", "--event", "SessionStart", "--harness", "codex", "--source", "startup"],
      environment,
    );
    const prompted = await runCli(
      fixture,
      ["hook", "record", "--event", "UserPromptSubmit", "--harness", "codex"],
      environment,
      JSON.stringify({ prompt: "record this prompt outside a pane" }),
    );

    expect(started.exitCode).toBe(0);
    expect(started.stdout).not.toContain("pending message");
    expect(prompted.exitCode).toBe(0);
    expect(storedSessions(fixture)).toEqual([]);
    expect(recordedPrompts(fixture, "")).toEqual(["record this prompt outside a pane"]);
  });
});

test("258 [closeout-only] re-install removes retired managed PostToolUse hooks and preserves foreign groups", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const first = await runCli(fixture, ["install"], { PATH: path });
    const claudePath = join(fixture.repo, ".claude", "settings.json");
    const codexPath = join(fixture.repo, ".codex", "hooks.json");
    const firstClaude = JSON.parse(await readFile(claudePath, "utf8")) as HookConfig;
    const firstCodex = JSON.parse(await readFile(codexPath, "utf8")) as HookConfig;

    await seedRetiredHook(claudePath, "bun .claude/hooks/maestro-record.ts");
    await seedRetiredHook(codexPath, "bun .codex/hooks/maestro-record.ts");
    const repeated = await runInstalledCliAt(fixture, fixture.repo, ["install"], { PATH: path });
    const repeatedClaude = JSON.parse(await readFile(claudePath, "utf8")) as HookConfig;
    const repeatedCodex = JSON.parse(await readFile(codexPath, "utf8")) as HookConfig;

    expect(first.exitCode).toBe(0);
    expect(repeated.exitCode).toBe(0);
    expect(firstClaude.hooks.PostToolUse).toBeUndefined();
    expect(firstCodex.hooks.PostToolUse).toBeUndefined();
    for (const config of [repeatedClaude, repeatedCodex]) {
      expect(config.hooks.SessionStart).toBeArray();
      expect(config.hooks.UserPromptSubmit).toBeArray();
      expect(config.hooks.PostToolUse).toEqual([
        {
          matcher: "foreign",
          hooks: [{ type: "command", command: "foreign-post-tool-hook" }],
        },
      ]);
    }
  });
});

test("350 installed hook configuration executes both current adapters, which pass no harness, source or session id", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);

    for (const harness of ["claude", "codex"] as const) {
      const source = await readFile(join(fixture.repo, `.${harness}`, "hooks", "maestro-record.ts"), "utf8");
      expect(source).not.toContain("--harness");
      expect(source).not.toContain("--source");
      expect(source).not.toContain("MAESTRO_SESSION_ID");
      const hook = await runConfiguredHook(fixture, harness, path, {
        hook_event_name: "SessionStart",
        session_id: `phase-four-${harness}`,
      });
      expect(hook.exitCode).toBe(0);
      expect(hook.stderr).toBe("");
      expect(hook.stdout).toContain("maestro: tracked work");
      expect(hook.stdout).not.toContain("held work");
    }
    expect(hookSessionRows(fixture)).toEqual([]);
  });
});

test("a hook file written by v0.127 still runs against this binary: it exits 0, prints the brief and writes no session row", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    for (const harness of ["claude", "codex"] as const) {
      await writeFile(join(fixture.repo, `.${harness}`, "hooks", "maestro-record.ts"), v127HookSource(harness));
    }

    for (const harness of ["claude", "codex"] as const) {
      const sessionId = `v127-${harness}`;
      for (const source of ["startup", "compact"]) {
        const start = await runConfiguredHook(fixture, harness, path, {
          hook_event_name: "SessionStart",
          session_id: sessionId,
          source,
        });
        expect(start).toEqual({ exitCode: 0, stderr: "", stdout: expect.stringContaining("maestro: tracked work") });
        expect(start.stdout).not.toContain("held work");
        expect(start.stdout).not.toContain(sessionId);
      }
      const prompt = await runConfiguredHook(fixture, harness, path, {
        hook_event_name: "UserPromptSubmit",
        prompt: `v127 prompt from ${harness}`,
        session_id: sessionId,
      });
      expect(prompt).toEqual({ exitCode: 0, stderr: "", stdout: "" });
    }

    expect(hookSessionRows(fixture)).toEqual([]);
    expect(recordedPrompts(fixture, "")).toEqual(["v127 prompt from claude", "v127 prompt from codex"]);
  });
});

test("259 supervisor start is absent and returns the ordinary UNKNOWN_VERB error", async () => {
  await withFixture(async (fixture) => {
    const started = await runCli(fixture, ["supervisor", "start"]);

    expect(started.exitCode).toBe(2);
    const error = errorFrom(started);
    expect(error.code).toBe("UNKNOWN_VERB");
    expect(error.verb).toBe("supervisor");
    expect(error.message).toContain("unknown verb: supervisor");
  });
});

test("260 attention raises only its three kinds, even from a store that would have fed the retired five (d882, d892)", async () => {
  await withFixture(async (fixture) => {
    const stalled = await addWork(fixture, "stalled lane");
    await startWork(fixture, stalled, "stalled-holder");

    const repeated = await addWork(fixture, "repeatedly failing lane");
    await startWork(fixture, repeated, "failure-holder");
    for (const note of ["failed: first", "failed: second", "failed: third"]) {
      expect(
        (
          await runCli(fixture, ["work", "note", repeated, note], {
            MAESTRO_SESSION_ID: "failure-holder",
            MAESTRO_SESSION_PID: String(process.pid),
          })
        ).exitCode,
      ).toBe(0);
    }

    const decisionWork = await addWork(fixture, "owner decision needed");
    const decision = idFrom(
      await runCli(fixture, [
        "decision",
        "draft",
        "choose the boundary",
        "--needs-owner",
        "--work",
        decisionWork,
      ]),
    );

    const reviewWork = await addWork(fixture, "locked decision due for review");
    const reviewDecision = idFrom(
      await runCli(fixture, [
        "decision",
        "draft",
        "revisit the accepted boundary",
        "--work",
        reviewWork,
      ]),
    );
    expect((await runCli(fixture, ["decision", "lock", reviewDecision])).exitCode).toBe(0);

    const collisionParent = await addWork(fixture, "shared mutation scope");
    await startWork(fixture, collisionParent, "lead-holder");
    const collisionA = await addWork(fixture, "first colliding lane", collisionParent);
    const collisionB = await addWork(fixture, "second colliding lane", collisionParent);
    await startWork(fixture, collisionA, "collision-a");
    await startWork(fixture, collisionB, "collision-b");

    for (let index = 0; index < 5; index += 1) {
      expect(
        (
          await runCli(fixture, [
            "lesson",
            "file",
            `correction ${index}`,
            "--target",
            "recipe work",
            "--expected",
            "one command",
            "--why",
            "a relay card is a handoff",
            "--evidence",
            stalled,
          ])
        ).exitCode,
      ).toBe(0);
    }

    const database = openDatabase(fixture);
    try {
      database
        .query("UPDATE sessions SET last_seen = ? WHERE id = ?")
        .run(new Date(Date.now() - 31 * 60_000).toISOString(), "stalled-holder");
      database
        .query("UPDATE decisions SET created_at = ? WHERE id = ?")
        .run(new Date(Date.now() - 25 * 60 * 60_000).toISOString(), decision);
      database
        .query("UPDATE decisions SET review_at = ? WHERE id = ?")
        .run(new Date(Date.now() - 60_000).toISOString(), reviewDecision);
    } finally {
      database.close();
    }

    const attention = await runCli(
      fixture,
      ["attention", "--json"],
      { MAESTRO_READ_ONLY: "1" },
    );
    const detections = (JSON.parse(attention.stdout) as {
      data: {
        detections: Array<{
          fingerprint: string;
          kind: string;
          packet: string;
          raised: boolean;
          raisedAt: string;
          subjectWork: string | null;
          targets?: string[];
        }>;
      };
    }).data.detections;
    const expectedSubjects = {
      HUMAN_DECISION_REQUIRED: decisionWork,
      REPEATED_FAILURE: repeated,
      LESSONS_PENDING: null,
    } satisfies Record<AttentionKind, string | null>;
    const expectedPacketHeads = {
      HUMAN_DECISION_REQUIRED: `attention HUMAN_DECISION_REQUIRED decision ${decision}`,
      REPEATED_FAILURE: `attention REPEATED_FAILURE work ${repeated}`,
      LESSONS_PENDING: "attention LESSONS_PENDING 5 lessons pending, oldest l1 (0 days); " +
        "read them: maestro lesson list",
    } satisfies Record<AttentionKind, string>;
    const observedKinds = [...new Set(detections.map((detection) => detection.kind))].sort();
    const after = openDatabase(fixture);
    try {
      const attentionRows = after
        .query<{ count: number }, []>("SELECT count(*) AS count FROM attention")
        .get()?.count;

      expect(attention.exitCode).toBe(0);
      expect(observedKinds).toEqual(["HUMAN_DECISION_REQUIRED", "LESSONS_PENDING", "REPEATED_FAILURE"]);
      for (const [kind, subjectWork] of Object.entries(expectedSubjects)) {
        expect(detections).toContainEqual(expect.objectContaining({ kind, subjectWork }));
        expect(detections.find((detection) => detection.kind === kind)?.packet.split("\n")[0])
          .toBe(expectedPacketHeads[kind as AttentionKind]);
      }
      expect(detections.every((detection) => detection.raised === false)).toBe(true);
      expect(detections.every((detection) => detection.raisedAt === "not recorded (read-only)"))
        .toBe(true);
      expect(detections.every((detection) => detection.targets === undefined)).toBe(true);
      expect(attentionRows).toBe(0);
    } finally {
      after.close();
    }
    for (const flag of ["--stale", "--decision-stale"]) {
      const refused = await runCli(fixture, ["attention", flag, "30"]);
      expect(refused.exitCode).toBe(2);
      expect(errorFrom(refused).code).toBe("UNKNOWN_FLAG");
    }
  });
});

test("261 watch is absent and returns the ordinary UNKNOWN_VERB error", async () => {
  await withFixture(async (fixture) => {
    const watched = await runCli(fixture, ["watch", "--once"]);

    expect(watched.exitCode).toBe(2);
    const error = errorFrom(watched);
    expect(error.code).toBe("UNKNOWN_VERB");
    expect(error.verb).toBe("watch");
    expect(error.message).toContain("unknown verb: watch");
  });
});

for (const [args, verb] of [
  [["team", "start"], "team"],
  [["slp", "status"], "slp"],
  [["decide", "keep the room"], "decide"],
  [["status"], "status"],
  [["work", "take", "w1"], "work take"],
  [["work", "return", "w1"], "work return"],
  [["work", "accept", "w1"], "work accept"],
] as const) {
  test(`${verb} left with the slp plugin and returns the ordinary UNKNOWN_VERB error`, async () => {
    await withFixture(async (fixture) => {
      const ran = await runCli(fixture, [...args]);

      expect(ran.exitCode).toBe(2);
      const error = errorFrom(ran);
      expect(error.code).toBe("UNKNOWN_VERB");
      expect(error.verb).toBe(verb);
      expect(error.message).toContain(`unknown verb: ${verb}`);
    });
  });
}

test("plugin list has no slp row", async () => {
  await withFixture(async (fixture) => {
    const listed = await runCli(fixture, ["plugin", "list"]);

    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).not.toMatch(/^\s*slp\b/m);
  });
});
