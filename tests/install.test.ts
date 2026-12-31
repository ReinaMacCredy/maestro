import { expect, test } from "bun:test";
import { chmodSync, copyFileSync, linkSync, readdirSync, realpathSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, ok, read, run, spawnArgs } from "./helpers.ts";

const scripts = join(import.meta.dir, "..", "scripts");
const windows = process.platform === "win32";

test("installers give existing agents the same short guide once and preserve personal instructions", () => {
  const { home, repo } = fixture();
  const { env } = spawnArgs([], repo, home);
  if (windows) {
    // PowerShell resolves extensionless commands such as git through PATHEXT.
    for (const key of ["SystemRoot", "windir", "PSModulePath", "PATHEXT"]) {
      const value = process.env[key];
      if (value) env[key] = value;
    }
    env.PATHEXT ||= ".COM;.EXE;.BAT;.CMD";
    env.TEMP = env.TMP = env.APPDATA = env.LOCALAPPDATA = home;
  }
  const source = join(repo, "src");
  mkdirSync(source);
  writeFileSync(join(source, "project.ts"), "");
  git(repo, "add", "src");
  git(repo, "commit", "-qm", "project commands");
  git(repo, "tag", "1.1.0");
  const codex = join(home, ".codex");
  const claude = join(home, ".claude");
  const agents = join(codex, "AGENTS.md");
  const instructions = join(claude, "CLAUDE.md");
  const initial = "# Local rules\r\nGiữ nguyên";

  const install = (enabled = "1") => {
    // Keep Bun's global package manager off the host on Windows.
    const cmd = windows
      ? ["pwsh", "-NoProfile", "-Command", `
        function bun { $global:LASTEXITCODE = 0; if ($args[0] -eq "--version") { "1.4.0" } elseif ($args[0] -eq "pm") { $env:USERPROFILE } }
        & $env:INSTALLER
      `]
      : ["sh", join(scripts, "install.sh")];
    const result = Bun.spawnSync(cmd, { cwd: repo, env: { ...env, MAESTRO_REPO: repo, MAESTRO_REF: "1.1.0",
      INSTALLER: join(scripts, "install.ps1"), MAESTRO_AGENT_GUIDE: enabled } });
    if (result.exitCode !== 0) throw Error(result.stderr.toString());
  };
  install();
  expect(existsSync(codex)).toBe(false);
  expect(existsSync(claude)).toBe(false);
  mkdirSync(codex);
  mkdirSync(claude);
  writeFileSync(agents, initial);
  install("0");
  expect(read(agents)).toBe(initial);
  expect(existsSync(instructions)).toBe(false);
  install();
  const first = read(agents);
  expect(first.startsWith(initial)).toBe(true);
  expect(first).toContain("<!-- maestro:guide -->");
  const block = read(instructions).trim();
  expect(first.trimEnd().endsWith(block)).toBe(true);
  for (const script of ["install.sh", "install.ps1"]) {
    expect(read(join(scripts, script)).replaceAll("\r\n", "\n")).toContain(block.replaceAll("\r\n", "\n"));
  }
  for (const name of ["project", "why", "impact", "verify", "record"]) expect(block).toContain("maestro " + name);
  expect(ok(run(["help"], repo, home))).toContain("maestro project");
  install();
  expect(read(agents)).toBe(first);
  expect(read(instructions).trim()).toBe(block);
  expect(existsSync(join(repo, "AGENTS.md"))).toBe(false);
  expect(existsSync(join(repo, "CLAUDE.md"))).toBe(false);
  writeFileSync(agents, "My own maestro why <file> guidance");
  install();
  expect(read(agents)).toBe("My own maestro why <file> guidance");
  if (!windows) {
    const other = join(home, "other");
    mkdirSync(other);
    symlinkSync(agents, join(other, "AGENTS.md"));
    writeFileSync(agents, "preserve linked file");
    env.CODEX_HOME = other;
    install();
    expect(read(agents)).toBe("preserve linked file");
  }
}, 30000);

