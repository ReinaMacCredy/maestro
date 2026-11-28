import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { resolveHomeDirectory } from "../src/plugins/home.ts";
import { hostEnvironment, idFrom, prepareInstallFixture, runCli, runInstalledCliAt, storedSessions, withFixture } from "./helpers.ts";

const roomTrustPrefix = "room Codex setup:";
const shellSourceLine =
  '[[ -f "$HOME/maestro/shellrc" ]] && source "$HOME/maestro/shellrc" # maestro';

test("282 first install needs no rollback binary and leaves every shell startup file alone", async () => {
  const cleanPath = [dirname(process.execPath), "/usr/bin", "/bin"].join(":");

  await withFixture(async (fixture) => {
    const installed = await runCli(fixture, ["install"], {
      PATH: cleanPath,
      SHELL: "/bin/zsh",
    });

    expect(installed.exitCode).toBe(0);
    expect(await Bun.file(join(fixture.home, ".local", "bin", "maestro")).exists()).toBe(true);
    expect(await Bun.file(join(fixture.home, ".local", "bin", "maestro-slp-watch")).exists()).toBe(false);
    expect(await Bun.file(join(fixture.home, ".local", "bin", "maestro-team-sensor")).exists()).toBe(false);
    // Hub d97/d98: a stale sentinel shim from an earlier install is removed.
    expect(await Bun.file(join(fixture.home, ".local", "bin", "maestro-slp-observe")).exists()).toBe(false);
  });

  for (const shell of ["/bin/zsh", "/bin/bash", "/usr/bin/fish"]) {
    await withFixture(async (fixture) => {
      const environment = { PATH: cleanPath, SHELL: shell };
      const installed = await runCli(fixture, ["install"], environment);
      expect(installed.exitCode).toBe(0);
      expect(
        (await runInstalledCliAt(fixture, fixture.repo, ["install"], environment)).exitCode,
      ).toBe(0);
      for (const name of [".zshrc", ".bashrc", ".zshrc.maestro.bak", ".bashrc.maestro.bak"]) {
        expect({ shell, name, exists: existsSync(join(fixture.home, name)) }).toEqual({ shell, name, exists: false });
      }
      expect(installed.stdout).not.toContain("shellrc");
    });
  }
}, 30_000);

test("439 install warns about a live work holder and still completes", async () => {
  await withFixture(async (fixture) => {
    const peer = {
      MAESTRO_SESSION_ID: "activation-install-peer",
      MAESTRO_SESSION_PID: String(process.pid),
    };
    expect(
      (await runCli(fixture, ["hook", "record", "--event", "SessionStart"], peer)).exitCode,
    ).toBe(0);
    const added = await runCli(
      fixture,
      [
        "work",
        "add",
        "live install work",
      ],
      peer,
    );
    expect(added.exitCode).toBe(0);
    const work = idFrom(added);
    expect((await runCli(fixture, ["work", "start", work], peer)).exitCode).toBe(0);
    await mkdir(join(fixture.home, "maestro"), { recursive: true });
    await writeFile(join(fixture.home, "maestro", "registry"), `${fixture.repo}\n`);
    const { path } = await prepareInstallFixture(fixture);

    const installed = await runCli(fixture, ["install"], {
      MAESTRO_SESSION_ID: "activation-installer",
      PATH: path,
    });

    expect(installed.exitCode).toBe(0);
    expect(installed.stderr).toContain(
      `[install] 1 live session holds work (repos: ${fixture.repo}); they load the new runtime on their next maestro call`,
    );
  });
});

