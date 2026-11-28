import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  idFrom,
  initializeGitRepository,
  runCli,
  runTool,
  withFixture,
} from "./helpers.ts";

const placeholder = "<!-- handoff: unfilled -->";

test("168 handoff renders every store-provable NOTES section", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const done = idFrom(
      await runCli(fixture, ["work", "add", "completed packet work"]),
    );
    const open = idFrom(
      await runCli(fixture, ["work", "add", "open packet work"]),
    );
    expect((await runCli(fixture, ["work", "start", done])).exitCode).toBe(0);
    expect(
      (await runCli(fixture, ["work", "done", done, "--evidence", "tests 2/2"])).exitCode,
    ).toBe(0);
    expect((await runCli(fixture, ["work", "note", done, "failed: first path"])).exitCode)
      .toBe(0);
    expect((await runCli(fixture, ["work", "note", open, "failed: second path"])).exitCode)
      .toBe(0);
    expect(
      (await runCli(fixture, [
        "work",
        "note",
        open,
        "checkpoint:\nstate: stale first pass\nnext: stale next\navoid: stale avoid",
      ])).exitCode,
    ).toBe(0);
    expect(
      (await runCli(fixture, [
        "work",
        "note",
        open,
        "checkpoint:\nstate: parser green, renderer untested\nnext: run the renderer fixture\navoid: re-reading the whole transcript",
      ])).exitCode,
    ).toBe(0);
    const decision = idFrom(
      await runCli(fixture, [
        "decision",
        "draft",
        "keep the packet factual",
        "--rationale",
        "store evidence only",
        "--work",
        done,
      ]),
    );
    expect((await runCli(fixture, ["decision", "lock", decision])).exitCode).toBe(0);
    expect(
      (
        await runCli(fixture, [
          "bundle",
          "open",
          "handoff-render",
          "--work",
          done,
          "--work",
          open,
        ])
      ).exitCode,
    ).toBe(0);
    const baseHead = (await runTool(["git", "rev-parse", "--short", "HEAD"], fixture.repo)).stdout
      .trim();

    await writeFile(join(fixture.repo, "base-marker.txt"), "new base\n");
    expect((await runTool(["git", "add", "base-marker.txt"], fixture.repo)).exitCode).toBe(0);
    expect(
      (
        await runTool(
          [
            "git",
            "-c",
            "user.name=Maestro Tests",
            "-c",
            "user.email=maestro-tests@example.invalid",
            "commit",
            "-m",
            "advance base",
          ],
          fixture.repo,
        )
      ).exitCode,
    ).toBe(0);
    const head = (await runTool(["git", "rev-parse", "--short", "HEAD"], fixture.repo)).stdout
      .trim();

    const rendered = await runCli(fixture, ["handoff", "handoff-render", "--json"]);
    expect(rendered.exitCode).toBe(0);
    const envelope = JSON.parse(rendered.stdout) as {
      data: { leftAlone: string[]; written: string[] };
      ok: boolean;
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.written).toEqual([
      "Current State",
      "Next Action",
      "Authority",
      "Failed approaches",
      "Do not repeat",
    ]);
    expect(envelope.data.leftAlone).toEqual(["Base"]);

    const notes = await Bun.file(
      join(fixture.repo, ".maestro", "bundle", "handoff-render", "NOTES.md"),
    ).text();
    expect(notes).toContain(`Base: ${baseHead} (main)`);
    expect(notes).not.toContain(`Base: ${head} (main)`);
    expect(notes).toContain(`- ${done} [done] completed packet work\n  evidence: tests 2/2`);
    expect(notes).toContain(`- ${open} [open] open packet work\n  evidence: none recorded`);
    expect(notes).toContain(`- ${decision} [locked] keep the packet factual`);
    expect(notes.indexOf(`${done}: failed: first path`)).toBeLessThan(
      notes.indexOf(`${open}: failed: second path`),
    );
    expect(notes).toContain(`Checkpoint:\n- ${open}: parser green, renderer untested`);
    expect(notes).toContain(`## Next Action\n\n- ${open}: run the renderer fixture`);
    expect(notes).toContain(`## Do not repeat\n\n- ${open}: re-reading the whole transcript`);
    expect(notes).not.toContain("stale");
    expect(notes).toContain(`## Authority\n\n${placeholder}`);
  });
});

