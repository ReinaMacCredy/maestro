import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { idFrom, runCli, setPlugin, withFixture, type Fixture } from "./helpers.ts";

async function add(fixture: Fixture, title: string, extra: string[] = [], env = {}) {
  return runCli(fixture, ["work", "add", title, ...extra], env);
}

test("463 policy-work-budget ships disabled: open work items pile up until it is enabled", async () => {
  await withFixture(async (fixture) => {
    for (let index = 1; index <= 5; index += 1) {
      expect((await add(fixture, `finding ${index}`)).exitCode).toBe(0);
    }
    const plugins = await runCli(fixture, ["plugin", "list"]);
    expect(plugins.stdout).toMatch(/policy-work-budget.*disabled/);
    expect(plugins.stdout).not.toMatch(/policy-work-budget[^\n]*session/);

    expect((await runCli(fixture, ["plugin", "enable", "policy-work-budget"])).exitCode).toBe(0);
    const refused = await add(fixture, "finding 6");
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain("GATE_BLOCKED");
    expect(refused.stderr).toContain("policy-work-budget");
  });
});

test("464 the fourth open work item is refused and the error names the two exits", async () => {
  await withFixture(async (fixture) => {
    await setPlugin(fixture, "policy-work-budget", false);
    const ids: string[] = [];
    for (let index = 1; index <= 3; index += 1) {
      const added = await add(fixture, `finding ${index}`);
      expect(added.exitCode).toBe(0);
      ids.push(idFrom(added));
    }
    const refused = await add(fixture, "finding 4");
    expect(refused.exitCode).not.toBe(0);
    const envelope = JSON.parse(refused.stderr) as {
      error: { code: string; origin?: string; message: string; blockers?: Array<{ id: string }> };
    };
    expect(envelope.error.code).toBe("GATE_BLOCKED");
    expect(envelope.error.origin).toBe("policy-work-budget");
    for (const id of ids) expect(envelope.error.message).toContain(id);
    expect(envelope.error.message).toContain("maestro work done");
    expect(envelope.error.message).toContain("maestro work cancel");
    expect(envelope.error.blockers?.map((blocker) => blocker.id)).toEqual(ids);
  });
});

test("465 a rotated session id and --parent do not free a slot", async () => {
  await withFixture(async (fixture) => {
    await setPlugin(fixture, "policy-work-budget", false);
    const first = idFrom(await add(fixture, "finding 1"));
    expect((await add(fixture, "finding 2")).exitCode).toBe(0);
    expect((await add(fixture, "finding 3")).exitCode).toBe(0);

    const rotated = await add(fixture, "finding 4", [], { MAESTRO_SESSION_ID: "another-session" });
    expect(rotated.exitCode).not.toBe(0);
    expect(rotated.stderr).toContain("policy-work-budget");

    const child = await add(fixture, "finding 4 as child", ["--parent", first]);
    expect(child.exitCode).not.toBe(0);
    expect(child.stderr).toContain("policy-work-budget");
  });
});

test("466 an open work item counts against the budget, and a cancelled or done item frees a slot", async () => {
  await withFixture(async (fixture) => {
    await setPlugin(fixture, "policy-work-budget", false);
    const active = idFrom(await add(fixture, "being worked"));
    const second = idFrom(await add(fixture, "open 1"));
    const third = idFrom(await add(fixture, "open 2"));
    const refused = await add(fixture, "open 3");
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain(active);
    expect(refused.stderr).toContain(`the store already holds 3 open work items: ${active}, ${second}, ${third}; finish or cancel one first: maestro work done <id> | maestro work cancel <id> --reason \\"<why>\\"`);

    expect((await runCli(fixture, ["work", "cancel", third, "--reason", "fixture"])).exitCode).toBe(0);
    expect((await add(fixture, "open 3")).exitCode).toBe(0);
    expect((await add(fixture, "open 4")).exitCode).not.toBe(0);
    expect((await runCli(fixture, ["work", "done", second, "--proof", "fixture"])).exitCode).toBe(0);
    expect((await add(fixture, "open 4")).exitCode).toBe(0);
  });
});