test("A5 / B3.9 install preserves rollback and writes harness-specific adapters", async () => {
  await withFixture(async (fixture) => {
    const legacySource = "#!/bin/sh\necho legacy-maestro\n";
    const { localBin, path, shim } = await prepareInstallFixture(fixture, legacySource);
    const legacy = join(localBin, "maestro-legacy");

    const installed = await runCli(fixture, ["install"], { PATH: path });

    expect(installed.exitCode).toBe(0);
    expect(installed.stdout).toContain("review Codex hook trust with /hooks");
    expect(await readFile(legacy, "utf8")).toBe(legacySource);
    expect(await readFile(shim, "utf8")).toContain(".maestro/runtime/bin/maestro.ts");
    expect(await Bun.file(join(fixture.home, ".maestro", "runtime", "bin", "maestro.ts")).exists()).toBe(true);

    const config = JSON.parse(
      await readFile(join(fixture.repo, ".maestro", "config"), "utf8"),
    ) as { plugins: Array<{ disabled: boolean; name: string }> };
    expect(config.plugins).toContainEqual({ name: "policy-proof", disabled: false });
    expect(config.plugins).toContainEqual({ name: "policy-breakdown", disabled: false });

    const codexHooks = JSON.parse(
      await readFile(join(fixture.repo, ".codex", "hooks.json"), "utf8"),
    ) as { hooks: Record<string, unknown> };
    const claudeHooks = JSON.parse(
      await readFile(join(fixture.repo, ".claude", "settings.json"), "utf8"),
    ) as { hooks: Record<string, unknown> };
    expect(codexHooks.hooks.SessionStart).toBeArray();
    expect(codexHooks.hooks.UserPromptSubmit).toBeArray();
    expect(claudeHooks.hooks.SessionStart).toBeArray();
    expect(claudeHooks.hooks.UserPromptSubmit).toBeArray();
    // room d140 amends d137: Claude Code has no PostCompact event, so the
    // compact count rides the SessionStart hook that is already installed and
    // neither harness gains an event here.
    expect(claudeHooks.hooks.PostCompact).toBeUndefined();
    expect(codexHooks.hooks.PostCompact).toBeUndefined();
    expect(existsSync(join(fixture.repo, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(fixture.repo, "CLAUDE.md"))).toBe(false);
    expect(await Bun.file(join(localBin, "maestro-slp-watch")).exists()).toBe(false);

    const codexHooksBefore = await readFile(join(fixture.repo, ".codex", "hooks.json"), "utf8");
    const repeated = await runCli(fixture, ["install"], { PATH: path });
    expect(repeated.exitCode).toBe(0);
    expect(repeated.stdout).not.toContain("review Codex hook trust with /hooks");
    expect(await readFile(join(fixture.repo, ".codex", "hooks.json"), "utf8")).toBe(
      codexHooksBefore,
    );

    for (const [adapter, harness] of [
      [join(fixture.repo, ".claude", "hooks", "maestro-record.ts"), "claude"],
      [join(fixture.repo, ".codex", "hooks", "maestro-record.ts"), "codex"],
    ] as const) {
      const sessionId = `install-${harness}-session`;
      const hook = Bun.spawn([process.execPath, adapter], {
        cwd: fixture.repo,
        env: { ...hostEnvironment(), HOME: fixture.home, PATH: path },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      hook.stdin.write(
        JSON.stringify({
          cwd: fixture.repo,
          hook_event_name: "SessionStart",
          session_id: sessionId,
        }),
      );
      hook.stdin.end();
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(hook.stdout).text(),
        new Response(hook.stderr).text(),
        hook.exited,
      ]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      expect(stdout).toContain("held work:");
      expect(storedSessions(fixture).find((session) => session.id === sessionId)?.harness).toBe(
        harness,
      );
    }

    const compactAdapter = join(fixture.repo, ".claude", "hooks", "maestro-record.ts");
    for (const source of ["compact", "startup"]) {
      const hook = Bun.spawn([process.execPath, compactAdapter], {
        cwd: fixture.repo,
        env: { ...hostEnvironment(), HOME: fixture.home, PATH: path },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      hook.stdin.write(
        JSON.stringify({
          cwd: fixture.repo,
          hook_event_name: "SessionStart",
          session_id: `install-compact-${source}`,
          source,
        }),
      );
      hook.stdin.end();
      expect(await hook.exited).toBe(0);
    }
  });
});

test("270 unverified Codex hook hashes never suppress room trust guidance", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const room = join(fixture.home, "maestro");
    const first = await runCli(fixture, ["install"], { PATH: path });

    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain(
      `${roomTrustPrefix} trust ${room} when Codex asks, then open /hooks and trust both room-local Maestro hooks; start a new Codex session afterward`,
    );
    for (const name of ["AGENTS.md", "CLAUDE.md", "IDENTITY.md"]) {
      expect(await readFile(join(room, name), "utf8")).not.toContain(roomTrustPrefix);
    }

    const hooksPath = join(room, ".codex", "hooks.json");
    const config =
      `[hooks.state."${hooksPath}:session_start:0:0"]\ntrusted_hash = "sha256:deadbeef"\n` +
      `[hooks.state."${hooksPath}:user_prompt_submit:0:0"]\ntrusted_hash = "sha256:deadbeef"\n`;
    const configPath = join(fixture.home, ".codex", "config.toml");
    await mkdir(join(configPath, ".."), { recursive: true });
    await writeFile(configPath, config);

    const repeated = await runCli(fixture, ["install"], { PATH: path });

    expect(repeated.exitCode).toBe(0);
    expect(repeated.stdout).not.toContain(roomTrustPrefix);
    expect(repeated.stdout).toContain("/hooks");
    expect(repeated.stdout).toContain("Codex has recorded trust for both hooks");
    expect(await readFile(configPath, "utf8")).toBe(config);
  });
});

test("613 machine-scoped paths use an absolute home or fail before writing", async () => {
  expect(
    resolveHomeDirectory({ environmentHome: undefined, fallbackHome: "/os/home" }),
  ).toBe("/os/home");
  for (const invalid of ["", "   ", "relative/home"]) {
    try {
      resolveHomeDirectory({ environmentHome: invalid, fallbackHome: "/os/home" });
      throw new Error("invalid home was accepted");
    } catch (error) {
      expect(error).toEqual(expect.objectContaining({ code: "HOME_REQUIRED" }));
    }
  }

  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    for (const invalid of ["", "relative/home"]) {
      const installed = await runCli(fixture, ["install"], { HOME: invalid, PATH: path });
      expect(installed.exitCode).not.toBe(0);
      expect(installed.stderr).toContain('"code":"HOME_REQUIRED"');
    }
    for (const path of [".local", "maestro", ".zshrc", ".bashrc"]) {
      expect(existsSync(join(fixture.repo, path))).toBe(false);
    }
  });
});

