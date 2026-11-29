import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type CliResult, type Fixture, idFrom, runCli, withFixture } from "./helpers.ts";

test("topic path creates a git-ignored folder under .maestro/topic", async () => {
  await withFixture(async (fixture) => {
    Bun.spawnSync(["git", "init", "-q"], { cwd: fixture.repo });
    Bun.spawnSync(["git", "add", "-A"], { cwd: fixture.repo });
    Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], {
      cwd: fixture.repo,
    });

    const result = await runCli(fixture, ["topic", "path", "sidebar"]);
    expect(result.exitCode).toBe(0);
    const directory = join(fixture.repo, ".maestro", "topic", "sidebar");
    expect(result.stdout.trim()).toBe(join(await realpath(fixture.repo), ".maestro", "topic", "sidebar"));
    expect(existsSync(directory)).toBe(true);

    await writeFile(join(directory, "demo.html"), "<html></html>");
    const status = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=all"], {
      cwd: fixture.repo,
    });
    expect(status.stdout.toString()).not.toContain(".maestro/topic");
  });
});

test("topic path refuses a slug that leaves the topic folder", async () => {
  await withFixture(async (fixture) => {
    for (const slug of ["../escape", "a/b", "."]) {
      const result = await runCli(fixture, ["topic", "path", slug]);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("INVALID_TOPIC_SLUG");
    }
    expect(existsSync(join(fixture.repo, "escape"))).toBe(false);
  });
});

test("topic list prints one line per topic with its file count", async () => {
  await withFixture(async (fixture) => {
    const empty = await runCli(fixture, ["topic", "list"]);
    expect(empty.exitCode).toBe(0);
    expect(empty.stdout).toContain("no topics");

    await runCli(fixture, ["topic", "path", "sidebar"]);
    await runCli(fixture, ["topic", "path", "single"]);
    const directory = join(fixture.repo, ".maestro", "topic", "sidebar");
    await writeFile(join(directory, "demo.html"), "<html></html>");
    await writeFile(join(directory, "shot.png"), "");
    await mkdir(join(directory, "captures"));
    await writeFile(join(directory, "captures", "notes.md"), "");
    const outside = join(fixture.repo, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "a.txt"), "");
    await writeFile(join(outside, "b.txt"), "");
    await symlink(outside, join(directory, "linked"));
    await writeFile(join(fixture.repo, ".maestro", "topic", "single", "only.md"), "");

    const listed = await runCli(fixture, ["topic", "list"]);
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout.trimEnd().split("\n")).toEqual(["sidebar  4 files", "single  1 file"]);
    expect(listed.stdout).not.toContain("demo.html");

    const json = await runCli(fixture, ["topic", "list", "--json"]);
    const parsed = JSON.parse(json.stdout) as { data: { topics: { slug: string; fileCount: number }[] } };
    expect(parsed.data.topics).toEqual([
      expect.objectContaining({ slug: "sidebar", fileCount: 4 }),
      expect.objectContaining({ slug: "single", fileCount: 1 }),
    ]);
    expect(json.stdout).not.toContain("demo.html");
  });
});

const dirOf = async (fixture: Fixture, slug: string) => join(await realpath(fixture.repo), ".maestro", "topic", slug);

function failure(result: CliResult): Record<string, unknown> {
  return (JSON.parse(result.stderr) as { error: Record<string, unknown> }).error;
}

const closeLines = (id: string) => [
  "close:",
  `  maestro work done ${id} --check "<command>"   runs the command and records it; a check that fails leaves the work open`,
  `  maestro work done ${id} --proof "<text>"   records text when no command can show it`,
];

