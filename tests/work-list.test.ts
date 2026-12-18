import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { closeFactsBaseTree, idFrom, runCli, runTreeCliAt, withFixture, type Fixture } from "./helpers.ts";

async function add(fixture: Fixture, title: string, extra: string[] = []): Promise<string> {
  return idFrom(await runCli(fixture, ["work", "add", title, ...extra]));
}

interface Seeded {
  chore: string;
  dropped: string;
  offByOne: string;
  parent: string;
  reader: string;
  waiting: string;
}

async function seed(fixture: Fixture): Promise<Seeded> {
  const parent = await add(fixture, "parser rewrite");
  const reader = await add(fixture, "split the reader", ["--parent", parent]);
  const offByOne = await add(fixture, "fix the off-by-one", ["--parent", parent]);
  const waiting = await add(fixture, "wait for the reader", ["--parent", parent]);
  const chore = await add(fixture, "old chore");
  const dropped = await add(fixture, "dropped idea");
  expect((await runCli(fixture, ["work", "done", chore, "--proof", "finished"])).exitCode).toBe(0);
  expect((await runCli(fixture, ["work", "cancel", dropped, "--reason", "not needed"])).exitCode).toBe(0);
  return { parent, reader, offByOne, waiting, chore, dropped };
}

test("work list prints open items in tree order with gates and a count line (d893, d896)", async () => {
  await withFixture(async (fixture) => {
    const { parent, reader, offByOne, waiting } = await seed(fixture);

    const listed = await runCli(fixture, ["work", "list"]);
    expect(listed.exitCode).toBe(0);
    const lines = listed.stdout.split("\n");
    expect(lines[1]).toStartWith(
      `  gated by policy-breakdown: ${parent} has open children: ${reader}, ${offByOne}, ${waiting}; it closes when every child is done or cancelled: maestro work show ${reader}`,
    );
    expect([lines[0], ...lines.slice(2)]).toEqual([
      `${parent} [open] parser rewrite`,
      `  ${reader} [open] split the reader`,
      `  ${offByOne} [open] fix the off-by-one`,
      `  ${waiting} [open] wait for the reader`,
      "1 done (1 by text), 1 cancelled not shown; maestro work list --all",
      "",
    ]);
  });
});

test("work list --all lists every item with the same detail and no count line (d893)", async () => {
  await withFixture(async (fixture) => {
    const { parent, reader, waiting, chore, dropped } = await seed(fixture);

    const listed = await runCli(fixture, ["work", "list", "--all"]);
    expect(listed.exitCode).toBe(0);
    const lines = listed.stdout.trimEnd().split("\n");
    expect(lines).toContain(`${chore} [done, text] old chore`);
    expect(lines).toContain(`${dropped} [cancelled] dropped idea`);
    expect(lines).toContain(`  ${reader} [open] split the reader`);
    expect(lines).toContain(`  ${waiting} [open] wait for the reader`);
    expect(lines[1]).toStartWith(`  gated by policy-breakdown: ${parent} has open children`);
    expect(listed.stdout).not.toContain("not shown");
  });
});

test("work list --parent lists the children of one item in every state (d893)", async () => {
  await withFixture(async (fixture) => {
    const { parent, reader, offByOne, waiting } = await seed(fixture);
    expect((await runCli(fixture, ["work", "cancel", offByOne, "--reason", "folded in"])).exitCode).toBe(0);

    const listed = await runCli(fixture, ["work", "list", "--parent", parent]);
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toBe([
      `${reader} [open] split the reader`,
      `${offByOne} [cancelled] fix the off-by-one`,
      `${waiting} [open] wait for the reader`,
      "",
    ].join("\n"));

    const childless = await runCli(fixture, ["work", "list", "--parent", reader]);
    expect(childless.stdout).toBe(`${reader} has no children; add one: maestro work add "<title>" --parent ${reader}\n`);

    const missing = await runCli(fixture, ["work", "list", "--parent", "w99"]);
    expect(missing.exitCode).not.toBe(0);
    expect(missing.stderr).toContain("NOT_FOUND");
    expect(missing.stderr).toContain("maestro work list");
  });
});

test("work list prints only the count line when nothing is open (d896)", async () => {
  await withFixture(async (fixture) => {
    const finished = await add(fixture, "finished elsewhere");
    expect((await runCli(fixture, ["work", "list"])).stdout).toBe(`${finished} [open] finished elsewhere\n`);
    expect((await runCli(fixture, ["work", "done", finished, "--proof", "taken over"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "list"])).stdout).toBe("1 done (1 by text) not shown; maestro work list --all\n");
  });
});

