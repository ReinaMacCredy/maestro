import { Database } from "bun:sqlite";
import { expect, setDefaultTimeout, test } from "bun:test";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { formatDecision, type DecisionRecord } from "../src/plugins/decision.ts";
import { idFrom, initializeGitRepository, prepareInstallFixture, runCli, runCliAt, withFixture, type Fixture } from "./helpers.ts";

setDefaultTimeout(20_000);

const session = { MAESTRO_SESSION_ID: "ux-review", MAESTRO_SESSION_PID: String(process.pid) };

async function hub(fixture: Fixture): Promise<string> {
  const room = join(fixture.home, "maestro");
  await mkdir(room, { recursive: true });
  return room;
}

async function writeClaudeFact(fixture: Fixture, file: string, name: string, description: string): Promise<void> {
  const directory = join(fixture.home, ".claude", "projects", "-Users-x", "memory");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, file),
    `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: feedback\n  modified: 2026-07-01T00:00:00.000Z\n---\n\nBody.\n`,
  );
}

test("601 memory list|show read the Hub from a project cwd; doctor, not the SessionStart brief, counts buffer facts the Hub lacks", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(fixture, "feedback_one.md", "one", "First fact");
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);

    const list = await runCli(fixture, ["memory", "list", "--json"]);
    expect(list.exitCode).toBe(0);
    expect(JSON.parse(list.stdout).data.facts.map((fact: { slug: string }) => fact.slug)).toEqual(["one"]);
    const show = await runCli(fixture, ["memory", "show", "one"]);
    expect(show.exitCode).toBe(0);
    expect(show.stdout).toContain("First fact");
    // The project store's own memory_facts table is empty; the read went to the Hub file.
    const local = new Database(join(fixture.repo, ".maestro", "maestro.db"), { readonly: true });
    expect(local.query("SELECT COUNT(*) AS n FROM memory_facts").get()).toEqual({ n: 0 });
    local.close();

    const write = await runCli(fixture, ["memory", "ingest", "--dry-run"]);
    expect(write.exitCode).toBe(0);
    expect(write.stdout).toContain("dry-run: promoted 0, updated 0, skipped 1, refused 0");

    await initializeGitRepository(fixture.repo);
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    const line = "memory: 1 buffer facts not yet in the Hub; run: maestro memory ingest --dry-run";
    const quiet = await runCli(fixture, ["doctor"], { PATH: path });
    expect(quiet.exitCode).toBe(0);
    expect(quiet.stdout).not.toContain("buffer facts not yet in the Hub");
    await writeClaudeFact(fixture, "feedback_two.md", "two", "Second fact");
    const pending = await runCli(fixture, ["doctor"], { PATH: path });
    expect(pending.exitCode).toBe(0);
    expect(pending.stdout).toContain(line);
    for (const args of [["hook", "record", "--event", "SessionStart"], ["brief", "--session"]]) {
      const brief = await runCli(fixture, args, session);
      expect(brief.exitCode).toBe(0);
      expect(brief.stdout).not.toContain("buffer facts not yet in the Hub");
    }
  });
});

