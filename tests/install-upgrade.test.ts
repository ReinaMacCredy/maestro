import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { appendFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { olderStoreFile, storeFile } from "../src/kernel/store.ts";
import {
  type CliResult,
  type Fixture,
  olderMaestroTree,
  prepareInstallFixture,
  runCli,
  runCliAt,
  runInstalledCliAt,
  runOlderCli,
  runOlderCliAt,
  runShellAt,
  runTool,
  runTreeCliAt,
  withFixture,
} from "./helpers.ts";

const projectRoot = resolve(import.meta.dir, "..");
const runtimeEntries = ["package.json", "tsconfig.json", "bin", "src"];
const sha256 = (path: string) => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");
const hubOf = (fixture: Fixture) => join(fixture.home, "maestro");
const runtimeOf = (fixture: Fixture) => join(fixture.home, ".maestro", "runtime");
const repoStore = (fixture: Fixture, file = storeFile) => join(realpathSync(fixture.repo), ".maestro", file);
const hubStore = (fixture: Fixture, file = storeFile) => join(hubOf(fixture), ".maestro", file);

function tree(root: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const walk = (directory: string) => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const key = relative(root, path);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) entries[key] = `link ${readlinkSync(path)}`;
      else if (stat.isDirectory()) {
        entries[key] = "directory";
        walk(path);
      } else if (name === `${storeFile}-shm` || (name === `${storeFile}-wal` && stat.size === 0)) {
        // A reader of a WAL store leaves -shm and an empty -wal beside it on Linux and neither on macOS, so they are not compared.
        continue;
      } else if (name.endsWith("-shm")) {
        // SQLite rewrites a WAL store's shared-memory index on any read, so only its presence is compared.
        entries[key] = "shared-memory index";
      } else entries[key] = `file ${(stat.mode & 0o777).toString(8)} ${sha256(path)}`;
    }
  };
  if (existsSync(root)) walk(root);
  return entries;
}

function lastError(stderr: string): { code: string; fix?: string; message: string; [detail: string]: unknown } {
  return (JSON.parse(stderr.trim().split("\n").at(-1) ?? "") as { error: { code: string; message: string } }).error;
}

function meta(path: string, key: string): string | undefined {
  const database = new Database(path);
  try {
    return database.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;
  } finally {
    database.close();
  }
}

async function expectOk(result: Promise<CliResult>, label: string): Promise<CliResult> {
  const done = await result;
  expect({ label, code: done.exitCode, stderr: done.exitCode === 0 ? "" : done.stderr }).toEqual({ label, code: 0, stderr: "" });
  return done;
}

async function olderRepoStore(fixture: Fixture): Promise<void> {
  await expectOk(runOlderCli(fixture, ["work", "add", "Build the exporter"]), "older work add");
}