test("29 [lint] install writes portable hook files without machine-absolute paths", async () => {
  await withFixture(async (fixture) => {
    // Proves generated-file portability lint, not execution after relocating the installed fixture.
    const { path } = await prepareInstallFixture(fixture);

    const installed = await runCli(fixture, ["install"], {
      PATH: path,
    });
    const codexHookSource = await readFile(
      join(fixture.repo, ".codex", "hooks", "maestro-record.ts"),
      "utf8",
    );
    const claudeHookSource = await readFile(
      join(fixture.repo, ".claude", "hooks", "maestro-record.ts"),
      "utf8",
    );
    const codexHooks = await readFile(join(fixture.repo, ".codex", "hooks.json"), "utf8");
    const claudeHooks = await readFile(
      join(fixture.repo, ".claude", "settings.json"),
      "utf8",
    );
    const hookFiles = `${codexHookSource}\n${claudeHookSource}\n${codexHooks}\n${claudeHooks}`;

    expect(installed.exitCode).toBe(0);
    expect(hookFiles).not.toContain(fixture.root);
    expect(hookFiles).not.toContain(process.execPath);
    expect(codexHooks).toContain("bun .codex/hooks/maestro-record.ts");
    expect(claudeHooks).toContain('bun \\"${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/maestro-record.ts\\"');
    expect(codexHookSource).toContain('"--harness", "codex"');
    expect(claudeHookSource).toContain('"--harness", "claude"');
  });
});

test("45 install relies on harness hooks without creating repository instruction mirrors", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);

    const installed = await runCli(fixture, ["install"], { PATH: path });

    expect(installed.exitCode).toBe(0);
    expect(existsSync(join(fixture.repo, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(fixture.repo, "CLAUDE.md"))).toBe(false);
    expect(existsSync(join(fixture.repo, ".cursor"))).toBe(false);
  });
});

test("436 install preserves the repository Workspace Protocol byte for byte", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const protocols = new Map([
      ["AGENTS.md", "# Agent protocol\n\nuser-owned\n"],
      ["CLAUDE.md", "# Claude protocol\r\nuser-owned\r\n"],
    ]);
    for (const [name, content] of protocols) await writeFile(join(fixture.repo, name), content);
    const installed = await runCli(fixture, ["install"], { PATH: path });

    expect(installed.exitCode).toBe(0);
    for (const [name, content] of protocols) {
      expect(await readFile(join(fixture.repo, name), "utf8")).toBe(content);
    }
  });
});

