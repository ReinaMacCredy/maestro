import { Database } from "bun:sqlite";
import { expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, realpathSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryProject } from "../src/plugins/memory/project.ts";
import {
  addLinkedWorktree,
  initializeGitRepository,
  prepareInstallFixture,
  runCli,
  runCliAt,
  runOlderCliAt,
  withFixture,
  type Fixture,
} from "./helpers.ts";

setDefaultTimeout(15_000);

async function hub(fixture: Fixture): Promise<string> {
  const room = join(fixture.home, "maestro");
  await mkdir(room, { recursive: true });
  return room;
}

async function writeClaudeFact(
  fixture: Fixture,
  file: string,
  fields: { name: string; description: string; modified: string; supersedes?: string; type?: string },
  body: string,
  directory = join(fixture.home, ".claude", "projects", "-Users-x", "memory"),
): Promise<string> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, file);
  await writeFile(
    path,
    [
      "---",
      `name: ${fields.name}`,
      `description: ${fields.description}`,
      fields.supersedes ? `supersedes: ${fields.supersedes}` : null,
      "metadata:",
      `  type: ${fields.type ?? "feedback"}`,
      `  modified: ${fields.modified}`,
      "---",
      "",
      body,
      "",
    ].filter((line): line is string => line !== null).join("\n"),
  );
  return path;
}

test("569 R1 memory ingest: a buffer fact that supersedes a Hub fact replaces it and the superseded fact can never be promoted again", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(
      fixture,
      "feedback_prose-over-question-cards.md",
      { name: "prose-over-question-cards", description: "Ask forks in prose, not cards", modified: "2026-06-01T10:00:00.000Z" },
      "Reina asked for prose questions.",
    );
    const first = await runCliAt(fixture, room, ["memory", "ingest", "--json"]);
    expect(first.exitCode).toBe(0);
    const firstData = JSON.parse(first.stdout).data;
    expect(firstData.counts).toEqual({ promoted: 1, updated: 0, skipped: 0, refused: 0 });
    expect(firstData.actions[0]).toMatchObject({ action: "promoted", id: "m1", slug: "prose-over-question-cards" });

    // 2026-06-08: the retraction lands in the buffer and names what it supersedes.
    await writeClaudeFact(
      fixture,
      "feedback_ask-with-cards.md",
      {
        name: "ask-with-cards",
        description: "Ask forks with AskUserQuestion cards, one decision per call",
        modified: "2026-06-08T10:00:00.000Z",
        supersedes: "prose-over-question-cards",
      },
      "Reina retracted the prose rule.",
    );
    const second = await runCliAt(fixture, room, ["memory", "ingest", "--json"]);
    expect(second.exitCode).toBe(0);
    const secondData = JSON.parse(second.stdout).data;
    // The old fact is still active when its turn comes (buffers replay in recorded order),
    // so this pass records it as a duplicate; the retraction lands after it and retires it.
    expect(secondData.counts).toEqual({ promoted: 1, updated: 0, skipped: 1, refused: 0 });
    const retraction = secondData.actions.find((action: { slug: string }) => action.slug === "ask-with-cards");
    expect(retraction).toMatchObject({ action: "promoted", id: "m2", reason: "supersedes m1" });

    const shown = await runCliAt(fixture, room, ["memory", "show", "m1", "--json"]);
    expect(JSON.parse(shown.stdout).data.fact).toMatchObject({ state: "superseded", supersededById: "m2" });
    const active = await runCliAt(fixture, room, ["memory", "list", "--json"]);
    expect(JSON.parse(active.stdout).data.facts.map((fact: { slug: string }) => fact.slug)).toEqual(["ask-with-cards"]);

    // The kill case: the old file still sits in the buffer; a third pass must not resurrect it.
    const third = await runCliAt(fixture, room, ["memory", "ingest", "--json"]);
    const thirdData = JSON.parse(third.stdout).data;
    expect(thirdData.counts).toEqual({ promoted: 0, updated: 0, skipped: 1, refused: 1 });
    const old = thirdData.actions.find((action: { slug: string }) => action.slug === "prose-over-question-cards");
    expect(old).toMatchObject({ action: "refused", id: "m1" });
    expect(old.reason).toContain("superseded by m2");
  });
});