async function olderHubStore(fixture: Fixture): Promise<void> {
  await mkdir(hubOf(fixture), { recursive: true });
  await expectOk(runOlderCliAt(fixture, hubOf(fixture), ["room", "mark"], { MAESTRO_ROOM_SCAFFOLD: "1" }), "older room mark");
}

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runTool(["git", ...args], cwd);
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr}`);
  return result.stdout.trim();
}

async function installOlderRelease(fixture: Fixture): Promise<{ path: string; publisher: string; source: string }> {
  const older = await olderMaestroTree();
  const source = join(fixture.root, "source");
  const bare = join(fixture.root, "remote.git");
  const publisher = join(fixture.root, "publisher");
  await mkdir(source, { recursive: true });
  for (const entry of [...runtimeEntries, ".gitignore"]) await cp(join(older, entry), join(source, entry), { recursive: true });
  await git(source, ["init", "-b", "main"]);
  await git(source, ["config", "user.name", "Maestro Tests"]);
  await git(source, ["config", "user.email", "maestro-tests@example.invalid"]);
  await git(source, ["add", "."]);
  await git(source, ["commit", "-m", "release 0.128.0"]);
  await git(fixture.root, ["init", "--bare", "--initial-branch=main", bare]);
  await git(source, ["remote", "add", "origin", bare]);
  await git(source, ["push", "-u", "origin", "main"]);
  await git(fixture.root, ["clone", bare, publisher]);
  await git(publisher, ["config", "user.name", "Maestro Publisher"]);
  await git(publisher, ["config", "user.email", "publisher@example.invalid"]);
  const { path } = await prepareInstallFixture(fixture);
  await expectOk(runOlderCliAt(fixture, source, ["install"], { PATH: path }), "0.128.0 install from its source");
  await expectOk(runInstalledCliAt(fixture, fixture.repo, ["install"], { PATH: path }), "0.128.0 install in the repository");
  await expectOk(runInstalledCliAt(fixture, fixture.repo, ["work", "add", "Build the exporter"], { PATH: path }), "0.128.0 work add");
  return { path, publisher, source };
}

async function publishThisSource(publisher: string): Promise<string> {
  for (const entry of runtimeEntries) {
    await rm(join(publisher, entry), { recursive: true, force: true });
    await cp(join(projectRoot, entry), join(publisher, entry), { recursive: true });
  }
  await git(publisher, ["add", "-A"]);
  await git(publisher, ["commit", "-m", "this source"]);
  await git(publisher, ["push", "origin", "main"]);
  return git(publisher, ["rev-parse", "HEAD"]);
}

async function expectRebuiltByUpdate(fixture: Fixture, path: string, updated: CliResult, before: { hub: string; repo: string }, commit: string): Promise<void> {
  expect({ code: updated.exitCode, stderr: updated.exitCode === 0 ? "" : updated.stderr }).toEqual({ code: 0, stderr: "" });
  expect(updated.stdout).toContain(`store rebuilt: ${repoStore(fixture)} from ${repoStore(fixture, olderStoreFile)}`);
  expect(updated.stdout).toContain(`store rebuilt: ${hubStore(fixture)} from ${hubStore(fixture, olderStoreFile)}`);
  expect(sha256(repoStore(fixture, olderStoreFile))).toBe(before.repo);
  expect(sha256(hubStore(fixture, olderStoreFile))).toBe(before.hub);
  expect(meta(hubStore(fixture), "kind")).toBe("hub");
  expect(JSON.parse(await readFile(join(runtimeOf(fixture), ".maestro-install.json"), "utf8")).commit).toBe(commit);
  const listed = await expectOk(runInstalledCliAt(fixture, fixture.repo, ["work", "list"], { PATH: path }), "work list after the update");
  expect(listed.stdout).toContain("w1 [open] Build the exporter");
}

test("install beside an older store installs the runtime and the shim, then refuses before any repository or Hub write", async () => {
  await withFixture(async (fixture) => {
    await olderRepoStore(fixture);
    await olderHubStore(fixture);
    const { path, shim } = await prepareInstallFixture(fixture);
    const repoBefore = tree(fixture.repo);
    const hubBefore = tree(hubOf(fixture));

    const installed = await runCli(fixture, ["install"], { PATH: path });

    expect(installed.exitCode).toBe(1);
    const failure = lastError(installed.stderr);
    expect(failure.code).toBe("STORE_NEEDS_UPDATE");
    expect(failure.fix).toBe("run maestro update");
    expect(failure.message).toContain(`${repoStore(fixture, olderStoreFile)} was written by an older Maestro`);
    expect(tree(fixture.repo)).toEqual(repoBefore);
    expect(tree(hubOf(fixture))).toEqual(hubBefore);
    const head = await git(projectRoot, ["rev-parse", "HEAD"]);
    expect(JSON.parse(await readFile(join(runtimeOf(fixture), ".maestro-install.json"), "utf8")).commit).toBe(head);
    expect(await readFile(shim, "utf8")).toContain(join(runtimeOf(fixture), "bin", "maestro.ts"));
    expect(existsSync(join(fixture.home, ".local", "bin", "maestro-legacy"))).toBe(true);

    const rebuilt = await expectOk(
      runTreeCliAt(fixture, runtimeOf(fixture), fixture.repo, ["update", "--after-swap"], { LC_ALL: "C", PATH: path }),
      "the installed runtime started as 0.128.0's update starts it",
    );
    expect(rebuilt.stdout).toContain(`store rebuilt: ${repoStore(fixture)}`);
    expect(rebuilt.stdout).toContain(`store rebuilt: ${hubStore(fixture)}`);

    await expectOk(runInstalledCliAt(fixture, fixture.repo, ["install", "--hooks"], { PATH: path }), "install after the rebuild");
    expect(existsSync(join(fixture.repo, ".claude", "hooks", "maestro-record.ts"))).toBe(true);
    expect(await readFile(join(hubOf(fixture), "registry"), "utf8")).toContain(realpathSync(fixture.repo));
  });
}, 120_000);

test("install with an older Hub store installs the runtime, then refuses before any repository or Hub write, with or without a repository store", async () => {
  for (const repository of ["no store", "current store"]) {
    await withFixture(async (fixture) => {
      if (repository === "current store") await expectOk(runCli(fixture, ["work", "add", "Build the exporter"]), "work add");
      await olderHubStore(fixture);
      const { path } = await prepareInstallFixture(fixture);
      const repoBefore = tree(fixture.repo);
      const hubBefore = tree(hubOf(fixture));

      const installed = await runCli(fixture, ["install"], { PATH: path });

      expect({ repository, code: installed.exitCode }).toEqual({ repository, code: 1 });
      const failure = lastError(installed.stderr);
      expect(failure.code).toBe("HUB_NEEDS_UPDATE");
      expect(failure.message).toContain(`the Hub store ${hubStore(fixture, olderStoreFile)} was written by an older Maestro`);
      expect(failure.message).toEndWith("run maestro update");
      expect(tree(fixture.repo)).toEqual(repoBefore);
      expect(tree(hubOf(fixture))).toEqual(hubBefore);
      expect(existsSync(join(runtimeOf(fixture), "bin", "maestro.ts"))).toBe(true);
    });
  }
}, 120_000);

test("install beside a store a newer Maestro wrote, or from inside .maestro, refuses before it installs anything", async () => {
  await withFixture(async (fixture) => {
    await expectOk(runCli(fixture, ["work", "add", "Build the exporter"]), "work add");
    const database = new Database(repoStore(fixture));
    database.exec("PRAGMA user_version = 3");
    database.close();
    const { path } = await prepareInstallFixture(fixture);
    const repoBefore = tree(fixture.repo);
    const homeBefore = tree(fixture.home);

    const newer = await runCli(fixture, ["install"], { PATH: path });
    expect({ code: newer.exitCode, error: lastError(newer.stderr).code }).toEqual({ code: 1, error: "STORE_TOO_NEW" });
    const inside = await runCliAt(fixture, join(fixture.repo, ".maestro"), ["install"], { PATH: path });
    expect({ code: inside.exitCode, error: lastError(inside.stderr).code }).toEqual({ code: 1, error: "STORE_INSIDE_STORE" });

    expect(tree(fixture.repo)).toEqual(repoBefore);
    expect(tree(fixture.home)).toEqual(homeBefore);
  });
}, 60_000);

test("0.128.0's update fast-forwards to this source, swaps the runtime, and the one start of the new runtime rebuilds the repository store and the Hub", async () => {
  await withFixture(async (fixture) => {
    const { path, publisher } = await installOlderRelease(fixture);
    const before = { hub: sha256(hubStore(fixture, olderStoreFile)), repo: sha256(repoStore(fixture, olderStoreFile)) };
    const commit = await publishThisSource(publisher);

    const skills = join(hubOf(fixture), "skills");
    const links = [".claude", ".codex"].map((harness) => join(fixture.home, harness, "skills"));
    expect(readFileSync(join(skills, "maestro-bundle", "SKILL.md"), "utf8")).toMatch(/<!-- maestro-skill-version: [0-9a-f]{40} -->/);
    for (const root of links) expect(realpathSync(join(root, "maestro-bundle"))).toBe(realpathSync(join(skills, "maestro-bundle")));

    const updated = await runInstalledCliAt(fixture, fixture.repo, ["update"], { PATH: path });

    await expectRebuiltByUpdate(fixture, path, updated, before, commit);
    expect(existsSync(join(skills, "maestro-bundle"))).toBe(false);
    expect(readFileSync(join(skills, "maestro-topic", "SKILL.md"), "utf8")).toMatch(/<!-- maestro-skill-version: [0-9a-f]{40} -->/);
    // An update retires a link to a removed skill, keeps the links an earlier install made, and links nothing new.
    for (const root of links) {
      expect(readdirSync(root)).not.toContain("maestro-bundle");
      expect(readdirSync(root)).not.toContain("maestro-topic");
      expect(realpathSync(join(root, "maestro-work"))).toBe(realpathSync(join(skills, "maestro-work")));
    }
  });
}, 240_000);

test("a source already fast-forwarded (scripts/install.sh, or a pull before 0.128.0's install) ends with rebuilt stores, and the next update names both stores current", async () => {
  for (const route of ["0.128.0 update", "this install, then update", "0.128.0 install re-executing this source, then update"]) {
    await withFixture(async (fixture) => {
      const { path, publisher, source } = await installOlderRelease(fixture);
      const before = { hub: sha256(hubStore(fixture, olderStoreFile)), repo: sha256(repoStore(fixture, olderStoreFile)) };
      const commit = await publishThisSource(publisher);
      await git(source, ["pull", "--ff-only", "--quiet"]);
      if (route === "this install, then update") {
        const installed = await runTreeCliAt(fixture, source, fixture.repo, ["install"], { PATH: path });
        expect({ route, code: installed.exitCode, error: lastError(installed.stderr).code }).toEqual({ route, code: 1, error: "STORE_NEEDS_UPDATE" });
      }
      if (route === "0.128.0 install re-executing this source, then update") {
        const installed = await runInstalledCliAt(fixture, source, ["install"], { PATH: path });
        expect({ route, code: installed.exitCode, error: lastError(installed.stderr).code }).toEqual({ route, code: 1, error: "STORE_NEEDS_UPDATE" });
        expect(JSON.parse(await readFile(join(runtimeOf(fixture), ".maestro-install.json"), "utf8")).commit).toBe(commit);
      }

      const updated = await runInstalledCliAt(fixture, fixture.repo, ["update"], { PATH: path });

      if (route === "0.128.0 update") {
        await expectRebuiltByUpdate(fixture, path, updated, before, commit);
      } else {
        expect({ route, code: updated.exitCode }).toEqual({ route, code: 0 });
        expect(updated.stdout).toContain(`store rebuilt: ${repoStore(fixture)} from ${repoStore(fixture, olderStoreFile)}`);
        expect(updated.stdout).toContain(`store rebuilt: ${hubStore(fixture)} from ${hubStore(fixture, olderStoreFile)}`);
        expect(sha256(repoStore(fixture, olderStoreFile))).toBe(before.repo);
        expect(JSON.parse(await readFile(join(runtimeOf(fixture), ".maestro-install.json"), "utf8")).commit).toBe(commit);
        const current = await runInstalledCliAt(fixture, fixture.repo, ["update"], { PATH: path });
        expect({ code: current.exitCode, stdout: current.stdout }).toMatchObject({ code: 0 });
        expect(current.stdout).toStartWith(`store current: ${repoStore(fixture)}\nstore current: ${hubStore(fixture)}\n`);
      }
    });
  }
}, 720_000);

test("update rebuilds the Hub from a directory with no store, and reports one store's failure without hiding the other", async () => {
  await withFixture(async (fixture) => {
    await olderHubStore(fixture);
    const elsewhere = join(fixture.root, "elsewhere");
    await mkdir(elsewhere, { recursive: true });

    const first = await runCliAt(fixture, elsewhere, ["update"]);
    expect(first.stderr).toContain(`store rebuilt: ${hubStore(fixture)} from ${hubStore(fixture, olderStoreFile)}`);
    expect(lastError(first.stderr).code).toBe("SOURCE_RECORD_MISSING");
    expect(existsSync(join(elsewhere, ".maestro"))).toBe(false);

    const again = await runCliAt(fixture, elsewhere, ["update"]);
    expect(JSON.parse(again.stderr).error.code).toBe("SOURCE_RECORD_MISSING");
  });

  await withFixture(async (fixture) => {
    await olderRepoStore(fixture);
    await olderHubStore(fixture);
    const writer = new Database(repoStore(fixture, olderStoreFile));
    writer.exec("BEGIN IMMEDIATE");
    let held: CliResult;
    try {
      held = await runCli(fixture, ["update"]);
    } finally {
      writer.exec("ROLLBACK");
      writer.close();
    }
    expect(held.exitCode).toBe(1);
    expect(lastError(held.stderr).code).toBe("STORE_BUSY");
    expect(held.stderr).toContain(`store rebuilt: ${hubStore(fixture)} from ${hubStore(fixture, olderStoreFile)}`);
    expect(held.stderr).toContain(`store not rebuilt: ${repoStore(fixture)}: `);
    expect(existsSync(repoStore(fixture))).toBe(false);

    const retried = await runCli(fixture, ["update"]);
    expect(retried.stderr).toStartWith(`store rebuilt: ${repoStore(fixture)} from ${repoStore(fixture, olderStoreFile)}`);
    expect(retried.stderr).not.toContain(hubStore(fixture));
    expect(lastError(retried.stderr).code).toBe("SOURCE_RECORD_MISSING");
  });
}, 120_000);

interface Wired {
  command: string;
  event: string;
  root: string;
}

async function wiredHooks(roots: string[]): Promise<Wired[]> {
  const wired: Wired[] = [];
  for (const root of roots) {
    for (const file of [join(root, ".claude", "settings.json"), join(root, ".codex", "hooks.json")]) {
      const config = JSON.parse(await readFile(file, "utf8")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
      for (const [event, groups] of Object.entries(config.hooks)) {
        for (const group of groups) for (const handler of group.hooks) wired.push({ command: handler.command, event, root });
      }
    }
  }
  return wired;
}

async function initializeMcp(fixture: Fixture, cwd: string): Promise<{ instructions: string; lines: string[] }> {
  const request = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`;
  const served = await expectOk(runCliAt(fixture, cwd, ["mcp", "serve"], {}, request), `mcp serve in ${cwd}`);
  const lines = served.stdout.trim().split("\n");
  for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
  return { instructions: (JSON.parse(lines[0] ?? "{}") as { result: { instructions: string } }).result.instructions, lines };
}