test("169 handoff preserves human sections and a second run with nothing new leaves the file byte-identical", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    expect((await runCli(fixture, ["bundle", "open", "handoff-idempotent"])).exitCode).toBe(0);
    const notesPath = join(
      fixture.repo,
      ".maestro",
      "bundle",
      "handoff-idempotent",
      "NOTES.md",
    );
    const scaffold = await Bun.file(notesPath).text();
    await writeFile(
      notesPath,
      scaffold.replace("## Next Action\n\n## Authority", "## Next Action\n\nRun the release audit.\n\n## Authority"),
    );

    const first = await runCli(fixture, ["handoff", "handoff-idempotent"]);
    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain("left alone: Base, Next Action");
    const afterFirst = await Bun.file(notesPath).text();
    expect(afterFirst).toContain("## Next Action\n\nRun the release audit.");

    const second = await runCli(fixture, ["handoff", "handoff-idempotent"]);
    expect(second.exitCode).toBe(0);
    expect(await Bun.file(notesPath).text()).toBe(afterFirst);
    expect(second.stdout).toContain(
      "wrote: Current State, Authority, Failed approaches, Do not repeat\nleft alone: Base, Next Action",
    );
  });
});

test("682 a second handoff refreshes the sections it rendered and leaves a hand-filled one alone", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const work = idFrom(await runCli(fixture, ["work", "add", "refresh packet work"]));
    expect(
      (await runCli(fixture, ["work", "note", work, "checkpoint:\nstate: first state\nnext: first next"]))
        .exitCode,
    ).toBe(0);
    expect((await runCli(fixture, ["bundle", "open", "handoff-refresh", "--work", work])).exitCode)
      .toBe(0);
    expect((await runCli(fixture, ["handoff", "handoff-refresh"])).exitCode).toBe(0);
    const notesPath = join(fixture.repo, ".maestro", "bundle", "handoff-refresh", "NOTES.md");
    const first = await Bun.file(notesPath).text();
    expect(first).toContain(`Checkpoint:\n- ${work}: first state`);
    await writeFile(
      notesPath,
      first.replace(`## Next Action\n\n- ${work}: first next`, "## Next Action\n\nRun the release audit."),
    );

    expect(
      (await runCli(fixture, ["work", "note", work, "checkpoint:\nstate: second state\nnext: second next"]))
        .exitCode,
    ).toBe(0);
    expect((await runCli(fixture, ["work", "note", work, "failed: the first path"])).exitCode).toBe(0);
    const second = await runCli(fixture, ["handoff", "handoff-refresh"]);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toContain(
      "wrote: Current State, Authority, Failed approaches, Do not repeat\nleft alone: Base, Next Action",
    );
    const notes = await Bun.file(notesPath).text();
    expect(notes).toContain(`Checkpoint:\n- ${work}: second state`);
    expect(notes).not.toContain("first state");
    expect(notes).toContain("## Next Action\n\nRun the release audit.");
    expect(notes).not.toContain("second next");
    expect(notes).toContain(`## Failed approaches\n\n- ${work}: failed: the first path`);
  });
});