test("570 memory ingest gates: dry-run writes nothing, a fact with no evidence is refused, a retracted fact is refused with its reason, and a project store refuses the verb", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(
      fixture,
      "project_thing.md",
      { name: "thing", description: "A thing worth keeping", modified: "2026-07-01T00:00:00.000Z", type: "project" },
      "Body.",
    );
    const notes = join(fixture.home, ".codex", "memories", "extensions", "ad_hoc", "notes");
    await mkdir(notes, { recursive: true });
    await writeFile(join(notes, "20260810T232139+0700-astra-brand-icon.md"), "# Astra brand decision\n\n- Rebrand to Astra.\n");
    await writeFile(join(notes, "20260811T000000+0700-empty.md"), "");

    const dry = await runCliAt(fixture, room, ["memory", "ingest", "--dry-run", "--json"]);
    expect(dry.exitCode).toBe(0);
    const dryData = JSON.parse(dry.stdout).data;
    expect(dryData.dryRun).toBe(true);
    expect(dryData.counts).toEqual({ promoted: 2, updated: 0, skipped: 0, refused: 1 });
    expect(dryData.actions.find((action: { slug: string }) => action.slug === "empty").reason).toContain("no evidence");
    const stillEmpty = await runCliAt(fixture, room, ["memory", "list", "--json"]);
    expect(JSON.parse(stillEmpty.stdout).data.facts).toEqual([]);

    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    const codex = await runCliAt(fixture, room, ["memory", "show", "astra-brand-icon", "--json"]);
    expect(JSON.parse(codex.stdout).data.fact).toMatchObject({ source: "codex-adhoc", kind: "project", description: "Astra brand decision" });

    const retract = await runCliAt(fixture, room, ["memory", "retract", "astra-brand-icon", "--reason", "icon decided"]);
    expect(retract.exitCode).toBe(0);
    const retracted = JSON.parse((await runCliAt(fixture, room, ["memory", "show", "astra-brand-icon", "--json"])).stdout).data.fact;
    expect(retracted).toMatchObject({ state: "retracted", supersededById: null, retiredReason: "icon decided" });
    expect((await runCli(fixture, ["memory", "show", "astra-brand-icon"])).stdout.split("\n")[0]).toBe(
      `${retracted.id} [retracted] astra-brand-icon (project, codex-adhoc)`,
    );
    expect((await runCli(fixture, ["memory", "list", "--all"])).stdout).toContain(
      `${retracted.id} [retracted] astra-brand-icon (project): Astra brand decision\n`,
    );
    expect((await runCli(fixture, ["memory", "list"])).stdout).not.toContain("astra-brand-icon");
    const twice = await runCliAt(fixture, room, ["memory", "retract", "astra-brand-icon", "--reason", "again"]);
    expect(twice.stderr).toContain(`${retracted.id} is already retracted`);
    await writeClaudeFact(
      fixture,
      "project_icon.md",
      { name: "icon-redux", description: "The icon again", modified: "2026-07-02T00:00:00.000Z", supersedes: "astra-brand-icon", type: "project" },
      "Body.",
    );
    const over = JSON.parse((await runCliAt(fixture, room, ["memory", "ingest", "--json"])).stdout).data.actions
      .find((action: { slug: string }) => action.slug === "icon-redux");
    expect(over).toMatchObject({ action: "refused", reason: `supersedes ${retracted.id}, already superseded by a retraction` });
    expect(JSON.parse((await runCliAt(fixture, room, ["memory", "show", "astra-brand-icon", "--json"])).stdout).data.fact.state).toBe("retracted");
    const again = await runCliAt(fixture, room, ["memory", "ingest", "--json"]);
    const refused = JSON.parse(again.stdout).data.actions.find((action: { slug: string }) => action.slug === "astra-brand-icon");
    expect(refused.action).toBe("refused");
    expect(refused.reason).toContain("retracted");
    expect(refused.reason).toContain("icon decided");

    const project = await runCli(fixture, ["memory", "ingest", "--dry-run", "--json"]);
    expect(project.exitCode).toBe(0);
    expect(JSON.parse(project.stdout).data.actions.find((action: { slug: string }) => action.slug === "astra-brand-icon").action).toBe("refused");
  });
});

test("571 R3 memory render: deterministic for a fixed store, lists every active user, feedback and reference fact in a line of at most 140 characters, counts project facts in one closing line, and a hand edit is detected on the next render", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(
      fixture,
      "feedback_cards.md",
      { name: "ask-with-cards", description: "Ask forks with cards", modified: "2026-06-08T10:00:00.000Z" },
      "Body A.",
    );
    await writeClaudeFact(
      fixture,
      "project_hub.md",
      { name: "hub-store", description: "The Hub store is the memory source of truth", modified: "2026-09-04T00:00:00.000Z", type: "project" },
      "Body B.",
    );
    await writeClaudeFact(
      fixture,
      "reference_long.md",
      { name: "long-reference", description: `Where the dcg hook — and its rules — live; ${"word ".repeat(40)}end`, modified: "2026-09-05T00:00:00.000Z", type: "reference" },
      "Body C.",
    );
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    const out = join(room, "MEMORY.md");

    const first = await runCliAt(fixture, room, ["memory", "render", "--json"]);
    expect(first.exitCode).toBe(0);
    const firstText = await readFile(out, "utf8");
    const second = await runCliAt(fixture, room, ["memory", "render", "--json"]);
    expect(second.exitCode).toBe(0);
    expect(await readFile(out, "utf8")).toBe(firstText);
    expect(JSON.parse(second.stdout).data.hash).toBe(JSON.parse(first.stdout).data.hash);

    expect(firstText).toContain("- ask-with-cards: Ask forks with cards (claude-auto 2026-06-08)");
    expect(firstText).not.toContain("hub-store");
    expect(firstText).not.toContain("## Project");
    expect(firstText.indexOf("## Feedback")).toBeLessThan(firstText.indexOf("## Reference"));
    expect(firstText.startsWith("<!-- rendered by maestro memory render; content-hash: ")).toBe(true);
    const bullets = firstText.split("\n").filter((line) => line.startsWith("- "));
    expect(bullets).toHaveLength(2);
    const long = bullets.find((line) => line.startsWith("- long-reference: Where the dcg hook — and its rules — live; word"));
    expect(long?.endsWith("… (claude-auto 2026-09-05)")).toBe(true);
    expect(Math.max(...firstText.split("\n").map((line) => line.length))).toBeLessThanOrEqual(140);
    expect(firstText.trimEnd().split("\n").at(-1)).toBe('1 project fact not listed; find one with maestro search "<term>"');
    expect(JSON.parse((await runCliAt(fixture, room, ["memory", "show", "hub-store", "--json"])).stdout).data.fact).toMatchObject({ kind: "project", state: "active" });
    expect(JSON.parse((await runCliAt(fixture, room, ["search", "source of truth", "--json"])).stdout).data.matches).toContainEqual(
      expect.objectContaining({ id: "m2" }),
    );
    expect((await runCliAt(fixture, room, ["memory", "render", "--check"])).exitCode).toBe(0);

    await appendFile(out, "- sneaky hand-written rule\n");
    const drifted = await runCliAt(fixture, room, ["memory", "render"]);
    expect(drifted.exitCode).not.toBe(0);
    expect(drifted.stderr).toContain("MEMORY_INDEX_DRIFT");
    const check = await runCliAt(fixture, room, ["memory", "render", "--check"]);
    expect(check.stderr).toContain("MEMORY_INDEX_DRIFT");
    expect((await readFile(out, "utf8")).endsWith("- sneaky hand-written rule\n")).toBe(true);

    const forced = await runCliAt(fixture, room, ["memory", "render", "--force"]);
    expect(forced.exitCode).toBe(0);
    expect(await readFile(out, "utf8")).toBe(firstText);

    // A retract re-renders (UX F9), so the check stays current; only a store
    // change that bypasses the memory verbs leaves the render stale.
    await runCliAt(fixture, room, ["memory", "retract", "hub-store", "--reason", "test"]);
    expect((await runCliAt(fixture, room, ["memory", "render", "--check"])).exitCode).toBe(0);
    const database = new Database(join(room, ".maestro", "store.db"));
    database.query("UPDATE memory SET description = 'edited behind the render' WHERE slug = 'ask-with-cards'").run();
    database.close();
    const stale = await runCliAt(fixture, room, ["memory", "render", "--check"]);
    expect(stale.exitCode).not.toBe(0);
    expect(stale.stderr).toContain("MEMORY_INDEX_STALE");
  });
});