test("guide and uninstall preview, restore exact bytes and recover after interrupted cleanup", () => {
  const { home, repo } = fixture();
  const codex = join(home, "custom codex");
  const claude = join(home, ".claude");
  mkdirSync(codex);
  mkdirSync(claude);
  const file = join(codex, "AGENTS.md");
  const created = join(claude, "CLAUDE.md");
  const before = "\uFEFF# My rules\r\nGiữ nguyên\r\n";
  writeFileSync(file, before);
  const cli = (...args: string[]) => run(args, repo, home, { CODEX_HOME: codex });
  expect(ok(cli("guide"))).toContain("would add");
  expect(read(file)).toBe(before);
  expect(existsSync(created)).toBe(false);
  ok(cli("guide", "--apply"));
  const installed = read(file);
  expect(installed).toContain("maestro why");
  expect(installed.startsWith(before)).toBe(true);
  ok(cli("guide", "--apply"));
  expect(read(file)).toBe(installed);
  expect(ok(cli("uninstall"))).toContain("would remove");
  expect(read(file)).toBe(installed);
  expect(cli("uninstall", "extra", "--apply").code).toBe(2);
  expect(cli("uninstall", "--apply", "--home").code).toBe(2);
  expect(read(file)).toBe(installed);
  writeFileSync(file, before);
  ok(cli("uninstall", "--apply"));
  expect(existsSync(created)).toBe(false);
  ok(cli("guide", "--apply"));
  ok(cli("guide", "--remove", "--apply"));
  expect(read(file)).toBe(before);
  expect(existsSync(created)).toBe(false);
  ok(cli("uninstall", "--apply"));
  expect(read(file)).toBe(before);
}, 30000);

test("updates and removal preserve manual, modified, duplicated, partial and linked instructions", () => {
  const { home, repo } = fixture();
  const dir = join(home, ".codex");
  mkdirSync(dir);
  const file = join(dir, "AGENTS.md");
  const cli = (...args: string[]) => run(args, repo, home);
  const old = read(join(scripts, "install.sh")).match(/<!-- maestro:guide -->[\s\S]*?<!-- \/maestro:guide -->/)![0];
  writeFileSync(file, "Original\n\n" + old + "\n");
  ok(cli("guide", "--apply"));
  const updated = read(file);
  expect(updated).not.toContain(old);
  expect(updated).toContain("maestro why");
  ok(cli("uninstall", "--apply"));
  expect(read(file)).toBe("Original");
  for (const text of [
    updated.repeat(2),
    updated.replace("maestro why", "my own command"),
    old.slice(0, -9),
    "Use maestro project sparingly",
    "<!-- /maestro:guide -->",
    "x\0y",
  ]) {
    writeFileSync(file, text);
    ok(cli("guide", "--apply"));
    expect(read(file)).toBe(text);
    ok(cli("uninstall", "--apply"));
    expect(read(file)).toBe(text);
  }
  if (!windows) {
    writeFileSync(file, updated);
    symlinkSync(file, join(dir, "CLAUDE.md"));
    ok(run(["uninstall", "--apply"], repo, home, { CODEX_HOME: join(home, "none"), CLAUDE_CONFIG_DIR: dir }));
    expect(read(file)).toBe(updated);
  }
}, 30000);

test.skipIf(windows)(
  "installed command uninstalls its own clean checkout and preserves user data and modified checkouts",
  () => {
    const { home, repo } = fixture();
    const { env } = spawnArgs([], repo, home);
    const source = join(home, ".maestro", "source");
    const shim = join(home, ".local", "bin", "maestro");
    const agents = join(home, ".codex", "AGENTS.md");
    const sentinel = join(home, "maestro", "owner");
    mkdirSync(join(home, ".codex"));
    mkdirSync(join(home, "maestro"));
    writeFileSync(sentinel, "Reina");
    for (const dir of ["src", "bin"]) {
      mkdirSync(join(repo, dir));
      for (const name of readdirSync(join(scripts, "..", dir))) {
        if (name.endsWith(".ts") || name === "overview.html") copyFileSync(join(scripts, "..", dir, name), join(repo, dir, name));
      }
    }
    git(repo, "add", "src", "bin");
    git(repo, "commit", "-qm", "installed CLI");
    git(repo, "tag", "1.2.0");
    function exec(...args: string[]) {
      const r = Bun.spawnSync(args, { cwd: repo, env: { ...env, MAESTRO_REPO: repo } });
      if (r.exitCode !== 0) throw Error(r.stderr.toString());
      return r.stdout.toString();
    }
    const install = () => exec("sh", join(scripts, "install.sh"));
    mkdirSync(join(home, ".local", "bin"), { recursive: true });
    symlinkSync(sentinel, shim + ".tmp");
    install();
    expect(read(sentinel)).toBe("Reina");
    expect(read(agents)).toContain("maestro:guide created");
    expect(exec(shim, "uninstall")).toContain("would move to Trash");
    expect(existsSync(shim)).toBe(true);
    expect(existsSync(source)).toBe(true);
    exec(shim, "uninstall", "--apply");
    for (const path of [shim, agents, source]) expect(existsSync(path)).toBe(false);
    expect(read(sentinel)).toBe("Reina");
    install();
    writeFileSync(join(source, "private"), "work");
    git(source, "stash", "push", "-u");
    expect(exec(shim, "uninstall")).toContain("kept custom");
    const local = join(source, ".maestro", "topic", "unsaved");
    mkdirSync(local, { recursive: true });
    writeFileSync(join(local, "work.md"), "preserved");
    expect(exec(shim, "uninstall", "--apply")).toContain("kept custom");
    expect(read(join(local, "work.md"))).toBe("preserved");
    expect(existsSync(shim)).toBe(false);
    expect(read(sentinel)).toBe("Reina");
  },
  30000,
);