test("681 doctor prints LESSONS_PENDING and the session brief does not; REPEATED_FAILURE stays in the brief", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    const quiet = await runCli(fixture, ["doctor"], { PATH: path });
    expect(quiet.exitCode).toBe(0);
    expect(quiet.stdout).not.toContain("LESSONS_PENDING");

    const filed = await runCli(fixture, [
      "lesson", "file", "a correction", "--target", "recipe work", "--expected", "one command",
      "--why", "a relay card is a handoff", "--evidence", "w1",
    ]);
    expect(filed.exitCode).toBe(0);
    const failing = idFrom(await runCli(fixture, ["work", "add", "failing lane", "--json"], session));
    for (const note of ["failed: first", "failed: second", "failed: third"]) {
      expect((await runCli(fixture, ["work", "note", failing, note], session)).exitCode).toBe(0);
    }

    const doctor = await runCli(fixture, ["doctor"], { PATH: path });
    expect(doctor.exitCode).toBe(0);
    expect(doctor.stdout).toContain(
      "attention LESSONS_PENDING 1 lesson pending, oldest l1 (0 days); read them: maestro lesson list",
    );
    for (const args of [["hook", "record", "--event", "SessionStart"], ["brief", "--session"]]) {
      const brief = await runCli(fixture, args, session);
      expect(brief.exitCode).toBe(0);
      expect(brief.stdout).not.toContain("LESSONS_PENDING");
      expect(brief.stdout).toContain(`attention REPEATED_FAILURE work ${failing}`);
    }
    const raised = () => {
      const database = new Database(join(fixture.repo, ".maestro", "maestro.db"), { readonly: true });
      try {
        return {
          events: database.query("SELECT COUNT(*) AS n FROM event_log WHERE type = 'attention.raise' AND payload LIKE '%LESSONS_PENDING%'").get(),
          rows: database.query("SELECT COUNT(*) AS n FROM attention WHERE kind = 'LESSONS_PENDING'").get(),
        };
      } finally {
        database.close();
      }
    };
    expect(raised()).toEqual({ events: { n: 0 }, rows: { n: 0 } });
    const attention = await runCli(fixture, ["attention"]);
    expect(attention.stdout).toContain("attention LESSONS_PENDING 1 lesson pending");
    expect(raised()).toEqual({ events: { n: 1 }, rows: { n: 1 } });
  });
});

test("doctor that exits with an issue still names LESSONS_PENDING and the buffer count in its message, outside the issues", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(fixture, "feedback_one.md", "one", "First fact");
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    await writeClaudeFact(fixture, "feedback_two.md", "two", "Second fact");
    await initializeGitRepository(fixture.repo);
    const filed = await runCli(fixture, [
      "lesson", "file", "a correction", "--target", "recipe work", "--expected", "one command",
      "--why", "a relay card is a handoff", "--evidence", "w1",
    ]);
    expect(filed.exitCode).toBe(0);

    const doctor = await runCli(fixture, ["doctor"]);
    expect(doctor.exitCode).toBe(1);
    const error = JSON.parse(doctor.stderr.trim().split("\n").at(-1) as string).error;
    expect(error.code).toBe("DOCTOR_ISSUES");
    expect(error.message).toContain("attention LESSONS_PENDING 1 lesson pending, oldest l1 (0 days); read them: maestro lesson list");
    expect(error.message).toContain("memory: 1 buffer facts not yet in the Hub; run: maestro memory ingest --dry-run");
    expect(error.issues.map((issue: { message: string }) => issue.message).join("\n")).not.toMatch(/LESSONS_PENDING|buffer facts/);
  });
});

test("602 work show states what done will require while the work is open", async () => {
  await withFixture(async (fixture) => {
    const added = await runCli(fixture, ["work", "add", "Gate preview", "--json"], session);
    const id = idFrom(added);
    const open = await runCli(fixture, ["work", "show", id]);
    expect(open.stdout).toContain('gate: policy-proof gates work done: requires --check "<command>", --evidence "<evidence>" or paired --claim "<claim>" --proof "<proof>"');
    expect(open.stdout).toContain("gate: policy-breakdown gates work start/list/done");
    expect((await runCli(fixture, ["work", "done", id, "--evidence", "checked"], session)).exitCode).toBe(0);
    const done = await runCli(fixture, ["work", "show", id]);
    expect(done.stdout).not.toContain("gate:");
  });
});

test("604 help marks the verbs observer mode admits", async () => {
  await withFixture(async (fixture) => {
    const root = await runCli(fixture, ["help"]);
    expect(root.stdout).toMatch(/^  term {2,}.* \*$/m);
    expect(root.stdout).toMatch(/^  install {2,}.*[^*]$/m);
    expect(root.stdout).toContain("  *  a verb it admits (on a root verb: at least one of its subverbs)");
    const work = await runCli(fixture, ["help", "work"]);
    expect(work.stdout).toMatch(/^  list {2,}.* \*$/m);
    expect(work.stdout).toMatch(/^  add {2,}.*[^*]$/m);
    expect(work.stdout).toContain("* runs under MAESTRO_READ_ONLY=1");
    const memory = await runCli(fixture, ["help", "memory"]);
    expect(memory.stdout).toMatch(/^  render {2,}.*[^*]$/m);
    const unknown = await runCli(fixture, ["policy", "list"], { MAESTRO_READ_ONLY: "1" });
    expect(unknown.stderr).toContain("is not one of them (it may not be a verb at all)");
  });
});