test("572 R4 cross-store search: one maestro search in a project returns a project work item and a Hub decision, labelled by store", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const drafted = await runCliAt(fixture, room, [
      "decision", "draft", "Seat leases expire after one silent hour", "--rationale", "hub-side rule",
    ]);
    expect(drafted.exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "add", "Seat: one SLP role occupying one Herdr pane"])).exitCode).toBe(0);

    const search = await runCli(fixture, ["search", "Seat", "--json"]);
    expect(search.exitCode).toBe(0);
    const matches = JSON.parse(search.stdout).data.matches as Array<Record<string, string>>;
    expect(matches).toContainEqual(expect.objectContaining({ id: "w1", kind: "work", store: "project" }));
    expect(matches).toContainEqual(expect.objectContaining({ id: "d1", kind: "decision", store: "hub" }));

    const text = await runCli(fixture, ["search", "Seat"]);
    expect(text.stdout).toContain("w1 (work, open)");
    expect(text.stdout).toContain("[hub] d1 (decision, waiting)");

    const local = await runCli(fixture, ["search", "Seat", "--json", "--local"]);
    expect(JSON.parse(local.stdout).data.matches.map((match: { id: string }) => match.id)).toEqual(["w1"]);

    // From the Hub itself the room is not searched twice.
    const fromHub = await runCliAt(fixture, room, ["search", "Seat", "--json"]);
    const hubIds = JSON.parse(fromHub.stdout).data.matches.map((match: { id: string; store: string }) => `${match.store}:${match.id}`);
    expect(hubIds).toEqual(["project:d1"]);
  });
});

test("578 superseded and retracted memory facts leave the search index at once, in the room and through a project's Hub read", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(
      fixture,
      "feedback_prose.md",
      { name: "prose-over-cards", description: "Ask forks in prose zebra", modified: "2026-06-01T10:00:00.000Z" },
      "Reina asked for prose questions.",
    );
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    const ids = (result: { stdout: string }) =>
      (JSON.parse(result.stdout).data.matches as Array<{ id: string }>).map((match) => match.id);
    expect(ids(await runCliAt(fixture, room, ["search", "zebra", "--json"]))).toEqual(["m1"]);
    expect(ids(await runCli(fixture, ["search", "zebra", "--json"]))).toEqual(["m1"]);

    await writeClaudeFact(
      fixture,
      "feedback_cards.md",
      { name: "ask-with-cards", description: "Ask forks with cards zebra", modified: "2026-06-08T10:00:00.000Z", supersedes: "prose-over-cards" },
      "Reina retracted the prose rule.",
    );
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    // The project's Hub read runs read-only, so it sees only what ingest de-indexed itself.
    expect(ids(await runCli(fixture, ["search", "zebra", "--json"]))).toEqual(["m2"]);
    const text = await runCliAt(fixture, room, ["search", "zebra"]);
    expect(text.stdout).toContain("m2");
    expect(text.stdout).not.toContain("m1");

    expect((await runCliAt(fixture, room, ["memory", "retract", "m2", "--reason", "settled"])).exitCode).toBe(0);
    expect(ids(await runCli(fixture, ["search", "zebra", "--json"]))).toEqual([]);
    expect(ids(await runCliAt(fixture, room, ["search", "zebra", "--json"]))).toEqual([]);
  });
});

test("579 search fails closed when the Hub room cannot be read, --local still answers, and a fresh install searches cleanly", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    expect((await runCliAt(fixture, room, ["decision", "draft", "Seat leases expire", "--rationale", "hub"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "add", "Seat: one role in one pane"])).exitCode).toBe(0);
    expect(JSON.parse((await runCli(fixture, ["search", "Seat", "--json"])).stdout).data.matches).toHaveLength(2);

    await writeFile(join(room, ".maestro", "store.db"), "not a sqlite database");
    const broken = await runCli(fixture, ["search", "Seat", "--json"]);
    expect(broken.exitCode).toBe(1);
    expect(broken.stderr).toContain("HUB_UNAVAILABLE");
    expect(broken.stderr).toContain("--local");
    const local = await runCli(fixture, ["search", "Seat", "--json", "--local"]);
    expect(local.exitCode).toBe(0);
    expect(JSON.parse(local.stdout).data.matches.map((match: { id: string }) => match.id)).toEqual(["w1"]);
  });
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path, SHELL: "/bin/zsh" })).exitCode).toBe(0);
    const searched = await runCli(fixture, ["search", "anything", "--json"]);
    expect(searched.exitCode).toBe(0);
    expect(JSON.parse(searched.stdout).data.matches).toEqual([]);
  });
});

