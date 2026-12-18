import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import {
  initializeGitRepository,
  prepareInstallFixture,
  runCli,
  runCliAt,
  runTool,
  withFixture,
} from "./helpers.ts";

test("225 the codex check verifies hook declarations but never guesses trusted hashes", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install", "--hooks"], { PATH: path })).exitCode).toBe(0);
    const hooksPath = join(fixture.repo, ".codex", "hooks.json");
    const installed = JSON.parse(await Bun.file(hooksPath).text()) as
      { hooks: Record<string, unknown> };
    expect(Object.keys(installed.hooks).sort()).toEqual(["SessionStart", "UserPromptSubmit"]);

    await mkdir(join(fixture.home, ".codex"), { recursive: true });
    await writeFile(
      join(fixture.home, ".codex", "config.toml"),
      `[hooks.state."${hooksPath}:session_start:0:0"]\ntrusted_hash = "sha256:deadbeef"\n`,
    );
    const partial = await runCli(fixture, ["doctor"], { PATH: path });
    expect(partial.stdout).toContain("codex hooks: unverified");

    await writeFile(
      join(fixture.home, ".codex", "config.toml"),
      `[hooks.state."${hooksPath}:session_start:0:0"]\ntrusted_hash = "sha256:deadbeef"\n` +
        `[hooks.state."${hooksPath}:user_prompt_submit:0:0"]\ntrusted_hash = "sha256:deadbeef"\n`,
    );
    const recorded = await runCli(fixture, ["doctor"], { PATH: path });
    expect(recorded.stdout).toContain("codex hooks: recorded by Codex");
    expect(recorded.stdout).not.toContain("codex hooks: trusted");

    delete installed.hooks.UserPromptSubmit;
    await writeFile(hooksPath, JSON.stringify(installed, null, 2));
    const stale = await runCli(fixture, ["doctor"], { PATH: path });
    expect(stale.stdout).toContain("codex hooks: stale");
    expect(stale.stdout).toContain("maestro install");
  });
});

test("232 install writes Codex wiring into the git main worktree, where Codex reads it", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const linked = join(fixture.root, "linked");
    expect(
      (await runTool(["git", "worktree", "add", "-b", "feature", linked], fixture.repo)).exitCode,
    ).toBe(0);

    const { path } = await prepareInstallFixture(fixture);
    const installed = await runCliAt(fixture, linked, ["install", "--hooks"], { PATH: path });
    expect(installed.exitCode).toBe(0);

    // Codex resolves project config to the main worktree, so wiring written only
    // into the linked worktree is never read (d39).
    const mainWiring = JSON.parse(
      await Bun.file(join(fixture.repo, ".codex", "hooks.json")).text(),
    ) as { hooks: Record<string, unknown> };
    expect(Object.keys(mainWiring.hooks).sort()).toEqual(["SessionStart", "UserPromptSubmit"]);
    expect(existsSync(join(fixture.repo, ".codex", "hooks", "maestro-record.ts"))).toBe(true);
    expect(installed.stdout).toContain(join(fixture.repo, ".codex"));
  });
});

test("233 the codex check reads the wiring Codex reads, not the linked worktree's copy", async () => {
  await withFixture(async (fixture) => {
    await initializeGitRepository(fixture.repo);
    const linked = join(fixture.root, "linked");
    expect(
      (await runTool(["git", "worktree", "add", "-b", "feature", linked], fixture.repo)).exitCode,
    ).toBe(0);
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCliAt(fixture, linked, ["install", "--hooks"], { PATH: path })).exitCode).toBe(0);

    const mainHooks = join(fixture.repo, ".codex", "hooks.json");
    const wiring = JSON.parse(await Bun.file(mainHooks).text()) as
      { hooks: Record<string, unknown> };
    delete wiring.hooks.UserPromptSubmit;
    await writeFile(mainHooks, JSON.stringify(wiring, null, 2));

    // The linked worktree's own copy still declares UserPromptSubmit; the check
    // must not be fooled by it.
    const linkedWiring = JSON.parse(await Bun.file(join(linked, ".codex", "hooks.json")).text()) as
      { hooks: Record<string, unknown> };
    expect(Object.keys(linkedWiring.hooks)).toContain("UserPromptSubmit");

    const diagnosed = await runCliAt(fixture, linked, ["doctor"], { PATH: path });
    expect(diagnosed.stdout).toContain("codex hooks: stale");
  });
});