test("guide preserves appended instructions, empty files and hard links and can retry after a Trash failure", () => {
  const { home, repo } = fixture();
  const dir = join(home, ".codex");
  mkdirSync(dir);
  const file = join(dir, "AGENTS.md");
  const cli = (...args: string[]) => run(args, repo, home);
  writeFileSync(file, "before");
  ok(cli("guide", "--apply"));
  writeFileSync(file, read(file) + "after\n");
  ok(cli("guide", "--remove", "--apply"));
  expect(read(file)).toBe("before\n\nafter\n");
  writeFileSync(file, "");
  ok(cli("guide", "--apply"));
  ok(cli("guide", "--remove", "--apply"));
  expect(read(file)).toBe("");
  mkdirSync(join(home, ".claude"));
  ok(cli("guide", "--apply"));
  const blocked = join(home, "blocked");
  writeFileSync(blocked, "unchanged");
  expect(run(["uninstall", "--apply"], repo, home, { MAESTRO_TRASH: blocked }).code).not.toBe(0);
  expect(read(file)).toBe("");
  expect(read(blocked)).toBe("unchanged");
  ok(cli("uninstall", "--apply"));
  expect(existsSync(join(home, ".claude", "CLAUDE.md"))).toBe(false);
  if (!windows) {
    chmodSync(file, 0o444);
    ok(cli("guide", "--apply"));
    expect(read(file)).toBe("");
    chmodSync(file, 0o600);
  }
  linkSync(file, join(home, "other"));
  ok(cli("guide", "--apply"));
  expect(read(file)).toBe("");
}, 30000);

test("a guide that CLAUDE.md imports or links to is reported by path, never copied or edited", () => {
  const { home, repo } = fixture();
  const dir = join(home, ".claude");
  const agents = join(home, ".agents");
  mkdirSync(dir);
  mkdirSync(agents);
  const entry = join(dir, "CLAUDE.md");
  const shared = join(agents, "AGENTS.md");
  const cli = (...args: string[]) => ok(run(args, repo, home));
  const old = read(join(scripts, "install.sh")).match(/<!-- maestro:guide -->[\s\S]*?<!-- \/maestro:guide -->/)![0];
  const text = "# Mine\n\n@rules/first.md\n";
  mkdirSync(join(dir, "rules"));
  writeFileSync(join(dir, "rules", "first.md"), "@~/.agents/AGENTS.md\n@../CLAUDE.md\n");
  writeFileSync(entry, text);
  writeFileSync(shared, old + "\n");
  for (const args of [["guide"], ["guide", "--apply"], ["guide", "--remove", "--apply"], ["uninstall", "--apply"]]) {
    const out = cli(...args);
    expect(out).toContain(realpathSync(shared));
    expect(out).toContain("by hand");
    expect(read(entry)).toBe(text);
    expect(read(shared)).toBe(old + "\n");
  }
  writeFileSync(shared, "Use maestro why sparingly\n");
  expect(cli("guide", "--apply")).toContain("custom instructions");
  expect(read(entry)).toBe(text);
  // Claude Code does not import paths inside code, so those files do not carry the guide.
  writeFileSync(shared, old + "\n");
  writeFileSync(entry, "`@~/.agents/AGENTS.md`\n\n```\n@~/.agents/AGENTS.md\n```\n");
  expect(cli("guide", "--apply")).toContain("applied add");
  if (!windows) {
    const linked = join(home, "linked");
    mkdirSync(linked);
    symlinkSync(shared, join(linked, "CLAUDE.md"));
    const out = ok(run(["uninstall", "--apply"], repo, home, { CLAUDE_CONFIG_DIR: linked }));
    expect(out).toContain(realpathSync(shared));
    expect(out).toContain("by hand");
    expect(read(shared)).toBe(old + "\n");
  }
}, 30000);