test("the hooks and the MCP command an older install wired keep answering on an older store and on a rebuilt one", async () => {
  await withFixture(async (fixture) => {
    const { path } = await installOlderRelease(fixture);
    const wired = await wiredHooks([fixture.repo, hubOf(fixture)]);
    expect([...new Set(wired.map(({ event }) => event))].sort()).toEqual(["SessionStart", "UserPromptSubmit"]);
    expect([...new Set(wired.map(({ command }) => command))].sort()).toEqual([
      'bun "${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/maestro-record.ts"',
      "bun .codex/hooks/maestro-record.ts",
    ]);
    expect(await readFile(join(fixture.repo, ".claude", "hooks", "maestro-record.ts"), "utf8"))
      .toContain('Bun.spawn(["maestro", "hook", "record", "--event", event]');
    const installed = await runCli(fixture, ["install"], { PATH: path });
    expect(lastError(installed.stderr).code).toBe("STORE_NEEDS_UPDATE");

    const fire = (hook: Wired) =>
      runShellAt(
        fixture,
        hook.root,
        hook.command,
        { CLAUDE_PROJECT_DIR: hook.root, PATH: path },
        JSON.stringify({ hook_event_name: hook.event, cwd: hook.root, session_id: "older-wiring", source: "startup", prompt: "carry on" }),
      );
    for (const hook of wired) {
      const fired = await fire(hook);
      expect({ ...hook, code: fired.exitCode, stderr: fired.stderr }).toEqual({ ...hook, code: 0, stderr: "" });
      if (hook.event === "SessionStart") expect(fired.stdout).toContain("run maestro update");
      else expect({ ...hook, stdout: fired.stdout }).toEqual({ ...hook, stdout: "" });
    }
    for (const cwd of [fixture.repo, hubOf(fixture)]) {
      expect((await initializeMcp(fixture, cwd)).instructions).toContain("this store was written by an older Maestro; run maestro update");
    }
    expect(existsSync(repoStore(fixture))).toBe(false);
    expect(existsSync(hubStore(fixture))).toBe(false);

    await expectOk(runTreeCliAt(fixture, runtimeOf(fixture), fixture.repo, ["update", "--after-swap"], { LC_ALL: "C", PATH: path }), "rebuild");
    for (const hook of wired) {
      const fired = await fire(hook);
      expect({ ...hook, code: fired.exitCode, stderr: fired.stderr }).toEqual({ ...hook, code: 0, stderr: "" });
      expect(fired.stdout).not.toContain("older Maestro");
      if (hook.event === "SessionStart") expect(fired.stdout).not.toBe("");
    }
    for (const cwd of [fixture.repo, hubOf(fixture)]) {
      const { instructions } = await initializeMcp(fixture, cwd);
      expect(instructions).not.toContain("older Maestro");
      expect(instructions).not.toBe("");
    }
  });
}, 240_000);

