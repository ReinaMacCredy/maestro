import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { idFrom, runCli, runCliAt, runOlderCliAt, withFixture } from "./helpers.ts";

test("403 uninstall leaves the registry alone, and hub forget removes only the repository's absolute line", async () => {
  await withFixture(async (fixture) => {
    const installed = await runCli(fixture, ["install"]);
    expect(installed.exitCode).toBe(0);
    const registry = join(fixture.home, "maestro", "registry");
    const otherRepo = join(fixture.root, "other-repo");
    await writeFile(registry, `${fixture.repo}\n${otherRepo}\n`);

    const uninstalled = await runCli(fixture, ["uninstall"]);
    expect(uninstalled.exitCode).toBe(0);
    expect(await readFile(registry, "utf8")).toBe(`${fixture.repo}\n${otherRepo}\n`);

    expect((await runCli(fixture, ["hub", "forget", fixture.repo])).exitCode).toBe(0);
    expect(await readFile(registry, "utf8")).toBe(`${otherRepo}\n`);
  });
});

test("404 brief skips registered paths that are absent or have no .maestro", async () => {
  await withFixture(async (fixture) => {
    const missingRepo = join(fixture.root, "missing-repo");
    const bareRepo = join(fixture.root, "bare-repo");
    await mkdir(bareRepo, { recursive: true });
    await mkdir(join(fixture.home, "maestro"), { recursive: true });
    await writeFile(
      join(fixture.home, "maestro", "registry"),
      `${missingRepo}\n${bareRepo}\n`,
    );

    const brief = await runCli(fixture, ["brief"]);
    expect(brief).toEqual({
      exitCode: 0,
      stderr: "",
      stdout:
        `Needs attention:\nskipped: ${missingRepo} (missing)\n` +
        `skipped: ${bareRepo} (missing)\n`,
    });
  });
});

test("d925 R15 brief prints the decisions that wait on the owner in each registered repository and names a store not rebuilt", async () => {
  await withFixture(async (fixture) => {
    expect((await runCli(fixture, ["decision", "add", "Settled already"])).exitCode).toBe(0);
    const waiting = idFrom(await runCli(fixture, ["decision", "draft", "Pick the export\nformat"]));
    const olderRepo = join(fixture.root, "older-repo");
    await mkdir(olderRepo, { recursive: true });
    expect((await runOlderCliAt(fixture, olderRepo, ["decision", "draft", "Older ruling", "--needs-owner"])).exitCode).toBe(0);
    const newerRepo = join(fixture.root, "newer-repo");
    await mkdir(join(newerRepo, ".maestro"), { recursive: true });
    expect((await runCliAt(fixture, newerRepo, ["work", "list"])).exitCode).toBe(0);
    const newer = new Database(join(newerRepo, ".maestro", "store.db"));
    newer.exec("PRAGMA user_version = 99");
    newer.close();
    const missingRepo = join(fixture.root, "missing-repo");
    await mkdir(join(fixture.home, "maestro"), { recursive: true });
    await writeFile(join(fixture.home, "maestro", "registry"), `${missingRepo}\n${fixture.repo}\n${olderRepo}\n${newerRepo}\n`);

    const brief = await runCli(fixture, ["brief"]);
    expect(brief).toEqual({
      exitCode: 0,
      stderr: "",
      stdout:
        "Needs attention:\n" +
        `${fixture.repo}: ${waiting} waits on the owner: Pick the export format\n` +
        `${olderRepo}: store not rebuilt; run maestro update there\n` +
        `skipped: ${missingRepo} (missing)\n` +
        `Unreadable repository: ${newerRepo}\n`,
    });
    expect(existsSync(join(olderRepo, ".maestro", "store.db"))).toBe(false);

    await writeFile(join(fixture.home, "maestro", "registry"), "");
    expect((await runCli(fixture, ["brief"])).stdout).toBe("No decision waits on the owner in a registered repository.\n");
  });
});

test("405 hub forget removes a registry line without uninstalling repository wiring", async () => {
  await withFixture(async (fixture) => {
    const installed = await runCli(fixture, ["install", "--hooks"]);
    expect(installed.exitCode).toBe(0);
    const hook = join(fixture.repo, ".codex", "hooks", "maestro-record.ts");
    expect(existsSync(hook)).toBe(true);

    const forgotten = await runCli(fixture, ["hub", "forget", fixture.repo]);
    expect(forgotten).toEqual({
      exitCode: 0,
      stderr: "",
      stdout: `forgot: ${fixture.repo}\n`,
    });
    expect(await readFile(join(fixture.home, "maestro", "registry"), "utf8")).toBe("");
    expect(existsSync(hook)).toBe(true);

    const help = await runCli(fixture, ["help", "hub"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("hub forget <path>");
  });
});