test("467 breakdown proceeds interleaved: the third child is refused until a sibling is done", async () => {
  await withFixture(async (fixture) => {
    await setPlugin(fixture, "policy-work-budget", false);
    const parent = idFrom(await add(fixture, "feature"));
    const first = idFrom(await add(fixture, "child 1", ["--parent", parent]));
    expect((await add(fixture, "child 2", ["--parent", parent])).exitCode).toBe(0);
    const refused = await add(fixture, "child 3", ["--parent", parent]);
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain("policy-work-budget");

    expect((await runCli(fixture, ["work", "done", first, "--proof", "fixture"])).exitCode).toBe(0);
    expect((await add(fixture, "child 3", ["--parent", parent])).exitCode).toBe(0);
  });
});

test("468 the budget reads its limit from the plugin config", async () => {
  await withFixture(async (fixture) => {
    await writeFile(
      join(fixture.repo, ".maestro", "config"),
      `${JSON.stringify({ plugins: [{ name: "policy-work-budget", disabled: false, config: { limit: 1 } }] })}\n`,
    );
    expect((await add(fixture, "only one")).exitCode).toBe(0);
    const refused = await add(fixture, "a second");
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain("policy-work-budget");
  });
});

test("479 cancelling a parent cascades through mutable descendants and frees their work budget", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(await add(fixture, "cascade parent"));
    const activeChild = idFrom(await add(fixture, "active child", ["--parent", parent]));
    const doneChild = idFrom(await add(fixture, "done child", ["--parent", parent]));
    const cancelledChild = idFrom(
      await add(fixture, "cancelled child", ["--parent", parent]),
    );
    const doneSession = { MAESTRO_SESSION_ID: "done-child", MAESTRO_SESSION_PID: String(process.pid) };

    const openGrandchild = idFrom(
      await add(fixture, "open grandchild", ["--parent", activeChild]),
    );
    expect(
      (
        await runCli(
          fixture,
          ["work", "done", doneChild, "--proof", "finished: fixture"],
          doneSession,
        )
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(fixture, [
          "work", "cancel", cancelledChild, "--reason", "already settled",
        ])
      ).exitCode,
    ).toBe(0);

    await setPlugin(fixture, "policy-work-budget", false);
    expect((await add(fixture, "blocked before cascade")).exitCode).not.toBe(0);

    const reason = "parent no longer needed";
    expect(
      (await runCli(fixture, ["work", "cancel", parent, "--reason", reason])).exitCode,
    ).toBe(0);

    const shown = async (id: string) => {
      const result = await runCli(fixture, ["work", "show", id, "--json"]);
      expect(result.exitCode).toBe(0);
      return (JSON.parse(result.stdout) as {
        data: { work: { cancelReason: string | null; state: string } };
      }).data.work;
    };
    expect(await shown(parent)).toMatchObject({ state: "cancelled", cancelReason: reason });
    for (const id of [activeChild, openGrandchild]) {
      expect(await shown(id)).toMatchObject({
        state: "cancelled",
        cancelReason: `parent ${parent} cancelled: ${reason}`,
      });
    }
    expect(await shown(doneChild)).toMatchObject({ state: "done", cancelReason: null });
    expect(await shown(cancelledChild)).toMatchObject({
      state: "cancelled",
      cancelReason: "already settled",
    });

    const listed = await runCli(fixture, ["work", "list"]);
    expect(listed.exitCode).toBe(0);
    for (const id of [parent, activeChild, openGrandchild, doneChild, cancelledChild]) {
      expect(listed.stdout).not.toContain(id);
    }

    expect((await add(fixture, "freed slot one")).exitCode).toBe(0);
    expect((await add(fixture, "freed slot two")).exitCode).toBe(0);
    expect((await add(fixture, "freed slot three")).exitCode).toBe(0);
    expect((await add(fixture, "blocked after three freed slots")).exitCode).not.toBe(0);

    const database = new Database(join(fixture.repo, ".maestro", "store.db"), {
      readonly: true,
    });
    const events = database
      .query<{ entity_id: string; payload: string }, []>(
        "SELECT entity_id, payload FROM event_log WHERE type = 'work.cancel' ORDER BY id",
      )
      .all()
      .filter((event) => [parent, activeChild, openGrandchild, doneChild, cancelledChild].includes(event.entity_id));
    database.close();
    expect(events.map((event) => event.entity_id)).toEqual([
      cancelledChild,
      parent,
      activeChild,
      openGrandchild,
    ]);
    expect(events.map((event) => JSON.parse(event.payload).reason)).toEqual([
      "already settled",
      reason,
      `parent ${parent} cancelled: ${reason}`,
      `parent ${parent} cancelled: ${reason}`,
    ]);
  });
});