test("683 handoff fills Authority from the newest grant note and keeps a hand-filled Authority", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const first = idFrom(await runCli(fixture, ["work", "add", "granted work"]));
    const second = idFrom(await runCli(fixture, ["work", "add", "other linked work"]));
    expect(
      (await runCli(fixture, ["bundle", "open", "handoff-grant", "--work", first, "--work", second]))
        .exitCode,
    ).toBe(0);
    const notesPath = join(fixture.repo, ".maestro", "bundle", "handoff-grant", "NOTES.md");
    expect((await runCli(fixture, ["work", "note", first, "grant: older quote"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "note", second, "grant: \"push it\" (owner)"])).exitCode)
      .toBe(0);
    expect((await runCli(fixture, ["work", "note", first, "not a grant: decoy"])).exitCode).toBe(0);

    expect((await runCli(fixture, ["handoff", "handoff-grant"])).exitCode).toBe(0);
    const granted = await Bun.file(notesPath).text();
    expect(granted).toContain(`## Authority\n\n- ${second}: grant: "push it" (owner)\n\n## Failed approaches`);
    expect(granted).not.toContain("older quote");

    await writeFile(
      notesPath,
      granted.replace(`- ${second}: grant: "push it" (owner)`, "Transferred: the release step"),
    );
    expect((await runCli(fixture, ["work", "note", first, "grant: newest quote"])).exitCode).toBe(0);
    const again = await runCli(fixture, ["handoff", "handoff-grant"]);
    expect(again.exitCode).toBe(0);
    expect(again.stdout).toContain("left alone: Base, Authority");
    const kept = await Bun.file(notesPath).text();
    expect(kept).toContain("## Authority\n\nTransferred: the release step\n\n");
    expect(kept).not.toContain("newest quote");
  });
});

test("684 handoff refreshes a placeholder section an older handoff left without a record", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const work = idFrom(await runCli(fixture, ["work", "add", "upgraded packet work"]));
    expect((await runCli(fixture, ["bundle", "open", "handoff-upgrade", "--work", work])).exitCode)
      .toBe(0);
    const notesPath = join(fixture.repo, ".maestro", "bundle", "handoff-upgrade", "NOTES.md");
    const scaffold = await Bun.file(notesPath).text();
    await writeFile(
      notesPath,
      scaffold.replace("## Current State\n\n", `## Current State\n\n${placeholder}\n\n`),
    );
    const rendered = await runCli(fixture, ["handoff", "handoff-upgrade"]);
    expect(rendered.exitCode).toBe(0);
    expect(rendered.stdout).toContain("left alone: Base\n");
    expect(await Bun.file(notesPath).text()).toContain(`## Current State\n\nWork:\n- ${work} [open] upgraded packet work`);
  });
});

test("U33 handoff refreshes the sections it rendered after an editor trims the file's trailing whitespace", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const work = idFrom(await runCli(fixture, ["work", "add", "trimmed packet work"]));
    expect(
      (await runCli(fixture, ["work", "note", work, "checkpoint:\nstate: first state\nnext: first next\navoid: first avoid"]))
        .exitCode,
    ).toBe(0);
    expect((await runCli(fixture, ["bundle", "open", "handoff-trim", "--work", work])).exitCode).toBe(0);
    expect((await runCli(fixture, ["handoff", "handoff-trim"])).exitCode).toBe(0);
    const notesPath = join(fixture.repo, ".maestro", "bundle", "handoff-trim", "NOTES.md");
    const first = await Bun.file(notesPath).text();
    expect(first).toEndWith(`## Do not repeat\n\n- ${work}: first avoid\n\n`);
    await writeFile(notesPath, `${first.trimEnd()}\n`);

    expect(
      (await runCli(fixture, ["work", "note", work, "checkpoint:\nstate: second state\nnext: second next\navoid: second avoid"]))
        .exitCode,
    ).toBe(0);
    const second = await runCli(fixture, ["handoff", "handoff-trim"]);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toContain("left alone: Base\n");
    const notes = await Bun.file(notesPath).text();
    expect(notes).toContain(`## Do not repeat\n\n- ${work}: second avoid`);
    expect(notes).not.toContain("first avoid");
  });
});