test("d925 R1 topic open scaffolds SPEC.md and VERIFY.md, never over a file, records the topic and links work", async () => {
  await withFixture(async (fixture) => {
    const workId = idFrom(await runCli(fixture, ["work", "add", "build the plan"]));
    const plan = await dirOf(fixture, "plan");
    await runCli(fixture, ["topic", "path", "plan"]);
    await writeFile(join(plan, "SPEC.md"), "# mine\n");

    const opened = await runCli(fixture, ["topic", "open", "plan", "--work", workId]);
    expect({ code: opened.exitCode, stderr: opened.stderr }).toEqual({ code: 0, stderr: "" });
    expect(opened.stdout).toBe(`plan [open] ${plan}\nwrote: ${join(plan, "VERIFY.md")}\nwork: ${workId}\n`);
    expect(await readFile(join(plan, "SPEC.md"), "utf8")).toBe("# mine\n");
    expect(existsSync(join(plan, "NOTES.md"))).toBe(false);
    expect(await readFile(join(plan, "VERIFY.md"), "utf8")).toContain("`maestro topic check plan --final` requires every row's last cell");

    const fresh = await dirOf(fixture, "fresh");
    const second = await runCli(fixture, ["topic", "open", "fresh"]);
    expect(second.stdout).toBe(`fresh [open] ${fresh}\nwrote: ${join(fresh, "SPEC.md")}\nwrote: ${join(fresh, "VERIFY.md")}\n`);
    const spec = await readFile(join(fresh, "SPEC.md"), "utf8");
    expect(spec).toStartWith("# SPEC — fresh\n");
    expect(spec).toContain(
      "## Decisions\n\nThe owner's picks inside this one feature go in DECISIONS.md in this folder; a decision that binds beyond the topic or supersedes an earlier ruling is a store decision listed here by id. Ids only:",
    );
    expect(spec).toContain("`maestro topic show fresh` renders each with its ruling and rejected alternative.");
    expect(spec).toContain("`maestro topic check fresh` checks that every unit has a VERIFY.md row.");
    expect(spec).toContain("ships in this topic beside SPEC.md");
    expect(spec).not.toMatch(/bundle/i);

    const again = await runCli(fixture, ["topic", "open", "plan"]);
    expect(again.exitCode).toBe(1);
    expect(failure(again)).toEqual({
      code: "DUPLICATE",
      message: "topic already exists: plan; read it: maestro topic show plan",
      command: "maestro topic show plan",
      slug: "plan",
    });
    const unknown = await runCli(fixture, ["topic", "open", "stray", "--work", "w9999"]);
    expect(failure(unknown)).toEqual({ code: "NOT_FOUND", message: "work not found: w9999" });
    expect(existsSync(await dirOf(fixture, "stray"))).toBe(false);

    const database = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
    try {
      expect(database.query("SELECT slug, closed_at FROM topics ORDER BY slug").all()).toEqual([
        { slug: "fresh", closed_at: null },
        { slug: "plan", closed_at: null },
      ]);
      expect(database.query("SELECT slug, work_id FROM topic_work").all()).toEqual([{ slug: "plan", work_id: workId }]);
      expect(
        database.query("SELECT type, entity_type, entity_id FROM event_log WHERE type LIKE 'topic.%' ORDER BY id").all(),
      ).toEqual([
        { type: "topic.open", entity_type: "topic", entity_id: "plan" },
        { type: "topic.open", entity_type: "topic", entity_id: "fresh" },
      ]);
    } finally {
      database.close();
    }
  });
}, 30_000);

const planSpec = `# SPEC plan

## Units

### U1: Routing table

Build: replace the Routing section

### U2: Drop the old skill

Build: stop installing the old skill
`;

const planVerify = `# VERIFY plan

| # | Scenario | unit | live | perf | Commit |
|---|----------|------|------|------|--------|
| 1 | U1 routing table | pass | run-1 | n/a | abc1234 |
| 2 | U2 old skill gone | pass | run-2 | n/a | def5678 |
| 3 | anti-goal no third coordinator | rg count 0 | n/a | n/a | def5678 |
`;