test("605 work done warns when tracked files are modified and the evidence names no commit", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    await writeFile(join(fixture.repo, ".maestro", "config"), `${JSON.stringify({ plugins: [] })}\n\n`);
    const first = idFrom(await runCli(fixture, ["work", "add", "Dirty tree", "--json"], session));
    const unlanded = await runCli(fixture, ["work", "done", first, "--evidence", "suite 12/0/0 on 2026-09-05"], session);
    expect(unlanded.exitCode).toBe(0);
    expect(unlanded.stdout).toContain("warning: 1 tracked files are modified and the evidence names no commit");
    const second = idFrom(await runCli(fixture, ["work", "add", "Landed", "--json"], session));
    const landed = await runCli(fixture, ["work", "done", second, "--evidence", "landed as 4842209b on main"], session);
    expect(landed.exitCode).toBe(0);
    expect(landed.stdout).not.toContain("warning:");
  });
});

test("606 brief --session prints the SessionStart brief the hook delivers", async () => {
  await withFixture(async (fixture) => {
    const hook = await runCli(fixture, ["hook", "record", "--event", "SessionStart"], session);
    const brief = await runCli(fixture, ["brief", "--session"], session);
    expect(brief.exitCode).toBe(0);
    expect(brief.stdout).toBe(hook.stdout);
    expect(brief.stdout).toContain('maestro: tracked work is maestro work add "<title>" --start');
    expect(brief.stdout).not.toContain("enabled policies");
    expect(brief.stdout).not.toContain("next:");
    const prompt = await runCli(fixture, ["hook", "record", "--event", "UserPromptSubmit"], session);
    expect(prompt.stdout).not.toContain("tracked work");
  });
});

test("608 a stale Hub search index names the cause and the remedy", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    expect((await runCliAt(fixture, room, ["decision", "draft", "Seat leases expire", "--rationale", "hub"], session)).exitCode).toBe(0);
    const database = new Database(join(room, ".maestro", "maestro.db"));
    database.run("DELETE FROM search_index_state");
    database.close();
    const stale = await runCli(fixture, ["search", "Seat", "--json"]);
    expect(stale.exitCode).not.toBe(0);
    expect(stale.stderr).toContain("HUB_UNAVAILABLE");
    expect(stale.stderr).toContain("its search index is behind the runtime; run maestro update");
  });
});

test("635 memory ingest|retract|render write the Hub from a project cwd through the Hub's own CLI", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    expect((await runCliAt(fixture, room, ["memory", "list"])).exitCode).toBe(0);
    await writeClaudeFact(fixture, "feedback_three.md", "three", "Third fact");
    const ingested = await runCli(fixture, ["memory", "ingest", "--json"], session);
    expect(ingested.exitCode).toBe(0);
    expect(JSON.parse(ingested.stdout).data.counts).toEqual({ promoted: 1, updated: 0, skipped: 0, refused: 0 });
    const plain = await runCli(fixture, ["memory", "ingest"], session);
    expect(plain.stdout).toContain("promoted 0, updated 0, skipped 1, refused 0 (1 facts from");
    const local = new Database(join(fixture.repo, ".maestro", "maestro.db"), { readonly: true });
    expect(local.query("SELECT COUNT(*) AS n FROM memory_facts").get()).toEqual({ n: 0 });
    local.close();
    expect((await runCliAt(fixture, room, ["memory", "show", "three"])).stdout).toContain("Third fact");

    const rendered = await runCli(fixture, ["memory", "render"], session);
    expect(rendered.exitCode).toBe(0);
    expect(rendered.stdout).toMatch(/^rendered .*\/maestro\/MEMORY\.md \(1 active, 1 listed, [0-9a-f]{12}; was missing\)\nindex: \d+\.\dK bytes, 1 listed\n$/);
    const check = await runCli(fixture, ["memory", "render", "--check"]);
    expect(check.exitCode).toBe(0);
    expect(check.stdout).toMatch(/ current \(1 active, 1 listed, [0-9a-f]{12}\)\nindex: \d+\.\dK bytes, 1 listed\n$/);

    const retracted = await runCli(fixture, ["memory", "retract", "three", "--reason", "no longer true"], session);
    expect(retracted.exitCode).toBe(0);
    expect(retracted.stdout).toMatch(/^m\d+ three retracted: no longer true\nindex re-rendered: .*\/maestro\/MEMORY\.md \(0 active, 0 listed\)\n$/);
    const missing = await runCli(fixture, ["memory", "retract", "nope", "--reason", "x"], session);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("NOT_FOUND");
  });
});

