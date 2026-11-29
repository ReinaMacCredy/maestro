import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { initializeGitRepository, runCli, withFixture } from "./helpers.ts";

test("462 a second topic open is a duplicate from any shell, and topic show reads the open topic", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const first = { MAESTRO_SESSION_ID: "handoff-first" };
    const second = { MAESTRO_SESSION_ID: "handoff-second" };
    expect((await runCli(fixture, ["topic", "open", "successor-gate"], first)).exitCode).toBe(0);

    for (const shell of [first, second]) {
      const reopen = await runCli(fixture, ["topic", "open", "successor-gate"], shell);
      expect(reopen.exitCode).not.toBe(0);
      const error = JSON.parse(reopen.stderr).error;
      expect(error.code).toBe("DUPLICATE");
      expect(error.message).toBe("topic already exists: successor-gate; read it: maestro topic show successor-gate");
      expect(error.command).toBe("maestro topic show successor-gate");
    }

    const shown = await runCli(fixture, ["topic", "show", "successor-gate"], second);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain("successor-gate [open]");
    expect(shown.stdout).toContain("--- SPEC.md");

    const database = new Database(join(fixture.repo, ".maestro", "store.db"), {
      readonly: true,
    });
    try {
      expect(
        database
          .query<{ session_id: string | null; type: string }, []>(
            "SELECT type, session_id FROM event_log WHERE entity_type = 'topic' AND entity_id = 'successor-gate' ORDER BY id",
          )
          .all(),
      ).toEqual([
        { session_id: null, type: "topic.open" },
      ]);
    } finally {
      database.close();
    }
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