test("d925 R1 topic check needs a VERIFY row per SPEC unit, --final a result in every row, on a folder with or without a record", async () => {
  await withFixture(async (fixture) => {
    const plan = await dirOf(fixture, "plan");
    expect((await runCli(fixture, ["topic", "open", "plan"])).exitCode).toBe(0);
    await writeFile(join(plan, "SPEC.md"), planSpec);
    await writeFile(join(plan, "VERIFY.md"), planVerify.replace("| 2 | U2 old skill gone", "| 2 | U21 old skill gone"));
    const missing = await runCli(fixture, ["topic", "check", "plan"]);
    expect(missing.exitCode).toBe(1);
    expect(failure(missing)).toMatchObject({ code: "TOPIC_CHECK_PROBLEMS", problems: [`${join(plan, "VERIFY.md")} U2 is missing a row`] });

    await writeFile(join(plan, "VERIFY.md"), planVerify.replace("| n/a | def5678 |\n| 3", "| n/a |  |\n| 3"));
    expect((await runCli(fixture, ["topic", "check", "plan"])).stdout).toBe("topic check plan: OK (2 units, 3 VERIFY rows)\n");
    const final = await runCli(fixture, ["topic", "check", "plan", "--final"]);
    expect(failure(final)).toMatchObject({ code: "TOPIC_CHECK_PROBLEMS", problems: [`${join(plan, "VERIFY.md")}:6 row has no result`] });

    await writeFile(join(plan, "VERIFY.md"), planVerify);
    expect((await runCli(fixture, ["topic", "check", "plan", "--final"])).stdout).toBe("topic check plan --final: OK (2 units, 3 VERIFY rows)\n");
    expect((await runCli(fixture, ["topic", "close", "plan"])).exitCode).toBe(0);
    await writeFile(join(plan, "VERIFY.md"), "# VERIFY emptied after the close\n");
    expect((await runCli(fixture, ["topic", "check", "plan", "--final"])).stdout).toBe("topic check plan --final: OK (2 units, 3 VERIFY rows)\n");

    const loose = await dirOf(fixture, "loose");
    await runCli(fixture, ["topic", "path", "loose"]);
    await writeFile(join(loose, "SPEC.md"), planSpec);
    await writeFile(join(loose, "VERIFY.md"), planVerify);
    expect((await runCli(fixture, ["topic", "check", "loose", "--final"])).stdout).toBe("topic check loose --final: OK (2 units, 3 VERIFY rows)\n");
    const nothing = await runCli(fixture, ["topic", "check", "nothing"]);
    expect(failure(nothing)).toMatchObject({ code: "NOT_FOUND", message: "topic not found: nothing; run: maestro topic list" });
  });
}, 30_000);

test("d925 R1 topic show prints the named files, the other file names, work and decisions, open, closed and folder-only", async () => {
  await withFixture(async (fixture) => {
    const workId = idFrom(await runCli(fixture, ["work", "add", "build the plan"]));
    const decision = idFrom(await runCli(fixture, ["decision", "add", "use CSV", "--work", workId]));
    const plan = await dirOf(fixture, "plan");
    expect((await runCli(fixture, ["topic", "open", "plan", "--work", workId])).exitCode).toBe(0);
    await writeFile(join(plan, "SPEC.md"), "# SPEC plan\n\n- hub:d4\n");
    await writeFile(join(plan, "VERIFY.md"), "# VERIFY plan\n");
    await writeFile(join(plan, "DECISIONS.md"), "- the owner picked CSV\n");
    await writeFile(join(plan, "NOTES.md"), "free notes\n");
    await writeFile(join(plan, "demo.html"), "<html></html>");
    await mkdir(join(plan, "captures"));
    await writeFile(join(plan, "captures", "shot.png"), "");
    const hubStore = join(fixture.home, "maestro", ".maestro", "store.db");
    const hubLine = `hub:d4 not readable: the Hub store ${hubStore} does not exist; run maestro install once`;
    const tail = ["--- work", `${workId} [open] build the plan`, "--- decisions", `${decision} [locked] use CSV`, hubLine];

    const shown = await runCli(fixture, ["topic", "show", "plan"]);
    expect({ code: shown.exitCode, stderr: shown.stderr }).toEqual({ code: 0, stderr: "" });
    expect(shown.stdout).toBe([
      `plan [open] ${plan}`,
      "--- SPEC.md", "# SPEC plan", "", "- hub:d4",
      "--- VERIFY.md", "# VERIFY plan",
      "--- DECISIONS.md", "- the owner picked CSV",
      "--- files", "NOTES.md", "captures/shot.png", "demo.html",
      ...tail,
    ].join("\n") + "\n");

    const closed = await runCli(fixture, ["topic", "close", "plan"]);
    expect(closed.stdout).toBe(`plan [closed] ${plan}\nsnapshot: SPEC.md, VERIFY.md, NOTES.md, DECISIONS.md\n`);
    await writeFile(join(plan, "SPEC.md"), "# SPEC edited after the close\n");
    await writeFile(join(plan, "DECISIONS.md"), "- edited after the close\n");
    const afterClose = await runCli(fixture, ["topic", "show", "plan"]);
    expect(afterClose.stdout).toBe([
      `plan [closed] ${plan}`,
      "--- SPEC.md", "# SPEC plan", "", "- hub:d4",
      "--- NOTES.md", "free notes",
      "--- VERIFY.md", "# VERIFY plan",
      "--- DECISIONS.md", "- the owner picked CSV",
      "--- files", "captures/shot.png", "demo.html",
      ...tail,
    ].join("\n") + "\n");

    await rm(plan, { recursive: true });
    const gone = await runCli(fixture, ["topic", "show", "plan"]);
    expect(gone.stdout).toBe([
      `plan [closed] ${plan}`,
      "--- SPEC.md", "# SPEC plan", "", "- hub:d4",
      "--- NOTES.md", "free notes",
      "--- VERIFY.md", "# VERIFY plan",
      "--- DECISIONS.md", "- the owner picked CSV",
      ...tail,
    ].join("\n") + "\n");
    expect(JSON.parse((await runCli(fixture, ["topic", "show", "plan", "--json"])).stdout).data.topic).toMatchObject({
      decisionsSnapshot: "- the owner picked CSV\n",
    });
    const again = await runCli(fixture, ["topic", "close", "plan"]);
    expect(failure(again)).toMatchObject({ code: "INVALID_STATE", message: "plan is closed" });

    const loose = await dirOf(fixture, "loose");
    await runCli(fixture, ["topic", "path", "loose"]);
    await writeFile(join(loose, "SPEC.md"), "# loose spec\n");
    await writeFile(join(loose, "other.txt"), "");
    expect((await runCli(fixture, ["topic", "show", "loose"])).stdout).toBe(
      `loose [folder] ${loose}\n--- SPEC.md\n# loose spec\n--- files\nother.txt\n`,
    );
    const json = JSON.parse((await runCli(fixture, ["topic", "show", "loose", "--json"])).stdout).data;
    expect(json).toMatchObject({ slug: "loose", state: "folder", directory: loose, files: ["other.txt"], workIds: [] });
    const unclosable = await runCli(fixture, ["topic", "close", "loose"]);
    expect(failure(unclosable)).toMatchObject({ code: "NOT_FOUND", message: "topic not open: loose; open it with: maestro topic open loose" });
    expect(failure(await runCli(fixture, ["topic", "show", "nothing"]))).toMatchObject({
      code: "NOT_FOUND",
      message: "topic not found: nothing; run: maestro topic list",
    });
  });
}, 30_000);