test("640 a read verb whose stdout pipe closes early exits 0 with no EPIPE stack (UX F7)", async () => {
  await withFixture(async (fixture) => {
    const long = "x".repeat(3000);
    for (let index = 0; index < 30; index += 1) {
      expect((await runCli(fixture, ["decision", "draft", `${index} ${long}`])).exitCode).toBe(0);
    }
    const full = await runCli(fixture, ["decision", "list", "--all"]);
    expect(full.stdout.length).toBeGreaterThan(65_536);

    const cli = join(import.meta.dir, "..", "bin", "maestro.ts");
    const piped = Bun.spawn(
      ["bash", "-c", `set -o pipefail; "${process.execPath}" "${cli}" decision list --all | head -1`],
      {
        cwd: fixture.repo,
        env: { ...process.env, HOME: fixture.home, ...session },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(piped.stdout).text(),
      new Response(piped.stderr).text(),
      piped.exited,
    ]);
    expect(stdout.split("\n")[0]).toMatch(/^d1 \[draft\] 0 x/);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

test("641 work show prints the last five notes behind a count line; --notes <n|all> widens the window (UX F8, d821)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "noisy"]));
    for (let index = 1; index <= 8; index += 1) {
      expect((await runCli(fixture, ["work", "note", id, `note ${index}`], session)).exitCode).toBe(0);
    }
    const shown = await runCli(fixture, ["work", "show", id]);
    expect(shown.exitCode).toBe(0);
    const lines = shown.stdout.split("\n");
    expect(lines).toContain("notes: 8, showing the last 5; maestro work show " + id + " --notes all");
    expect(lines.filter((line) => line.startsWith("note: "))).toEqual(
      ["note 4", "note 5", "note 6", "note 7", "note 8"].map((text) => `note: ${text}`),
    );
    const json = JSON.parse((await runCli(fixture, ["work", "show", id, "--json"])).stdout).data;
    expect(json.noteCount).toBe(8);
    expect(json.notes.map((note: { text: string }) => note.text)).toEqual(["note 4", "note 5", "note 6", "note 7", "note 8"]);

    const two = await runCli(fixture, ["work", "show", id, "--notes", "2"]);
    expect(two.stdout.split("\n").filter((line) => line.startsWith("note: "))).toEqual(["note: note 7", "note: note 8"]);
    expect(two.stdout).toContain("notes: 8, showing the last 2;");
    const all = await runCli(fixture, ["work", "show", id, "--notes", "all"]);
    expect(all.stdout.split("\n").filter((line) => line.startsWith("note: "))).toHaveLength(8);
    expect(all.stdout).not.toContain("notes: 8,");
    const few = idFrom(await runCli(fixture, ["work", "add", "quiet"]));
    expect((await runCli(fixture, ["work", "note", few, "only"], session)).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "show", few])).stdout).not.toContain("notes: ");
    const bad = await runCli(fixture, ["work", "show", id, "--notes", "many"]);
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr).toContain("INVALID_VALUE");
  });
});