test("580 --limit bounds the combined project-plus-Hub list, project hits first, with one remainder count", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    for (const text of ["Seat lease one", "Seat lease two", "Seat lease three"]) {
      expect((await runCliAt(fixture, room, ["decision", "draft", text, "--rationale", "hub"])).exitCode).toBe(0);
    }
    for (const title of ["Seat one", "Seat two", "Seat three"]) {
      expect((await runCli(fixture, ["work", "add", title])).exitCode).toBe(0);
    }
    const limited = await runCli(fixture, ["search", "Seat", "--limit", "4", "--json"]);
    expect(limited.exitCode).toBe(0);
    const matches = JSON.parse(limited.stdout).data.matches as Array<{ id: string; store: string }>;
    expect(matches).toHaveLength(4);
    expect(matches.map((match) => match.store)).toEqual(["project", "project", "project", "hub"]);
    const text = await runCli(fixture, ["search", "Seat", "--limit", "4"]);
    expect(text.stdout).toContain("2 more; raise --limit to see them");
    expect(text.stdout.split("\n").filter((line) => line.startsWith("[hub]"))).toHaveLength(1);
    const all = await runCli(fixture, ["search", "Seat", "--limit", "10", "--json"]);
    expect(JSON.parse(all.stdout).data.matches).toHaveLength(6);
  });
});

test("611 a buffer fact whose slug takes the generated fact id shape is refused with a reason and memory show still resolves the id row", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(
      fixture,
      "feedback_prose-over-question-cards.md",
      { name: "prose-over-question-cards", description: "Ask forks in prose, not cards", modified: "2026-06-01T10:00:00.000Z" },
      "Reina asked for prose questions.",
    );
    const first = await runCliAt(fixture, room, ["memory", "ingest", "--json"]);
    expect(JSON.parse(first.stdout).data.actions[0]).toMatchObject({ action: "promoted", id: "m1" });

    await writeClaudeFact(
      fixture,
      "feedback_m1.md",
      { name: "m1", description: "A slug that would shadow m1", modified: "2026-06-02T10:00:00.000Z" },
      "Body.",
    );
    const second = await runCliAt(fixture, room, ["memory", "ingest", "--json"]);
    expect(second.exitCode).toBe(0);
    const secondData = JSON.parse(second.stdout).data;
    expect(secondData.counts).toEqual({ promoted: 0, updated: 0, skipped: 1, refused: 1 });
    const refused = secondData.actions.find((action: { slug: string }) => action.slug === "m1");
    expect(refused).toMatchObject({ action: "refused", id: null });
    expect(refused.reason).toContain("m<number>");

    const shown = await runCliAt(fixture, room, ["memory", "show", "m1", "--json"]);
    expect(JSON.parse(shown.stdout).data.fact).toMatchObject({ id: "m1", slug: "prose-over-question-cards" });
  });
});

test("675 memory kind changes a fact's kind, records memory.kind, and re-renders the index from the room and through a project", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    await writeClaudeFact(
      fixture,
      "project_dcg.md",
      { name: "dcg-hook-blocked-commands", description: "Shell patterns the dcg hook blocks", modified: "2026-09-04T00:00:00.000Z", type: "project" },
      "Body.",
    );
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    expect((await runCliAt(fixture, room, ["memory", "render"])).exitCode).toBe(0);
    const index = join(room, "MEMORY.md");
    expect(await readFile(index, "utf8")).not.toContain("- dcg-hook-blocked-commands:");
    const kindEvents = () => {
      const database = new Database(join(room, ".maestro", "store.db"), { readonly: true });
      try {
        return database
          .query<{ payload: string }, []>("SELECT payload FROM event_log WHERE type = 'memory.kind' ORDER BY id")
          .all()
          .map((row) => JSON.parse(row.payload));
      } finally {
        database.close();
      }
    };

    const changed = await runCliAt(fixture, room, ["memory", "kind", "dcg-hook-blocked-commands", "reference"]);
    expect(changed.exitCode).toBe(0);
    expect(changed.stdout).toContain("m1 dcg-hook-blocked-commands kind: project -> reference");
    expect(changed.stdout).toContain("index re-rendered");
    const shown = await runCliAt(fixture, room, ["memory", "show", "m1", "--json"]);
    expect(JSON.parse(shown.stdout).data.fact).toMatchObject({ kind: "reference", state: "active" });
    const rendered = await readFile(index, "utf8");
    expect(rendered).not.toContain("## Project");
    expect(rendered.indexOf("## Reference")).toBeLessThan(rendered.indexOf("- dcg-hook-blocked-commands:"));
    expect((await runCliAt(fixture, room, ["memory", "render", "--check"])).exitCode).toBe(0);
    expect(kindEvents()).toEqual([{ from: "project", slug: "dcg-hook-blocked-commands", to: "reference" }]);

    for (const args of [["m1", "reference"], ["m1", "lore"], ["missing", "user"]]) {
      const refused = await runCliAt(fixture, room, ["memory", "kind", ...args]);
      expect(refused.exitCode).not.toBe(0);
    }
    expect((await runCliAt(fixture, room, ["memory", "kind", "m1", "lore"])).stderr).toContain("INVALID_VALUE");
    expect((await runCliAt(fixture, room, ["memory", "kind", "missing", "user"])).stderr).toContain("NOT_FOUND");
    expect((await runCliAt(fixture, room, ["memory", "retract", "m1", "--reason", "settled"])).exitCode).toBe(0);
    expect((await runCliAt(fixture, room, ["memory", "kind", "m1", "user"])).stderr).toContain("INVALID_STATE");
    expect(kindEvents()).toHaveLength(1);

    await writeClaudeFact(
      fixture,
      "project_other.md",
      { name: "other-rule", description: "Another rule", modified: "2026-09-05T00:00:00.000Z", type: "project" },
      "Body.",
    );
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    const forwarded = await runCli(fixture, ["memory", "kind", "other-rule", "feedback"]);
    expect(forwarded.exitCode).toBe(0);
    expect(forwarded.stdout).toContain("m2 other-rule kind: project -> feedback");
    expect(await readFile(index, "utf8")).toContain("## Feedback");
    expect(kindEvents()).toHaveLength(2);
  });
});