test("d925 R1 topic list marks recorded topics open or closed with their work, keeps a closed topic whose folder is gone, and --open lists open recorded topics", async () => {
  await withFixture(async (fixture) => {
    const first = idFrom(await runCli(fixture, ["work", "add", "first"]));
    const second = idFrom(await runCli(fixture, ["work", "add", "second"]));
    expect((await runCli(fixture, ["topic", "open", "alpha", "--work", first, "--work", second])).exitCode).toBe(0);
    expect((await runCli(fixture, ["topic", "open", "beta"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["topic", "open", "gone", "--work", first])).exitCode).toBe(0);
    expect((await runCli(fixture, ["topic", "close", "gone"])).exitCode).toBe(0);
    await rm(await dirOf(fixture, "gone"), { recursive: true });
    expect((await runCli(fixture, ["topic", "open", "shut"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["topic", "close", "shut"])).exitCode).toBe(0);
    await runCli(fixture, ["topic", "path", "loose"]);
    await writeFile(join(await dirOf(fixture, "loose"), "a.md"), "");

    const listed = await runCli(fixture, ["topic", "list"]);
    expect(listed.stdout).toBe([
      `alpha  2 files [open] work: ${first}, ${second}`,
      "beta  2 files [open]",
      `gone  no folder [closed] work: ${first}`,
      "loose  1 file",
      "shut  2 files [closed]",
    ].join("\n") + "\n");
    expect((await runCli(fixture, ["topic", "list", "--open"])).stdout).toBe(
      `alpha  2 files [open] work: ${first}, ${second}\nbeta  2 files [open]\n`,
    );
    const json = JSON.parse((await runCli(fixture, ["topic", "list", "--json"])).stdout).data.topics;
    expect(json.map((topic: Record<string, unknown>) => [topic.slug, topic.fileCount, topic.state, topic.workIds])).toEqual([
      ["alpha", 2, "open", [first, second]],
      ["beta", 2, "open", []],
      ["gone", null, "closed", [first]],
      ["loose", 1, null, []],
      ["shut", 2, "closed", []],
    ]);
  });
}, 30_000);

test("d925 R1 the last open linked work item done closes its topic with a snapshot; a cancelled item does not hold it open", async () => {
  await withFixture(async (fixture) => {
    const ids: string[] = [];
    for (const title of ["first", "second", "dropped", "filled"]) ids.push(idFrom(await runCli(fixture, ["work", "add", title])));
    const [w1, w2, w3, w4] = ids as [string, string, string, string];
    expect((await runCli(fixture, ["topic", "open", "plan", "--work", w1, "--work", w2, "--work", w3])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "cancel", w3, "--reason", "not needed"])).exitCode).toBe(0);

    expect((await runCli(fixture, ["work", "done", w1, "--proof", "first done"])).stdout).toBe(`${w1} done\n`);
    expect((await runCli(fixture, ["topic", "list", "--open"])).stdout).toContain("plan  2 files [open]");
    const plan = await dirOf(fixture, "plan");
    await writeFile(join(plan, "DECISIONS.md"), "- picked\n");
    const last = await runCli(fixture, ["work", "done", w2, "--proof", "second done"]);
    expect(last.stderr).toBe("");
    expect(last.stdout).toBe(`${w2} done\ntopic plan closed; 1 VERIFY row has no result\n`);
    await rm(join(plan, "DECISIONS.md"));
    const shown = await runCli(fixture, ["topic", "show", "plan"]);
    expect(shown.stdout).toStartWith("plan [closed] ");
    expect(shown.stdout).toContain("--- VERIFY.md\n# VERIFY — plan");
    expect(shown.stdout).toContain("--- DECISIONS.md\n- picked\n");

    const filled = await dirOf(fixture, "filled");
    expect((await runCli(fixture, ["topic", "open", "filled", "--work", w4])).exitCode).toBe(0);
    await writeFile(join(filled, "VERIFY.md"), planVerify);
    expect((await runCli(fixture, ["work", "done", w4, "--proof", "done"])).stdout).toBe(`${w4} done\ntopic filled closed\n`);
    expect(JSON.parse((await runCli(fixture, ["topic", "show", "filled", "--json"])).stdout).data.topic.decisionsSnapshot).toBeNull();
  });
}, 30_000);