test("a hook and the MCP server in a current repository answer while the Hub store is older", async () => {
  await withFixture(async (fixture) => {
    await expectOk(runCli(fixture, ["work", "add", "Build the exporter"]), "work add");
    await olderHubStore(fixture);
    for (const event of ["SessionStart", "UserPromptSubmit"]) {
      await expectOk(runCli(fixture, ["hook", "record", "--event", event], {}, JSON.stringify({ prompt: "carry on" })), event);
    }
    expect((await initializeMcp(fixture, fixture.repo)).instructions).not.toBe("");
    expect(existsSync(hubStore(fixture))).toBe(false);
  });
}, 60_000);

test("uninstall beside an older store removes the managed wiring and creates no store", async () => {
  await withFixture(async (fixture) => {
    await olderRepoStore(fixture);
    const older = repoStore(fixture, olderStoreFile);
    const before = sha256(older);
    const hook = join(fixture.repo, ".claude", "hooks", "maestro-record.ts");
    await mkdir(join(fixture.repo, ".claude", "hooks"), { recursive: true });
    await writeFile(hook, "#!/usr/bin/env bun\n");
    await writeFile(
      join(fixture.repo, ".claude", "settings.json"),
      `${JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: 'bun "${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/maestro-record.ts"' }] }] } }, null, 2)}\n`,
    );

    const uninstalled = await expectOk(runCli(fixture, ["uninstall"]), "uninstall");

    expect(uninstalled.stdout).toContain("maestro uninstall removed");
    expect(existsSync(hook)).toBe(false);
    expect(existsSync(join(fixture.repo, ".claude", "settings.json"))).toBe(false);
    expect(existsSync(repoStore(fixture))).toBe(false);
    expect(sha256(older)).toBe(before);
  });
}, 60_000);