test("676 the session brief names the repository's 8 newest project facts and counts the rest, from the checkout and from a linked worktree, and names none in a repository without them", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const repository = join(fixture.root, "my.repo_dir x", "repo");
    await initializeGitRepository(repository);
    const encoded = `${realpathSync(fixture.root).replace(/[^A-Za-z0-9]/g, "-")}-my-repo-dir-x-repo`;
    const projects = join(fixture.home, ".claude", "projects");
    const own = join(projects, encoded, "memory");
    const sibling = join(projects, `${encoded}-cli`, "memory");
    const scratch = join(fixture.root, "scratchpad", encoded, "memory");
    for (let day = 1; day <= 10; day += 1) {
      const name = `fact-${String(day).padStart(2, "0")}`;
      await writeClaudeFact(
        fixture,
        `project_${name}.md`,
        { name, description: `Project fact ${day}`, modified: `2026-09-${String(day).padStart(2, "0")}T00:00:00.000Z`, type: "project" },
        "Body.",
        own,
      );
    }
    await writeClaudeFact(fixture, "feedback_rule.md", { name: "own-feedback", description: "A rule", modified: "2026-09-20T00:00:00.000Z" }, "Body.", own);
    await writeClaudeFact(fixture, "project_sibling.md", { name: "sibling-fact", description: "Sibling", modified: "2026-09-20T00:00:00.000Z", type: "project" }, "Body.", sibling);
    await writeClaudeFact(fixture, "project_scratch.md", { name: "scratch-fact", description: "Scratch", modified: "2026-09-20T00:00:00.000Z", type: "project" }, "Body.", scratch);
    const ingested = await runCliAt(fixture, room, ["memory", "ingest", "--from", own, "--from", sibling, "--from", scratch, "--json"]);
    expect(JSON.parse(ingested.stdout).data.counts.promoted).toBe(13);

    const expected = "project memory (10): fact-10, fact-09, fact-08, fact-07, fact-06, fact-05, fact-04, fact-03 +2; maestro memory show <slug>";
    const checkout = await runCliAt(fixture, repository, ["brief", "--session"]);
    expect(checkout.exitCode).toBe(0);
    expect(checkout.stdout.split("\n")).toContain(expected);
    for (const slug of ["own-feedback", "sibling-fact", "scratch-fact", "fact-02"]) expect(checkout.stdout).not.toContain(slug);

    const worktree = join(fixture.root, "worktree");
    await addLinkedWorktree(repository, worktree);
    const linked = await runCliAt(fixture, worktree, ["brief", "--session"]);
    expect(linked.exitCode).toBe(0);
    expect(linked.stdout.split("\n")).toContain(expected);

    const other = join(fixture.root, "other");
    await initializeGitRepository(other);
    const none = await runCliAt(fixture, other, ["brief", "--session"]);
    expect(none.exitCode).toBe(0);
    expect(none.stdout).not.toContain("project memory");

    const database = new Database(join(room, ".maestro", "store.db"));
    database.query("UPDATE memory SET project = ? WHERE slug = 'scratch-fact'").run(realpathSync(repository));
    database.query("UPDATE memory SET project = NULL WHERE slug = 'fact-10'").run();
    database.close();
    const byColumn = await runCliAt(fixture, repository, ["brief", "--session"]);
    expect(byColumn.stdout.split("\n")).toContain(
      "project memory (10): scratch-fact, fact-09, fact-08, fact-07, fact-06, fact-05, fact-04, fact-03 +2; maestro memory show <slug>",
    );
  });
});