test("d925 R1 work show lists each open topic linked to the item with its named files and VERIFY count", async () => {
  await withFixture(async (fixture) => {
    const workId = idFrom(await runCli(fixture, ["work", "add", "build the plan"]));
    const plan = await dirOf(fixture, "plan");
    const bare = await dirOf(fixture, "bare");
    expect((await runCli(fixture, ["topic", "open", "plan", "--work", workId])).exitCode).toBe(0);
    expect((await runCli(fixture, ["topic", "open", "bare", "--work", workId])).exitCode).toBe(0);
    await writeFile(join(plan, "VERIFY.md"), planVerify.replace("| n/a | abc1234 |", "| n/a |  |"));
    await writeFile(join(plan, "DECISIONS.md"), "- picked\n");
    await rm(join(bare, "VERIFY.md"));
    await runCli(fixture, ["work", "note", workId, "a plain note"]);

    const shown = await runCli(fixture, ["work", "show", workId]);
    expect(shown.stdout).toBe([
      `${workId} [open] build the plan`,
      "acceptance: none recorded",
      "authority: none recorded: ask before editing",
      "checkpoint: none recorded",
      "topic: bare",
      "  SPEC.md",
      "topic: plan",
      "  SPEC.md",
      "  VERIFY.md",
      "  DECISIONS.md",
      "topic check: 2 of 3 VERIFY rows have a result",
      "note: a plain note",
      ...closeLines(workId),
    ].join("\n") + "\n");
    const json = JSON.parse((await runCli(fixture, ["work", "show", workId, "--json"])).stdout).data;
    expect(json.topics).toEqual([
      { slug: "bare", directory: bare, files: ["SPEC.md"], verifyRows: 0, verifyFilled: 0 },
      { slug: "plan", directory: plan, files: ["SPEC.md", "VERIFY.md", "DECISIONS.md"], verifyRows: 3, verifyFilled: 2 },
    ]);

    expect((await runCli(fixture, ["topic", "close", "bare"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "show", workId])).stdout).not.toContain("topic: bare");
  });
}, 30_000);