test("614 scripts/install.sh clones the source checkout, installs from it, and fast-forwards on rerun", async () => {
  await withFixture(async (fixture) => {
    const projectRoot = join(import.meta.dir, "..");
    const upstream = join(fixture.root, "upstream");
    await mkdir(upstream, { recursive: true });
    for (const entry of ["package.json", "tsconfig.json", "bin", "src", "scripts", ".gitignore"]) {
      await cp(join(projectRoot, entry), join(upstream, entry), { recursive: true });
    }
    // commit spawns a detached auto-maintenance that repacks loose objects
    // while install.sh is still cloning them; keep the fixture's objects still.
    const git = (args: string[]) =>
      Bun.spawn(["git", "-c", "user.name=Maestro Tests", "-c", "user.email=maestro-tests@example.invalid", "-c", "gc.auto=0", "-c", "maintenance.auto=false", ...args], {
        cwd: upstream,
        stdout: "pipe",
        stderr: "pipe",
      }).exited;
    expect(await git(["init", "-q", "-b", "main"])).toBe(0);
    expect(await git(["add", "."])).toBe(0);
    expect(await git(["commit", "-q", "-m", "upstream"])).toBe(0);

    const { path } = await prepareInstallFixture(fixture);
    const source = join(fixture.home, ".maestro", "source");
    const run = async () => {
      const child = Bun.spawn(["sh", join(projectRoot, "scripts", "install.sh")], {
        cwd: fixture.repo,
        env: {
          ...hostEnvironment(),
          HOME: fixture.home,
          PATH: path,
          SHELL: "/bin/zsh",
          MAESTRO_REPO: upstream,
          MAESTRO_SESSION_ID: "test-session",
          MAESTRO_SESSION_PID: String(process.pid),
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { exitCode: await child.exited, stdout, stderr };
    };

    const first = await run();
    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain(`cloning ${upstream} (main) into ${source}`);
    expect(first.stdout).not.toContain("herdr");
    expect(existsSync(join(source, "bin", "maestro.ts"))).toBe(true);
    const version = await runInstalledCliAt(fixture, fixture.repo, ["version"], { PATH: path });
    expect(version.exitCode).toBe(0);
    expect(version.stdout).toContain(`maestro ${JSON.parse(await readFile(join(projectRoot, "package.json"), "utf8")).version}`);

    const second = await run();
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toContain(`fast-forwarding the source checkout at ${source}`);
  });
});

test("517 scripts/install.sh pins the newest release tag by version, not main's tip", async () => {
  await withFixture(async (fixture) => {
    const projectRoot = join(import.meta.dir, "..");
    const upstream = join(fixture.root, "upstream");
    await mkdir(upstream, { recursive: true });
    for (const entry of ["package.json", "tsconfig.json", "bin", "src", "scripts", ".gitignore"]) {
      await cp(join(projectRoot, entry), join(upstream, entry), { recursive: true });
    }
    const git = (args: string[]) =>
      Bun.spawn(["git", "-c", "user.name=Maestro Tests", "-c", "user.email=maestro-tests@example.invalid", "-c", "gc.auto=0", "-c", "maintenance.auto=false", ...args], {
        cwd: upstream,
        stdout: "pipe",
        stderr: "pipe",
      });
    const gitOut = async (args: string[]) => (await new Response(git(args).stdout).text()).trim();
    expect(await git(["init", "-q", "-b", "main"]).exited).toBe(0);
    expect(await git(["add", "."]).exited).toBe(0);
    expect(await git(["commit", "-q", "-m", "upstream"]).exited).toBe(0);
    // v0.9.0 sorts ABOVE v0.10.0 lexicographically, so a plain sort picks the
    // older release; only a version-aware comparison gets this right.
    expect(await git(["tag", "v0.9.0"]).exited).toBe(0);
    expect(await git(["commit", "-q", "--allow-empty", "-m", "release"]).exited).toBe(0);
    expect(await git(["tag", "v0.10.0"]).exited).toBe(0);
    const release = await gitOut(["rev-parse", "v0.10.0^{}"]);
    // Mid-flight work lands after the release; an adopter must not get this.
    expect(await git(["commit", "-q", "--allow-empty", "-m", "unreleased work"]).exited).toBe(0);
    const tip = await gitOut(["rev-parse", "HEAD"]);
    expect(release).not.toBe(tip);

    const { path } = await prepareInstallFixture(fixture);
    const source = join(fixture.home, ".maestro", "source");
    const run = async (extra: Record<string, string> = {}) => {
      const child = Bun.spawn(["sh", join(projectRoot, "scripts", "install.sh")], {
        cwd: fixture.repo,
        env: {
          ...hostEnvironment(),
          HOME: fixture.home,
          PATH: path,
          SHELL: "/bin/zsh",
          MAESTRO_REPO: upstream,
          MAESTRO_SESSION_ID: "test-session",
          MAESTRO_SESSION_PID: String(process.pid),
          ...extra,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { exitCode: await child.exited, stdout, stderr };
    };
    const sourceGit = async (args: string[]) =>
      (await new Response(Bun.spawn(["git", "-C", source, ...args], { stdout: "pipe", stderr: "pipe" }).stdout).text()).trim();

    const pinned = await run();
    expect(pinned.exitCode).toBe(0);
    expect(await sourceGit(["rev-parse", "HEAD"])).toBe(release);
    // A branch, not a detached HEAD: lifecycle.ts refuses to update a detached
    // checkout, so pinning must not cost the fast-forward contract.
    expect(await sourceGit(["symbolic-ref", "--quiet", "--short", "HEAD"])).toBe("maestro-release");

    const explicit = await run({ MAESTRO_REF: "main", MAESTRO_SOURCE_DIR: join(fixture.home, "dev-source") });
    expect(explicit.exitCode).toBe(0);
    const devHead = (await new Response(
      Bun.spawn(["git", "-C", join(fixture.home, "dev-source"), "rev-parse", "HEAD"], { stdout: "pipe", stderr: "pipe" }).stdout,
    ).text()).trim();
    expect(devHead).toBe(tip);
  });
}, 120_000);

test("312 scripts/install.sh refuses a bun older than the lockfile's bun floor and names it", async () => {
  await withFixture(async (fixture) => {
    const projectRoot = join(import.meta.dir, "..");
    const shims = join(fixture.root, "old-bun");
    await mkdir(shims, { recursive: true });
    await writeFile(join(shims, "bun"), "#!/bin/sh\necho 1.3.14\n");
    await chmod(join(shims, "bun"), 0o755);
    const child = Bun.spawn(["sh", join(projectRoot, "scripts", "install.sh")], {
      cwd: fixture.repo,
      env: { ...hostEnvironment(), HOME: fixture.home, PATH: `${shims}:${process.env.PATH ?? ""}` },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderr = await new Response(child.stderr).text();
    expect(await child.exited).toBe(1);
    expect(stderr).toContain("bun 1.3.14 is too old");
    expect(stderr).toContain("bun >= 1.4.0");
  });
});

test("313 scripts/install.sh --help prints usage and exits before touching the machine", async () => {
  await withFixture(async (fixture) => {
    const projectRoot = join(import.meta.dir, "..");
    const run = async (arg: string) => {
      const child = Bun.spawn(["sh", join(projectRoot, "scripts", "install.sh"), arg], {
        cwd: fixture.repo,
        env: { ...hostEnvironment(), HOME: fixture.home },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { exitCode: await child.exited, stdout, stderr };
    };
    const help = await run("--help");
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("usage: install.sh");
    expect(help.stdout).toContain("MAESTRO_SOURCE_DIR");
    expect(existsSync(join(fixture.home, ".maestro", "source"))).toBe(false);

    const unknown = await run("--bogus");
    expect(unknown.exitCode).toBe(2);
    expect(unknown.stderr).toContain("unknown argument --bogus");
    expect(existsSync(join(fixture.home, ".maestro", "source"))).toBe(false);
  });
});

// d906: maestro ships no sub-agent definitions, so install removes the ones an
// earlier install rendered - recognised by the lines the renderer wrote, never
// by the file name alone.
test("retire-agent-files: install removes the maestro-* agent files an earlier install rendered, keeps a hand-written maestro- file without the renderer's lines, reports the count once, and a second install says nothing (d906)", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const claudeAgents = join(fixture.home, ".claude", "agents");
    const codexHome = join(fixture.home, ".codex");
    const codexAgents = join(codexHome, "agents");
    for (const directory of [claudeAgents, codexAgents]) await mkdir(directory, { recursive: true });
    const rendered = new Map([
      [join(claudeAgents, "maestro-delegate.md"), '---\nname: maestro-delegate\ndescription: "Delegate"\nmodel: opus\n---\n\nRole: Delegate.\n'],
      [join(claudeAgents, "maestro-lead.md"), '---\nname: maestro-lead\ndescription: "old seat file"\n---\n\nRole: Lead.\n'],
      [join(codexAgents, "maestro-delegate.toml"), 'name = "maestro-delegate"\ndescription = "Delegate"\nmodel = "opus"\ndeveloper_instructions = """\nRole: Delegate.\n"""\n'],
      [join(codexAgents, "maestro-peer.toml"), 'name = "maestro-peer"\ndescription = "bounded execution"\ndeveloper_instructions = """\nRole: Peer.\n"""\n'],
    ]);
    const handWritten = new Map([
      [join(claudeAgents, "maestro-mine.md"), "---\nname: my-own-agent\n---\nhand written\n"],
      [join(codexAgents, "maestro-mine.toml"), 'name = "Mine"\ndeveloper_instructions = "mine"\n'],
      [join(codexHome, "maestro-mine.config.toml"), 'model = "gpt-5"\nmodel_provider = "mine"\n'],
    ]);
    for (const [file, content] of [...rendered, ...handWritten]) await writeFile(file, content);
    const foreign = join(codexHome, "thread_history_1.sqlite");
    await writeFile(foreign, "another tool's data");
    await chmod(foreign, 0o000);

    const first = await runCli(fixture, ["install"], { PATH: path });
    expect({ exitCode: first.exitCode, stderr: first.stderr }).toMatchObject({ exitCode: 0 });
    expect(first.stdout.match(/retired \d+ maestro agent files/g)).toEqual(["retired 4 maestro agent files"]);
    for (const file of rendered.keys()) expect({ file, exists: existsSync(file) }).toEqual({ file, exists: false });
    for (const [file, content] of handWritten) expect(await readFile(file, "utf8")).toBe(content);

    const second = await runCli(fixture, ["install"], { PATH: path });
    expect(second.exitCode).toBe(0);
    expect(second.stdout).not.toContain("retired");
    for (const [file, content] of handWritten) expect(await readFile(file, "utf8")).toBe(content);
  });
}, 30_000);

test("retire-slp-files: install retires the seat dirs, the seat token and the slp files an earlier install wrote, keeps every sibling, and reports what it left for the owner (F7, F14)", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const home = fixture.home;
    const seatRoot = join(home, ".maestro", "claude");
    const linkedProjects = join(home, ".claude", "projects");
    await mkdir(linkedProjects, { recursive: true });
    await writeFile(join(linkedProjects, "session.jsonl"), "owner transcript\n");
    for (const seat of ["lead", "peer"]) {
      await mkdir(join(seatRoot, seat, "agents"), { recursive: true });
      await writeFile(join(seatRoot, seat, "settings.json"), "{}\n");
      await writeFile(join(seatRoot, seat, "agents", `maestro-${seat}.md`), `---\nname: maestro-${seat}\n---\n`);
    }
    await symlink(linkedProjects, join(seatRoot, "lead", "projects"));
    const linkedSeat = join(home, "elsewhere", "team-supervisor");
    await mkdir(linkedSeat, { recursive: true });
    await symlink(linkedSeat, join(seatRoot, "team-supervisor"));
    await writeFile(join(home, ".maestro", "source.json"), '{"path":"/nowhere"}\n');
    await mkdir(join(home, ".maestro", "runtime"), { recursive: true });
    await writeFile(join(seatRoot, "oauth-token"), "sk-seat-token\n", { mode: 0o600 });
    const codex = join(home, ".codex");
    await mkdir(codex, { recursive: true });
    await writeFile(join(codex, "maestro-lead.config.toml"), 'model = "opus"\ndeveloper_instructions = """\nRole: Lead.\n"""\n');
    const room = join(home, "maestro");
    await mkdir(join(room, ".maestro", "packs"), { recursive: true });
    await writeFile(join(room, ".maestro", "packs", "0a1b.md"), "pinned pack\n");
    await writeFile(join(room, "herdr-plugin.toml"), 'id = "maestro"\n');
    await writeFile(join(room, "shellrc"), "alias hm=_maestro_home\n");
    await writeFile(join(fixture.repo, ".maestro", "SLP.md"), "project pin\n");
    const rc = `export OWNER_SETTING=kept\n${shellSourceLine}\n`;
    await writeFile(join(home, ".zshrc"), rc);

    const decoys = new Map([
      [join(seatRoot, "notes.txt"), "a sibling of the seats\n"],
      [join(home, ".maestro", "maestro.db"), "home store bytes\n"],
      [join(home, ".maestro", "trust.json"), '{"trusted":true}\n'],
      [join(codex, "maestro-mine.config.toml"), 'model = "gpt-5"\nmodel_provider = "mine"\n'],
      [join(codex, "config.toml"), 'model = "gpt-5"\n'],
      [join(room, "OWNER.md"), "# OWNER\n\n## Seats\n\nRecord a ruling with `maestro decide`.\n"],
      [join(room, "SLP.md"), "# SLP v2 Workspace Pack\nowner edit\n"],
      [join(room, "profiles", "lead.md"), "---\nharness: claude\n---\n"],
      [join(room, ".maestro", "topic", "kept.md"), "a room topic\n"],
      [join(linkedProjects, "session.jsonl"), "owner transcript\n"],
      [join(linkedSeat, "settings.json"), "a directory a seat link pointed at\n"],
    ]);
    for (const [file, content] of decoys) {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }

    const environment = { PATH: path, SHELL: "/bin/zsh" };
    const first = await runCli(fixture, ["install"], environment);
    expect({ exitCode: first.exitCode, stderr: first.stderr }).toMatchObject({ exitCode: 0 });
    const pin = join(await realpath(fixture.repo), ".maestro", "SLP.md");
    expect(first.stdout).toContain(
      "\nretired: ~/.maestro/claude/lead, ~/.maestro/claude/peer, ~/.maestro/claude/team-supervisor, " +
        "~/.maestro/claude/oauth-token, ~/.codex/maestro-lead.config.toml, ~/maestro/herdr-plugin.toml, " +
        `~/maestro/shellrc, ~/maestro/.maestro/packs, ${pin}\n`,
    );
    expect(first.stdout).toContain(
      "\nleft for the owner: ~/maestro/SLP.md, ~/maestro/OWNER.md, ~/maestro/profiles, the shellrc line in ~/.zshrc\n",
    );
    for (const gone of [
      join(seatRoot, "lead"),
      join(seatRoot, "peer"),
      join(seatRoot, "team-supervisor"),
      join(seatRoot, "oauth-token"),
      join(codex, "maestro-lead.config.toml"),
      join(room, "herdr-plugin.toml"),
      join(room, "shellrc"),
      join(room, ".maestro", "packs"),
      pin,
    ]) {
      expect({ gone, exists: existsSync(gone) }).toEqual({ gone, exists: false });
    }
    for (const [file, content] of decoys) {
      expect({ file, content: await readFile(file, "utf8") }).toEqual({ file, content });
    }
    for (const kept of [join(home, ".maestro", "source.json"), join(home, ".maestro", "runtime", "bin", "maestro.ts")]) {
      expect({ kept, exists: existsSync(kept) }).toEqual({ kept, exists: true });
    }
    expect(await readFile(join(home, ".zshrc"), "utf8")).toBe(rc);

    const second = await runInstalledCliAt(fixture, fixture.repo, ["install"], environment);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).not.toContain("retired:");
    expect(second.stdout).toContain("\nleft for the owner: ~/maestro/SLP.md, ~/maestro/OWNER.md, ~/maestro/profiles, the shellrc line in ~/.zshrc\n");
    expect(await readFile(join(home, ".zshrc"), "utf8")).toBe(rc);
  });
}, 30_000);