test("d925 R1 memoryProject keys a Claude project buffer to the one checkout its encoded name decodes to", async () => {
  const tree = realpathSync(await mkdtemp(join(tmpdir(), "maestro-project-")));
  try {
    const home = join(tree, "home");
    const encoded = (path: string) => path.replace(/[^A-Za-z0-9]/g, "-");
    const buffer = (directory: string) => join(home, ".claude", "projects", encoded(directory), "memory", "fact.md");
    for (const directory of ["my-app", "a-b", join("a", "b"), "plain", "linked"]) await mkdir(join(tree, directory), { recursive: true });
    for (const checkout of ["my-app", "a-b"]) await mkdir(join(tree, checkout, ".git"));
    await writeFile(join(tree, "linked", ".git"), "gitdir: /elsewhere/.git/worktrees/linked\n");

    expect(memoryProject(buffer(join(tree, "my-app")))).toBe(join(tree, "my-app"));
    expect(memoryProject(buffer(join(tree, "linked")))).toBe(join(tree, "linked"));
    expect(memoryProject(buffer(join(tree, "a-b")))).toBeNull();
    expect(memoryProject(buffer(join(tree, "plain")))).toBeNull();
    expect(memoryProject(buffer(join(tree, "missing")))).toBeNull();
    expect(memoryProject(join(tree, "scratch", encoded(join(tree, "my-app")), "memory", "fact.md"))).toBeNull();
    expect(memoryProject(join(home, ".claude", "projects", encoded(join(tree, "my-app")), "fact.md"))).toBeNull();
    expect(memoryProject(join(home, ".codex", "memories", "extensions", "ad_hoc", "notes", "fact.md"))).toBeNull();
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
});

test("d925 R1 memory ingest keys a Claude project buffer of a git checkout to it, leaves every other buffer global, and an update recomputes the key", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const checkout = join(fixture.root, "my-app");
    await initializeGitRepository(checkout);
    const plain = join(fixture.root, "plain notes");
    await mkdir(plain, { recursive: true });
    const encoded = (path: string) => realpathSync(path).replace(/[^A-Za-z0-9]/g, "-");
    const projects = join(fixture.home, ".claude", "projects");
    const own = join(projects, encoded(checkout), "memory");
    const loose = join(projects, encoded(plain), "memory");
    const homeLevel = join(projects, encoded(fixture.home), "memory");
    const codex = join(fixture.home, ".codex", "memories", "extensions", "ad_hoc", "notes");
    const modified = "2026-09-04T00:00:00.000Z";
    await writeClaudeFact(fixture, "project_app.md", { name: "app-fact", description: "The app ships weekly", modified, type: "project" }, "Body.", own);
    await writeClaudeFact(fixture, "project_plain.md", { name: "plain-fact", description: "Notes are plain", modified, type: "project" }, "Body.", loose);
    await writeClaudeFact(fixture, "user_home.md", { name: "home-fact", description: "Reina works from home", modified, type: "user" }, "Body.", homeLevel);
    await mkdir(codex, { recursive: true });
    await writeFile(join(codex, "20260810T232139+0700-codex-fact.md"), "# Codex keeps a note\n\n- Body.\n");
    const from = [own, loose, homeLevel, codex].flatMap((directory) => ["--from", directory]);
    expect((await runCliAt(fixture, room, ["memory", "ingest", ...from])).exitCode).toBe(0);

    const show = async (slug: string) => JSON.parse((await runCli(fixture, ["memory", "show", slug, "--json"])).stdout).data.fact;
    expect((await show("app-fact")).project).toBe(realpathSync(checkout));
    for (const slug of ["plain-fact", "home-fact", "codex-fact"]) expect({ slug, project: (await show(slug)).project }).toEqual({ slug, project: null });
    expect((await runCli(fixture, ["memory", "show", "app-fact"])).stdout).toContain(`\nproject: ${realpathSync(checkout)}\n`);
    expect((await runCli(fixture, ["memory", "show", "plain-fact"])).stdout).not.toContain("project: ");

    await initializeGitRepository(plain);
    await writeClaudeFact(fixture, "project_plain.md", { name: "plain-fact", description: "Notes are plain", modified, type: "project" }, "Body, revised.", loose);
    const updated = await runCliAt(fixture, room, ["memory", "ingest", ...from]);
    expect(updated.stdout).toMatch(/^updated m\d+ plain-fact .*body changed$/m);
    expect((await show("plain-fact")).project).toBe(realpathSync(plain));
  });
});

test("d925 R1 a Hub that maestro update has not rebuilt fails memory verbs, prints one brief line, fails search with the fix, and gets no store.db", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const older = await runOlderCliAt(fixture, room, ["decision", "add", "Seat leases expire", "--rationale", "hub-side rule"]);
    expect(older.exitCode).toBe(0);
    await initializeGitRepository(fixture.repo);
    const envelope = (stderr: string) => JSON.parse(stderr.trim().split("\n").at(-1) ?? "{}").error;

    for (const args of [["memory", "list"], ["memory", "show", "any-fact"], ["memory", "list", "--all"], ["memory", "ingest", "--dry-run"]]) {
      const refused = await runCli(fixture, args);
      expect({ args, code: refused.exitCode, error: envelope(refused.stderr).code }).toEqual({ args, code: 1, error: "HUB_NEEDS_UPDATE" });
    }

    const line = "memory: the Hub store has not been rebuilt; run maestro update";
    const brief = await runCli(fixture, ["brief", "--session"]);
    expect(brief.exitCode).toBe(0);
    expect(brief.stdout.split("\n").filter((text) => text.startsWith("memory") || text.startsWith("project memory"))).toEqual([line]);

    const search = await runCli(fixture, ["search", "Seat", "--json"]);
    expect(search.exitCode).toBe(1);
    expect(envelope(search.stderr)).toMatchObject({
      code: "HUB_UNAVAILABLE",
      detail: "its store has not been rebuilt; run maestro update",
      message: `the Hub room at ${room} could not be searched (its store has not been rebuilt; run maestro update); pass --local to search this store only`,
    });
    expect((await runCli(fixture, ["search", "Seat", "--local"])).exitCode).toBe(0);

    const doctor = await runCli(fixture, ["doctor"]);
    expect(`${doctor.stdout}${doctor.stderr}`).toContain(line);

    expect(readdirSync(join(room, ".maestro")).filter((name) => name.startsWith("store.db"))).toEqual([]);
  });
}, 60_000);