test("doctor names an archive an older Maestro wrote to after the rebuild, and says nothing when it is unchanged or gone", async () => {
  await withFixture(async (fixture) => {
    await olderRepoStore(fixture);
    await runCli(fixture, ["update"]);
    const older = repoStore(fixture, olderStoreFile);
    const archiveIssues = async () => {
      const diagnosed = await runCli(fixture, ["doctor"]);
      const failure = lastError(diagnosed.stderr) as unknown as { issues: Array<{ component: string; fix: string; message: string }> };
      return { issues: failure.issues.filter((issue) => issue.component === "archive"), stderr: diagnosed.stderr };
    };
    expect((await archiveIssues()).issues).toEqual([]);

    await expectOk(runOlderCli(fixture, ["work", "add", "written by the older release"]), "older write after the rebuild");
    const changed = await archiveIssues();
    expect(changed.issues).toEqual([{
      component: "archive",
      fix: "read them with the older release, or move store.db away and run maestro update again to rebuild from the archive",
      message: `${older} changed after the rebuild (an older Maestro wrote to it); those writes are not in ${repoStore(fixture)}`,
    }]);
    expect(changed.stderr).toContain(`archive: ${older} changed after the rebuild (an older Maestro wrote to it); those writes are not in ${repoStore(fixture)}; fix: read them with the older release`);

    await rm(older);
    expect((await archiveIssues()).issues).toEqual([]);
  });
}, 60_000);