test("170 bundle close refuses handoff placeholders and passes after replacement", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    expect((await runCli(fixture, ["bundle", "open", "handoff-gate"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["handoff", "handoff-gate"])).exitCode).toBe(0);

    const blocked = await runCli(fixture, ["bundle", "close", "handoff-gate"]);
    expect(blocked.exitCode).not.toBe(0);
    const error = JSON.parse(blocked.stderr) as {
      error: { code: string; command: string; message: string };
    };
    expect(error.error.code).toBe("HANDOFF_INCOMPLETE");
    expect(error.error.command).toBe("maestro bundle close handoff-gate");
    expect(error.error.message).toContain("replace every handoff placeholder");

    const notesPath = join(fixture.repo, ".maestro", "bundle", "handoff-gate", "NOTES.md");
    await writeFile(notesPath, (await Bun.file(notesPath).text()).replaceAll(placeholder, "filled by human"));
    const closed = await runCli(fixture, ["bundle", "close", "handoff-gate"]);
    expect(closed.exitCode).toBe(0);
    expect(closed.stdout).toContain("handoff-gate [archived]");
  });
});

test("462 a second bundle open is a duplicate from any shell, and bundle show reads an unfilled handoff", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const first = { MAESTRO_SESSION_ID: "handoff-first" };
    const second = { MAESTRO_SESSION_ID: "handoff-second" };
    expect((await runCli(fixture, ["bundle", "open", "successor-gate"], first)).exitCode).toBe(0);
    expect((await runCli(fixture, ["handoff", "successor-gate"], first)).exitCode).toBe(0);

    for (const shell of [first, second]) {
      const reopen = await runCli(fixture, ["bundle", "open", "successor-gate"], shell);
      expect(reopen.exitCode).not.toBe(0);
      const error = JSON.parse(reopen.stderr).error;
      expect(error.code).toBe("DUPLICATE");
      expect(error.message).toBe("bundle already exists: successor-gate; read it: maestro bundle show successor-gate");
      expect(error.command).toBe("maestro bundle show successor-gate");
    }

    const shown = await runCli(fixture, ["bundle", "show", "successor-gate"], second);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain("successor-gate [active]");
    expect(shown.stdout).toContain("--- NOTES.md");
    expect(shown.stdout).toContain(placeholder);

    const database = new Database(join(fixture.repo, ".maestro", "maestro.db"), {
      readonly: true,
    });
    try {
      expect(
        database
          .query<{ session_id: string | null; type: string }, []>(
            "SELECT type, session_id FROM event_log WHERE entity_type = 'bundle' AND entity_id = 'successor-gate' ORDER BY id",
          )
          .all(),
      ).toEqual([
        { session_id: null, type: "bundle.open" },
        { session_id: null, type: "bundle.handoff" },
      ]);
    } finally {
      database.close();
    }
  });
});

test("171 handoff rejects work ids and unknown bundles with the next command", async () => {
  await withFixture(async (fixture) => {
    const work = idFrom(
      await runCli(fixture, ["work", "add", "not a bundle"]),
    );
    const workTarget = await runCli(fixture, ["handoff", work]);
    expect(workTarget.exitCode).not.toBe(0);
    const workError = JSON.parse(workTarget.stderr) as {
      error: { code: string; command: string; message: string };
    };
    expect(workError.error.code).toBe("INVALID_TARGET");
    expect(workError.error.command).toBe("maestro bundle list");
    expect(workError.error.message).toContain(`${work} is a work id`);

    const missing = await runCli(fixture, ["handoff", "missing-bundle"]);
    expect(missing.exitCode).not.toBe(0);
    const missingError = JSON.parse(missing.stderr) as {
      error: { command: string; message: string };
    };
    expect(missingError.error.command).toBe("maestro bundle list");
    expect(missingError.error.message).toContain("bundle not found: missing-bundle");
  });
});

test("172 [lint] the method-skill roster points handoffs at maestro handoff", async () => {
  // Proves source artifact content, not installed skill discovery by a harness.
  const root = join(import.meta.dir, "..", "src", "plugins", "skills");
  const roster = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  expect(roster).toEqual([
    "maestro-bundle",
    "maestro-coach",
    "maestro-council",
    "maestro-design",
    "maestro-questionnaire",
    "maestro-verify",
    "maestro-work",
  ]);

  const skill = await Bun.file(join(root, "maestro-bundle", "SKILL.md")).text();
  expect(skill).toContain("run `maestro handoff <bundle-id>`: it renders NOTES.md from the store, refreshes what it rendered and keeps hand-edited sections");
});