test("677 memory ingest and render print the index size in bytes and listed facts, and past 14,336 bytes one advisory line that refuses nothing", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const index = join(room, "MEMORY.md");
    const sizeLine = /^index before ingest: (\d+\.\d)K bytes, 0 listed$/m;
    await writeClaudeFact(fixture, "feedback_one.md", { name: "one", description: "First rule — kept", modified: "2026-06-01T00:00:00.000Z" }, "Body.");
    await writeClaudeFact(
      fixture,
      "project_two.md",
      { name: "two", description: "A project fact", modified: "2026-06-02T00:00:00.000Z", type: "project" },
      "Body.",
    );

    const dry = await runCliAt(fixture, room, ["memory", "ingest", "--dry-run"]);
    expect(dry.exitCode).toBe(0);
    expect(dry.stdout).toMatch(sizeLine);
    expect(dry.stdout).not.toMatch(/^index: /m);

    const ingested = await runCliAt(fixture, room, ["memory", "ingest", "--json"]);
    expect(ingested.exitCode).toBe(0);
    expect(JSON.parse(ingested.stdout).data.index.facts).toBe(1);

    const rendered = await runCliAt(fixture, room, ["memory", "render"]);
    expect(rendered.exitCode).toBe(0);
    const bytes = (await readFile(index)).length;
    const expected = `index: ${(bytes / 1000).toFixed(1)}K bytes, 1 listed`;
    expect(rendered.stdout).toContain("(2 active, 1 listed, ");
    expect(rendered.stdout.trimEnd().split("\n").at(-1)).toBe(expected);
    expect(rendered.stdout).not.toContain("advisory");
    const json = JSON.parse((await runCliAt(fixture, room, ["memory", "render", "--json"])).stdout).data;
    expect(json.index).toEqual({ bytes, facts: 1 });
    const check = await runCliAt(fixture, room, ["memory", "render", "--check"]);
    expect(check.exitCode).toBe(0);
    expect(check.stdout.trimEnd().split("\n").at(-1)).toBe(expected);
    const idle = await runCliAt(fixture, room, ["memory", "ingest"]);
    expect(idle.exitCode).toBe(0);
    expect(idle.stdout.trimEnd().split("\n").at(-1)).toBe(expected);

    for (let n = 0; n < 120; n += 1) {
      await writeClaudeFact(
        fixture,
        `feedback_rule-${n}.md`,
        { name: `rule-${n}`, description: `Rule ${n} ${"word ".repeat(30)}end`, modified: "2026-06-03T00:00:00.000Z" },
        "Body.",
      );
    }
    const grown = await runCliAt(fixture, room, ["memory", "ingest"]);
    expect(grown.exitCode).toBe(0);
    expect(grown.stdout).toContain("promoted 120, updated 0, skipped 2, refused 0");
    expect(grown.stdout).toMatch(/^index re-rendered: .* \(122 active, 121 listed\)$/m);
    const grownBytes = (await readFile(index)).length;
    expect(grownBytes).toBeGreaterThan(14_336);
    const lines = grown.stdout.trimEnd().split("\n");
    expect(lines.at(-2)).toBe(`index: ${(grownBytes / 1000).toFixed(1)}K bytes, 121 listed`);
    expect(lines.filter((line) => line.startsWith("advisory: "))).toEqual(lines.slice(-1));
    expect(lines.at(-1)).toContain("14.3K bytes");
    const again = await runCliAt(fixture, room, ["memory", "render"]);
    expect(again.exitCode).toBe(0);
    expect(again.stdout.split("\n").filter((line) => line.startsWith("advisory: "))).toHaveLength(1);
  });
});

test("678 a kind set with memory kind survives an ingest that updates the fact's body", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const fields = { name: "dcg-hook-blocked-commands", description: "Shell patterns the dcg hook blocks", modified: "2026-09-04T00:00:00.000Z", type: "project" };
    await writeClaudeFact(fixture, "project_dcg.md", fields, "Body.");
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    expect((await runCliAt(fixture, room, ["memory", "render"])).exitCode).toBe(0);
    expect((await runCliAt(fixture, room, ["memory", "kind", "m1", "reference"])).exitCode).toBe(0);

    await writeClaudeFact(fixture, "project_dcg.md", { ...fields, modified: "2026-09-05T00:00:00.000Z" }, "Body, revised.");
    const ingested = await runCliAt(fixture, room, ["memory", "ingest"]);
    expect(ingested.exitCode).toBe(0);
    expect(ingested.stdout).toMatch(/^updated m1 dcg-hook-blocked-commands .*body changed$/m);
    const shown = JSON.parse((await runCliAt(fixture, room, ["memory", "show", "m1", "--json"])).stdout).data.fact;
    expect(shown).toMatchObject({ body: "Body, revised.", kind: "reference", state: "active" });
    expect(await readFile(join(room, "MEMORY.md"), "utf8")).toContain("- dcg-hook-blocked-commands:");
    const database = new Database(join(room, ".maestro", "store.db"), { readonly: true });
    try {
      expect(database.query("SELECT id FROM event_log WHERE type = 'memory.kind'").all()).toHaveLength(1);
    } finally {
      database.close();
    }
  });
});