test("doctor lists the retired commands the instruction files on this machine still name, and repositories not rebuilt, without failing", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    await expectOk(runCli(fixture, ["install"], { PATH: path }), "install");
    const repo = realpathSync(fixture.repo);
    const encoded = repo.replace(/[^A-Za-z0-9]/g, "-");
    const memory = join(fixture.home, ".claude", "projects", encoded, "memory");
    const files: Array<[string, string]> = [
      [join(repo, "AGENTS.md"), "# Agents\n\nResume with `maestro handoff`.\n"],
      [join(repo, "CLAUDE.md"), "Close with maestro work done w1 --evidence \"bun test\".\n"],
      [join(fixture.home, ".claude", "CLAUDE.md"), "Run maestro work start w1 first.\n"],
      [join(fixture.home, ".codex", "AGENTS.md"), "Open a bundle: maestro bundle open plan --work w1\n"],
      [join(fixture.home, "maestro", "OWNER.md"), "File a lesson with maestro lesson file.\n"],
      [join(memory, "habit.md"), "maestro work add \"x\" --kind feature --start\n"],
      [join(fixture.home, ".agents", "MEMORY.md"), Array.from({ length: 21 }, (_, index) => `- ${index}: maestro attention`).join("\n") + "\n"],
    ];
    for (const [file, content] of files) {
      await mkdir(resolve(file, ".."), { recursive: true });
      await writeFile(file, content);
    }
    await appendFile(join(fixture.home, "maestro", "WORKFLOW.md"), "\nmaestro handoff is rendered by install, not read here\n");
    await mkdir(join(fixture.home, ".agents", "nested"), { recursive: true });
    await writeFile(join(fixture.home, ".agents", "nested", "deep.md"), "maestro handoff\n");
    const other = join(fixture.root, "other");
    await mkdir(other, { recursive: true });
    await expectOk(runOlderCliAt(fixture, other, ["work", "add", "left on the older store"]), "older work add elsewhere");
    await appendFile(join(fixture.home, "maestro", "registry"), `${other}\n`);

    const diagnosed = await expectOk(runInstalledCliAt(fixture, fixture.repo, ["doctor"], { PATH: path }), "doctor");

    const out = diagnosed.stdout;
    expect(out).toContain("doctor: healthy");
    expect(out).toContain(`not rebuilt: ${other}; run maestro update there`);
    expect(out).toContain("stale instructions (28):\n");
    const lines = out.slice(out.indexOf("stale instructions (28):\n")).split("\n").slice(1).filter(Boolean);
    expect(lines.length).toBe(21);
    expect(lines.at(-1)).toBe("+8 more");
    expect(lines.slice(0, 7)).toEqual([
      `${repo}/AGENTS.md:3 names maestro handoff; the resume source is the checkpoint on work: maestro work note <id> --state "<text>" --next "<text>"; NOTES.md in a topic folder is a free file`,
      `${repo}/CLAUDE.md:1 names maestro work done --evidence; close with --check "<command>" or --proof "<text>"`,
      `${fixture.home}/.claude/CLAUDE.md:1 names maestro work start; an open item is worked on directly; read it with maestro work show <id>`,
      `${fixture.home}/.codex/AGENTS.md:1 names maestro bundle open; use maestro topic open <slug>`,
      `${fixture.home}/.agents/MEMORY.md:1 names maestro attention; attention signals are printed where they apply: the session brief and maestro work done`,
      `${fixture.home}/.agents/MEMORY.md:2 names maestro attention; attention signals are printed where they apply: the session brief and maestro work done`,
      `${fixture.home}/.agents/MEMORY.md:3 names maestro attention; attention signals are printed where they apply: the session brief and maestro work done`,
    ]);

    const json = await expectOk(runInstalledCliAt(fixture, fixture.repo, ["doctor", "--json"], { PATH: path }), "doctor --json");
    const stale = (JSON.parse(json.stdout) as { data: { stale: Array<{ file: string; form: string; line: number; reply: string }> } }).data.stale;
    expect(stale.length).toBe(28);
    expect(stale.slice(-4).map(({ file, form, line }) => ({ file, form, line }))).toEqual([
      { file: join(fixture.home, ".agents", "MEMORY.md"), form: "attention", line: 21 },
      { file: join(fixture.home, "maestro", "OWNER.md"), form: "lesson file", line: 1 },
      { file: join(memory, "habit.md"), form: "work add --kind", line: 1 },
      { file: join(memory, "habit.md"), form: "work add --start", line: 1 },
    ]);
    expect(stale.map(({ file }) => file)).not.toContain(join(fixture.home, "maestro", "WORKFLOW.md"));
    expect(stale.map(({ file }) => file)).not.toContain(join(fixture.home, ".agents", "nested", "deep.md"));
    expect(stale).toContainEqual({ file: join(memory, "habit.md"), form: "work add --kind", line: 1, reply: "work has no kind; drop --kind" });
    expect(stale).toContainEqual({ file: join(memory, "habit.md"), form: "work add --start", line: 1, reply: "an open item is worked on directly; read it with maestro work show <id>" });
    expect(stale).toContainEqual(expect.objectContaining({ file: join(fixture.home, "maestro", "OWNER.md"), form: "lesson file", line: 1 }));
  });
}, 120_000);

