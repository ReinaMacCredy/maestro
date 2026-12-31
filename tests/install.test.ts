import { expect, test } from "bun:test";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, ok, read, run, spawnArgs } from "./helpers.ts";

const scripts = join(import.meta.dir, "..", "scripts");
const windows = process.platform === "win32";

test("installers give existing agents the same short guide once and preserve personal instructions", () => {
  const { home, repo } = fixture();
  const { env } = spawnArgs([], repo, home);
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