test("642 work note --file <path> records the file body, so a long note never passes through the shell (UX F4)", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "long note"]));
    const body = "agents dir -> dotfiles/.agents\n\nsecond paragraph with `backticks` and $HOME.\n";
    const path = join(fixture.root, "note.md");
    await writeFile(path, body);
    const noted = await runCli(fixture, ["work", "note", id, "--file", path], session);
    expect(noted.exitCode).toBe(0);
    const shown = JSON.parse((await runCli(fixture, ["work", "show", id, "--json"])).stdout).data;
    expect(shown.notes.map((note: { text: string }) => note.text)).toEqual([body.trimEnd()]);
    const both = await runCli(fixture, ["work", "note", id, "inline", "--file", path], session);
    expect(both.exitCode).toBe(1);
    expect(both.stderr).toContain("INVALID_OPTION");
    const missing = await runCli(fixture, ["work", "note", id, "--file", join(fixture.root, "absent.md")], session);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("NOT_FOUND");
    expect((await runCli(fixture, ["help", "work", "note"])).stdout).toContain("--file");
  });
});

test("643 memory retract and ingest re-render the injected index, or name the render command when they cannot (UX F9)", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const index = join(room, "MEMORY.md");
    await writeClaudeFact(fixture, "feedback_one.md", "one", "First fact");
    // No render exists yet: ingest cannot refresh it and says what to run.
    const first = await runCliAt(fixture, room, ["memory", "ingest"], session);
    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain("index missing; run: maestro memory render");
    expect((await runCliAt(fixture, room, ["memory", "render"], session)).exitCode).toBe(0);
    expect(await readFile(index, "utf8")).toContain("- one: First fact");

    await writeClaudeFact(fixture, "feedback_two.md", "two", "Second fact");
    const second = await runCli(fixture, ["memory", "ingest"], session);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toMatch(/index re-rendered: .*\/maestro\/MEMORY\.md \(2 active, 2 listed\)/);
    expect(await readFile(index, "utf8")).toContain("- two: Second fact");
    // Nothing promoted: the index is left alone and nothing is claimed about it.
    const idle = await runCliAt(fixture, room, ["memory", "ingest"], session);
    for (const claim of ["index re-rendered", "index missing", "index not re-rendered"]) expect(idle.stdout).not.toContain(claim);

    const retracted = await runCli(fixture, ["memory", "retract", "two", "--reason", "gone"], session);
    expect(retracted.exitCode).toBe(0);
    expect(retracted.stdout).toMatch(/index re-rendered: .*\/maestro\/MEMORY\.md \(1 active, 1 listed\)/);
    expect(await readFile(index, "utf8")).not.toContain("Second fact");
    expect((await runCli(fixture, ["memory", "render", "--check"])).exitCode).toBe(0);

    // A hand-edited render is never overwritten silently.
    await appendFile(index, "\n- hand edit\n");
    const guarded = await runCliAt(fixture, room, ["memory", "retract", "one", "--reason", "gone too"], session);
    expect(guarded.exitCode).toBe(0);
    expect(guarded.stdout).toContain("index not re-rendered: edited by hand; run: maestro memory render --force");
    expect(await readFile(index, "utf8")).toContain("- hand edit");
  });
});

test("644 a forwarded memory failure keeps its code and details behind stderr noise, and a Hub room that resolves elsewhere fails fast (UX F code findings)", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    expect((await runCliAt(fixture, room, ["memory", "list"])).exitCode).toBe(0);
    const missing = await runCli(fixture, ["memory", "retract", "nope", "--reason", "x"], session);
    expect(missing.exitCode).toBe(1);
    const envelope = JSON.parse(missing.stderr.trim().split("\n").at(-1) ?? "{}");
    expect(envelope.error).toMatchObject({ code: "NOT_FOUND", key: "nope" });
    expect(envelope.error.room).toBe(room);

    const reentered = await runCli(fixture, ["memory", "ingest"], { ...session, MAESTRO_MEMORY_FORWARDED: "1" });
    expect(reentered.exitCode).toBe(1);
    expect(reentered.stderr).toContain("HUB_UNAVAILABLE");
    expect(reentered.stderr).toContain("forwarded once already");

    // A git-managed home makes ~/maestro resolve its store to $HOME/.maestro:
    // the child would forward again, unbounded, unless the parent refuses.
    await initializeGitRepository(fixture.home);
    const mismatch = await runCli(fixture, ["memory", "ingest"], session);
    expect(mismatch.exitCode).toBe(1);
    expect(mismatch.stderr).toContain("HUB_UNAVAILABLE");
    expect(mismatch.stderr).toContain("resolves its store to");
  });
});