test("d925 R9, R10 a config entry under the former name policy-card-budget keeps its effect, and enable and disable rewrite it under the current name", async () => {
  await withFixture(async (fixture) => {
    const repoConfig = join(fixture.repo, ".maestro", "config");
    await writeFile(
      repoConfig,
      `${JSON.stringify({ plugins: [{ name: "policy-card-budget", disabled: false, config: { limit: 1 } }] })}\n`,
    );
    expect((await add(fixture, "only one")).exitCode).toBe(0);
    const refused = await add(fixture, "a second");
    expect(refused.exitCode).not.toBe(0);
    expect(JSON.parse(refused.stderr).error.origin).toBe("policy-work-budget");

    const plugins = await runCli(fixture, ["plugin", "list"]);
    expect(plugins.stdout).toMatch(/^policy-work-budget\tbuilt-in\tactive\t/m);
    expect(plugins.stdout).not.toContain("policy-card-budget");

    expect((await runCli(fixture, ["plugin", "disable", "policy-work-budget"])).exitCode).toBe(0);
    expect(JSON.parse(await readFile(repoConfig, "utf8"))).toEqual({
      plugins: [{ name: "policy-work-budget", disabled: true, config: { limit: 1 } }],
    });
    expect((await add(fixture, "a second")).exitCode).toBe(0);
    expect((await runCli(fixture, ["plugin", "enable", "policy-work-budget"])).exitCode).toBe(0);
    expect(JSON.parse(await readFile(repoConfig, "utf8"))).toEqual({
      plugins: [{ name: "policy-work-budget", disabled: false, config: { limit: 1 } }],
    });
    expect((await add(fixture, "a third")).exitCode).not.toBe(0);
  });

  await withFixture(async (fixture) => {
    await mkdir(join(fixture.home, ".maestro"), { recursive: true });
    await writeFile(
      join(fixture.home, ".maestro", "config"),
      `${JSON.stringify({ plugins: [{ name: "policy-card-budget", disabled: false }] })}\n`,
    );
    for (let index = 1; index <= 3; index += 1) expect((await add(fixture, `finding ${index}`)).exitCode).toBe(0);
    expect((await add(fixture, "finding 4")).stderr).toContain("policy-work-budget");

    await writeFile(
      join(fixture.repo, ".maestro", "config"),
      `${JSON.stringify({ plugins: [{ name: "policy-card-budget", disabled: true }] })}\n`,
    );
    expect((await add(fixture, "finding 4")).exitCode).toBe(0);
    expect((await runCli(fixture, ["plugin", "list"])).stdout).toMatch(/^policy-work-budget\tbuilt-in\tdisabled\t/m);

    await writeFile(
      join(fixture.home, ".maestro", "config"),
      `${JSON.stringify({ plugins: [{ name: "policy-work-budget", disabled: false }] })}\n`,
    );
    expect((await add(fixture, "finding 5")).exitCode).toBe(0);

    expect((await runCli(fixture, ["plugin", "enable", "policy-card-budget"])).stdout).toBe("policy-work-budget enabled\n");
    expect(JSON.parse(await readFile(join(fixture.repo, ".maestro", "config"), "utf8"))).toEqual({
      plugins: [{ name: "policy-work-budget", disabled: false }],
    });
    expect((await add(fixture, "finding 6")).exitCode).not.toBe(0);
  });
});