test("room mark as 0.128.0's install passes it marks a fresh Hub and leaves an older one for maestro update, and the other child commands 0.128.0 runs are answered", async () => {
  const scaffold = { MAESTRO_ROOM_SCAFFOLD: "1", MAESTRO_READ_ONLY: "0", MAESTRO_SESSION_NONE: "1" };
  await withFixture(async (fixture) => {
    await mkdir(hubOf(fixture), { recursive: true });
    for (const args of [["version"], ["room", "mark"]]) await expectOk(runCliAt(fixture, hubOf(fixture), args, scaffold), args.join(" "));
    expect(meta(hubStore(fixture), "kind")).toBe("hub");
    const typed = await runCliAt(fixture, hubOf(fixture), ["room", "mark"]);
    expect({ code: typed.exitCode, error: lastError(typed.stderr).code }).toEqual({ code: 1, error: "RETIRED" });

    await expectOk(runCli(fixture, ["work", "add", "Build the exporter"]), "work add");
    const listed = await expectOk(runCli(fixture, ["work", "list", "--json"], { MAESTRO_READ_ONLY: "1" }), "activation scan");
    expect(Array.isArray(JSON.parse(listed.stdout).data.works)).toBe(true);
    const searched = await expectOk(
      runCliAt(fixture, hubOf(fixture), ["search", "exporter", "--json", "--local", "--limit", "5"], { MAESTRO_READ_ONLY: "1" }),
      "Hub search",
    );
    expect(Array.isArray(JSON.parse(searched.stdout).data.matches)).toBe(true);
    const attention = await runCli(fixture, ["attention", "--json"], { MAESTRO_READ_ONLY: "1" });
    expect({ code: attention.exitCode, error: lastError(attention.stderr).code }).toEqual({ code: 1, error: "RETIRED" });
  });

  await withFixture(async (fixture) => {
    await olderHubStore(fixture);
    const older = hubStore(fixture, olderStoreFile);
    const before = sha256(older);
    for (const args of [["version"], ["room", "mark"]]) await expectOk(runCliAt(fixture, hubOf(fixture), args, scaffold), args.join(" "));
    expect(existsSync(hubStore(fixture))).toBe(false);
    expect(sha256(older)).toBe(before);
  });
}, 60_000);