test("646 bundle show renders Hub decisions the SPEC lists as hub:<id>; the scaffold names the form (UX F6, d822)", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const hubDecision = idFrom(await runCliAt(fixture, room, ["decision", "draft", "graph nodes run in-process", "--rationale", "hub-side"]));
    expect((await runCliAt(fixture, room, ["decision", "lock", hubDecision])).exitCode).toBe(0);
    const workId = idFrom(await runCli(fixture, ["work", "add", "build the graph engine"]));
    const local = idFrom(await runCli(fixture, ["decision", "draft", "store the graph in sqlite", "--work", workId]));
    expect((await runCli(fixture, ["bundle", "open", "graph-engine", "--work", workId])).exitCode).toBe(0);
    const spec = join(fixture.repo, ".maestro", "bundle", "graph-engine", "SPEC.md");
    expect(await readFile(spec, "utf8")).toContain("hub:<id>");
    await writeFile(spec, `# SPEC\n\n## Decisions\n\n- hub:${hubDecision}\n- hub:d99\n- ${local}\n`);

    const shown = await runCli(fixture, ["bundle", "show", "graph-engine"]);
    expect(shown.exitCode).toBe(0);
    const decisions = shown.stdout.split("--- decisions\n")[1] ?? "";
    expect(decisions.trimEnd().split("\n")).toEqual([
      `${local} [draft] store the graph in sqlite`,
      `hub:${hubDecision} [locked] graph nodes run in-process`,
      "hub:d99 not found in the Hub store",
    ]);
    const json = JSON.parse((await runCli(fixture, ["bundle", "show", "graph-engine", "--json"])).stdout).data;
    expect(json.hubDecisions).toEqual([
      { id: hubDecision, state: "locked", text: "graph nodes run in-process" },
      { id: "d99", state: null, text: null },
    ]);
  });
});

test("647 decision show wraps long fields only for a terminal; piped output and --wide stay raw (UX F11, d823)", async () => {
  const long = `${"word ".repeat(40)}end`;
  const record: DecisionRecord = {
    id: "d1", text: long, rationale: "short", dissent: null, reviewAt: null, needsOwner: false, state: "draft",
    withdrawnAt: null, withdrawReason: null, parentId: null, workId: "w7", supersedesId: null, supersededById: null,
    createdAt: "2026-09-05T00:00:00.000Z", updatedAt: "2026-09-05T00:00:00.000Z",
  };
  const wrapped = formatDecision(record, 40).split("\n");
  expect(wrapped[0]).toMatch(/^d1 \[draft\] word/);
  for (const line of wrapped) expect(line.length).toBeLessThanOrEqual(40);
  expect(wrapped.filter((line) => line.startsWith("  "))).not.toHaveLength(0);
  expect(wrapped.join(" ").replaceAll(/\s+/g, " ")).toBe(`d1 [draft] ${long} rationale: short work: w7`);
  expect(formatDecision(record, null)).toBe(`d1 [draft] ${long}\nrationale: short\nwork: w7`);

  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["decision", "draft", long, "--rationale", long]));
    // The test harness pipes stdout, so nothing wraps and every field is one line.
    const piped = await runCli(fixture, ["decision", "show", id]);
    expect(piped.stdout).toBe(`${id} [draft] ${long}\nrationale: ${long}\n`);
    const wide = await runCli(fixture, ["decision", "show", id, "--wide"]);
    expect(wide.stdout).toBe(piped.stdout);
    expect((await runCli(fixture, ["help", "decision", "show"])).stdout).toContain("--wide");
  });
});