test("679 search from a project prints a remainder line when the Hub's matches were cut by the limit, and none when they fit", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    for (let n = 1; n <= 6; n += 1) {
      expect((await runCliAt(fixture, room, ["decision", "draft", `Seat lease ${n}`, "--rationale", "hub"])).exitCode).toBe(0);
    }
    const cut = await runCli(fixture, ["search", "Seat"]);
    expect(cut.exitCode).toBe(0);
    const lines = cut.stdout.trimEnd().split("\n");
    expect(lines.filter((line) => line.startsWith("[hub]"))).toHaveLength(5);
    expect(lines.at(-1)).toBe("at least 1 more; raise --limit to see them");
    expect(JSON.parse((await runCli(fixture, ["search", "Seat", "--json"])).stdout).data.matches).toHaveLength(5);

    const fits = await runCli(fixture, ["search", "Seat", "--limit", "6"]);
    expect(fits.exitCode).toBe(0);
    expect(fits.stdout.trimEnd().split("\n").filter((line) => line.startsWith("[hub]"))).toHaveLength(6);
    expect(fits.stdout).not.toContain("more; raise --limit");
  });
});

test("680 memory list --stale lists active facts whose code spans name a maestro verb the binary does not register, refuses when a default plugin is not loaded, and writes nothing", async () => {
  await withFixture(async (fixture) => {
    const room = await hub(fixture);
    const modified = "2026-09-04T00:00:00.000Z";
    await writeClaudeFact(
      fixture,
      "project_dispatch.md",
      { name: "maestro-dispatch-accept-replaced-claim", description: "Peers accept with maestro dispatch accept <id>", modified, type: "project" },
      "Run `maestro dispatch show <id>` first, then maestro dispatch accept.",
    );
    await writeClaudeFact(
      fixture,
      "project_lease.md",
      { name: "lease-exits", description: "A lease has three exits", modified, type: "project" },
      "maestro work start takes it; `maestro work release` hands it back.",
    );
    await writeClaudeFact(
      fixture,
      "feedback_close.md",
      { name: "close-with-check", description: "Close with a check", modified },
      "Run maestro work done <id> --check, find it with maestro search lease, notes live in ~/Code/maestro repo and ~/maestro/WORKFLOW.md.",
    );
    await writeClaudeFact(
      fixture,
      "project_old.md",
      { name: "old-feature-verb", description: "`maestro feature ship` closes a feature", modified, type: "project" },
      "Body.",
    );
    await writeClaudeFact(
      fixture,
      "project_prose.md",
      { name: "maestro-in-prose", description: "What maestro is", modified, type: "project" },
      "maestro is a conductor, and the maestro repo holds its tests.",
    );
    expect((await runCliAt(fixture, room, ["memory", "ingest"])).exitCode).toBe(0);
    const ids = new Map<string, string>(
      JSON.parse((await runCliAt(fixture, room, ["memory", "list", "--json"])).stdout).data.facts
        .map((fact: { id: string; slug: string }) => [fact.slug, fact.id]),
    );
    expect((await runCliAt(fixture, room, ["memory", "retract", "old-feature-verb", "--reason", "gone"])).exitCode).toBe(0);
    expect((await runCliAt(fixture, room, ["memory", "render"])).exitCode).toBe(0);

    const store = join(room, ".maestro", "store.db");
    const events = () => {
      const database = new Database(store, { readonly: true });
      try {
        return (database.query("SELECT COUNT(*) AS n FROM event_log").get() as { n: number }).n;
      } finally {
        database.close();
      }
    };
    const before = events();
    const index = await readFile(join(room, "MEMORY.md"), "utf8");

    const stale = await runCliAt(fixture, room, ["memory", "list", "--stale"]);
    expect(stale.exitCode).toBe(0);
    expect(stale.stdout.trimEnd().split("\n")).toEqual([
      `${ids.get("lease-exits")} lease-exits names: maestro work release`,
      `${ids.get("maestro-dispatch-accept-replaced-claim")} maestro-dispatch-accept-replaced-claim names: maestro dispatch`,
    ]);

    const json = await runCli(fixture, ["memory", "list", "--stale", "--json"]);
    expect(json.exitCode).toBe(0);
    const facts = JSON.parse(json.stdout).data.facts;
    expect(facts.map((fact: { slug: string; names: string[] }) => [fact.slug, fact.names])).toEqual([
      ["lease-exits", ["maestro work release"]],
      ["maestro-dispatch-accept-replaced-claim", ["maestro dispatch"]],
    ]);
    expect(facts[1]).toMatchObject({ id: ids.get("maestro-dispatch-accept-replaced-claim"), kind: "project", state: "active" });
    expect((await runCli(fixture, ["memory", "list", "--stale", "--all"])).stdout).toBe(stale.stdout);

    const observer = await runCli(fixture, ["memory", "list", "--stale"], { MAESTRO_READ_ONLY: "1" });
    expect(observer.exitCode).toBe(1);
    expect(observer.stdout).toBe("");
    expect(observer.stderr).toContain("and install is not loaded");
    expect(observer.stderr).toContain("MAESTRO_READ_ONLY=1");
    expect(observer.stderr).toContain("maestro memory list --stale");
    expect((await runCli(fixture, ["memory", "list"], { MAESTRO_READ_ONLY: "1" })).exitCode).toBe(0);

    await writeFile(join(fixture.repo, ".maestro", "config"), `${JSON.stringify({ plugins: [{ name: "topic", disabled: true }] })}\n`);
    const configured = await runCli(fixture, ["memory", "list", "--stale"]);
    expect(configured.exitCode).toBe(1);
    expect(configured.stdout).toBe("");
    expect(configured.stderr).toContain("topic");
    expect(configured.stderr).toContain("maestro memory list --stale");

    expect(events()).toBe(before);
    expect(await readFile(join(room, "MEMORY.md"), "utf8")).toBe(index);
    expect((await runCliAt(fixture, room, ["memory", "list"])).stdout).toContain("close-with-check");
  });
});