test("work list --json keeps every work field and adds gate and counts (d893)", async () => {
  await withFixture(async (fixture) => {
    const { parent, reader, waiting, offByOne } = await seed(fixture);

    const result = await runCli(fixture, ["work", "list", "--json"]);
    expect(result.exitCode).toBe(0);
    const data = (JSON.parse(result.stdout) as {
      data: { counts: Record<string, number>; works: Array<Record<string, unknown>> };
    }).data;
    expect(data.counts).toEqual({ open: 4, done: 1, cancelled: 1 });
    expect(data.works.map((work) => work.id)).toEqual([parent, reader, offByOne, waiting]);
    for (const work of data.works) {
      expect(Object.keys(work).sort()).toEqual([
        "acceptance", "authority", "cancelReason", "cancelledAt", "checkCommand", "checkExit", "checkpoint", "checks", "createdAt",
        "doneCommit", "gate", "grade", "id", "parentId", "proof", "proofKind", "state", "statedCheck", "statedExit", "statement", "title",
        "updatedAt", "verdict", "verdictAt", "verdictText",
      ]);
    }
    const byId = new Map(data.works.map((work) => [work.id, work]));
    expect(byId.get(parent)?.gate).toEqual({
      command: expect.any(String),
      origin: "policy-breakdown",
      reason: expect.stringContaining(`${parent} has open children`),
    });
    expect(byId.get(offByOne)).toEqual(expect.objectContaining({ gate: null }));
  });
});

test("work list works under MAESTRO_READ_ONLY=1 and ready is gone (d896)", async () => {
  await withFixture(async (fixture) => {
    const { reader } = await seed(fixture);

    const observed = await runCli(fixture, ["work", "list"], { MAESTRO_READ_ONLY: "1" });
    expect(observed.exitCode).toBe(0);
    expect(observed.stdout).toContain(`${reader} [open] split the reader`);

    const ready = await runCli(fixture, ["ready"]);
    expect(ready.exitCode).not.toBe(0);
    expect((await runCli(fixture, ["help"])).stdout).not.toMatch(/^ {2}ready /m);

    const brief = await runCli(fixture, ["brief", "--session"]);
    expect(brief.stdout).toContain("maestro work list shows what is open");
    expect(brief.stdout).not.toContain("maestro ready");
  });

  await withFixture(async (fixture) => {
    const tree = await closeFactsBaseTree();
    for (const args of [["work", "add", "closed before the close facts"], ["work", "done", "w1", "--proof", "read it"]]) {
      expect((await runTreeCliAt(fixture, tree, fixture.repo, args)).exitCode).toBe(0);
    }
    const workColumns = () => {
      const database = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
      try {
        return database.query<{ name: string }, []>("PRAGMA table_info(work)").all().map((column) => column.name);
      } finally {
        database.close();
      }
    };
    expect(workColumns()).not.toContain("verdict_at");

    for (const args of [["work", "list", "--all"], ["work", "list"]]) {
      const observed = await runCli(fixture, args, { MAESTRO_READ_ONLY: "1" });
      expect({ args, code: observed.exitCode, stderr: observed.stderr }).toEqual({ args, code: 0, stderr: "" });
      expect(observed.stdout).toBe(args.includes("--all")
        ? "w1 [done, text] closed before the close facts\n"
        : "1 done (1 by text) not shown; maestro work list --all\n");
    }
    expect(workColumns()).not.toContain("verdict_at");
  });
}, 60_000);

test("decision list prints the 20 most recently updated with the total; --all and --work reach the rest (d893)", async () => {
  await withFixture(async (fixture) => {
    const work = await add(fixture, "decision anchor");
    for (let index = 1; index <= 22; index += 1) {
      expect((await runCli(fixture, ["decision", "draft", `choice ${index}`])).exitCode).toBe(0);
    }
    const linked = idFrom(await runCli(fixture, ["decision", "draft", "linked choice", "--work", work]));
    expect((await runCli(fixture, ["decision", "draft", "d2", "choice 2 revised"])).exitCode).toBe(0);

    const listed = await runCli(fixture, ["decision", "list"]);
    expect(listed.exitCode).toBe(0);
    const lines = listed.stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(21);
    expect(lines[0]).toBe("d2 [waiting] choice 2 revised");
    expect(lines[1]).toBe(`${linked} [waiting] linked choice`);
    expect(lines[2]).toBe("d22 [waiting] choice 22");
    expect(lines[19]).toBe("d5 [waiting] choice 5");
    expect(lines[20]).toBe("showing 20 of 23; maestro decision list --all");

    const json = JSON.parse((await runCli(fixture, ["decision", "list", "--json"])).stdout) as {
      data: { decisions: Array<{ id: string }>; total: number };
    };
    expect(json.data.total).toBe(23);
    expect(json.data.decisions).toHaveLength(20);

    const all = await runCli(fixture, ["decision", "list", "--all"]);
    const allLines = all.stdout.trimEnd().split("\n");
    expect(allLines).toHaveLength(23);
    expect(allLines[0]).toBe("d1 [waiting] choice 1");
    expect(allLines[22]).toBe(`${linked} [waiting] linked choice`);

    const byWork = await runCli(fixture, ["decision", "list", "--work", work]);
    expect(byWork.stdout).toBe(`${linked} [waiting] linked choice\n`);
    const unknown = await runCli(fixture, ["decision", "list", "--work", "w99"]);
    expect(unknown.stderr).toContain("NOT_FOUND");
  });
});
