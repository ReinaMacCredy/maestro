import { expect } from "bun:test";
import { Database } from "bun:sqlite";
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

export interface Fixture {
  home: string;
  repo: string;
  root: string;
}

export interface CliResult {
  exitCode: number;
  stderr: string;
  stdout: string;
}

export interface InstallFixture {
  localBin: string;
  path: string;
  shim: string;
}

const cli = join(import.meta.dir, "..", "bin", "maestro.ts");

export const shellSourceLine =
  '[[ -f "$HOME/maestro/shellrc" ]] && source "$HOME/maestro/shellrc" # maestro';

// The suite may run inside a Herdr pane; a test that spawns the CLI itself
// must not hand it the live socket or pane identity.
export function hostEnvironment(): Record<string, string | undefined> {
  const environment: Record<string, string | undefined> = { ...process.env };
  for (const name of Object.keys(environment)) {
    if (name.startsWith("HERDR_")) delete environment[name];
  }
  return environment;
}

export async function withFixture<T>(run: (fixture: Fixture) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "maestro-stage1-"));
  const fixture = {
    root,
    home: join(root, "home"),
    repo: join(root, "repo"),
  };
  await mkdir(join(fixture.repo, ".maestro", "plugins"), { recursive: true });
  await mkdir(fixture.home, { recursive: true });
  await writeConfig(fixture, []);

  try {
    return await run(fixture);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export async function runCli(
  fixture: Fixture,
  args: string[],
  env: Record<string, string | undefined> = {},
  stdin?: string,
): Promise<CliResult> {
  return runCliAt(fixture, fixture.repo, args, env, stdin);
}

export async function runCliAt(
  fixture: Fixture,
  cwd: string,
  args: string[],
  env: Record<string, string | undefined> = {},
  stdin?: string,
): Promise<CliResult> {
  return runCliBinary(fixture, cli, cwd, args, env, stdin);
}

export async function runInstalledCliAt(
  fixture: Fixture,
  cwd: string,
  args: string[],
  env: Record<string, string | undefined> = {},
  stdin?: string,
): Promise<CliResult> {
  return runCliBinary(
    fixture,
    join(fixture.home, ".local", "bin", "maestro"),
    cwd,
    args,
    env,
    stdin,
  );
}

async function runCliBinary(
  fixture: Fixture,
  binary: string,
  cwd: string,
  args: string[],
  env: Record<string, string | undefined>,
  stdin?: string,
): Promise<CliResult> {
  const command = binary === cli ? [process.execPath, binary, ...args] : [binary, ...args];
  return spawnCli(fixture, command, cwd, env, stdin);
}

// w718 (d31, d120): hostEnvironment() strips HERDR_*, but a caller-supplied
// HOME override walked straight past that guard. herdrSocketPath() falls back
// to <HOME>/.config/herdr/herdr.sock when HERDR_SOCKET_PATH is unset, so a
// test that handed the CLI the real HOME reached the owner's live daemon and
// spawned real teams into their session. The stripping was sound; the bypass
// was HOME. Refuse any HOME outside the fixture that resolves to an existing
// Herdr socket, unless the trusted-project valve is explicitly open - that
// valve is what makes a deliberate live journey legible instead of ambient.
export function assertNoLiveHerdrSocket(
  fixture: Fixture,
  childEnvironment: Record<string, string | undefined>,
): void {
  if (process.env.MAESTRO_HERDR_TRUSTED_PROJECT) return;
  const home = childEnvironment.HOME;
  if (!home) return;
  const resolved = resolve(home);
  if (resolved === resolve(fixture.home) || resolved.startsWith(resolve(fixture.root))) return;
  if (childEnvironment.HERDR_SOCKET_PATH) {
    throw new Error(
      `test refused: HERDR_SOCKET_PATH ${childEnvironment.HERDR_SOCKET_PATH} is set outside the fixture`,
    );
  }
  const socket = join(resolved, ".config", "herdr", "herdr.sock");
  if (existsSync(socket)) {
    throw new Error(
      `test refused: HOME ${resolved} resolves to the live Herdr socket ${socket}; ` +
        "a fixture CLI must not reach the owner's daemon (w718, d31). Set " +
        "MAESTRO_HERDR_TRUSTED_PROJECT to opt into a deliberate live journey.",
    );
  }
}

async function spawnCli(
  fixture: Fixture,
  command: string[],
  cwd: string,
  env: Record<string, string | undefined>,
  stdin?: string,
): Promise<CliResult> {
  const childEnvironment: Record<string, string | undefined> = {
    ...hostEnvironment(),
    HOME: fixture.home,
    MAESTRO_SESSION_ID: "test-session",
    MAESTRO_SESSION_PID: String(process.pid),
  };
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) {
      delete childEnvironment[name];
    } else {
      childEnvironment[name] = value;
    }
  }
  assertNoLiveHerdrSocket(fixture, childEnvironment);
  const child = Bun.spawn(command, {
    cwd,
    env: childEnvironment,
    stdin: stdin === undefined ? undefined : new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

const lastGenerationOneCommit = "9cddedfc0effbb04b3eaa48e57e7edbe6ed9ee6e";
const closeFactsBaseCommit = "cfa940b2672e401ebb73e9e9876170fa19a14792";
const checksBaseCommit = "91b367f03c2d82998ccdb4d36ee7eb76910af73c";
const archivedTrees = new Map<string, Promise<string>>();

function archivedTree(commit: string): Promise<string> {
  const known = archivedTrees.get(commit);
  if (known) return known;
  const archived = (async () => {
    const tree = join(tmpdir(), `maestro-tree-${commit}`);
    if (existsSync(join(tree, "bin", "maestro.ts"))) return tree;
    const staging = await mkdtemp(join(tmpdir(), "maestro-tree-"));
    const archive = join(staging, "tree.tar");
    for (const command of [
      ["git", "archive", "--format=tar", "-o", archive, commit],
      ["tar", "-xf", archive, "-C", staging],
    ]) {
      const result = await runTool(command, join(import.meta.dir, ".."));
      if (result.exitCode !== 0) throw new Error(`${command.join(" ")}: ${result.stderr}`);
    }
    await rm(archive);
    try {
      await rename(staging, tree);
    } catch (error) {
      if (!existsSync(join(tree, "bin", "maestro.ts"))) throw error;
      await rm(staging, { recursive: true, force: true });
    }
    return tree;
  })();
  archivedTrees.set(commit, archived);
  return archived;
}

// Generation-1 stores in tests are written by the release that wrote them, never hand-built.
export function olderMaestroTree(): Promise<string> {
  return archivedTree(lastGenerationOneCommit);
}

export function closeFactsBaseTree(): Promise<string> {
  return archivedTree(closeFactsBaseCommit);
}

export function checksBaseTree(): Promise<string> {
  return archivedTree(checksBaseCommit);
}

export async function runOlderCli(
  fixture: Fixture,
  args: string[],
  env: Record<string, string | undefined> = {},
): Promise<CliResult> {
  return runOlderCliAt(fixture, fixture.repo, args, env);
}

export async function runOlderCliAt(
  fixture: Fixture,
  cwd: string,
  args: string[],
  env: Record<string, string | undefined> = {},
): Promise<CliResult> {
  return spawnCli(fixture, [process.execPath, join(await olderMaestroTree(), "bin", "maestro.ts"), ...args], cwd, env);
}

export async function runTreeCliAt(
  fixture: Fixture,
  tree: string,
  cwd: string,
  args: string[],
  env: Record<string, string | undefined> = {},
  stdin?: string,
): Promise<CliResult> {
  return spawnCli(fixture, [process.execPath, join(tree, "bin", "maestro.ts"), ...args], cwd, env, stdin);
}

export async function runShellAt(
  fixture: Fixture,
  cwd: string,
  command: string,
  env: Record<string, string | undefined> = {},
  stdin?: string,
): Promise<CliResult> {
  return spawnCli(fixture, ["/bin/sh", "-c", command], cwd, env, stdin);
}

export async function prepareInstallFixture(
  fixture: Fixture,
  shimSource = "#!/bin/sh\necho legacy-maestro\n",
): Promise<InstallFixture> {
  const localBin = join(fixture.home, ".local", "bin");
  const shim = join(localBin, "maestro");
  await mkdir(localBin, { recursive: true });
  await writeFile(shim, shimSource);
  await chmod(shim, 0o755);
  return {
    localBin,
    path: [localBin, dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
    shim,
  };
}

export interface RetiredSlpSeed {
  decoys: Map<string, string>;
  gone: string[];
  left: string;
  rc: string;
  retired: string;
}

export async function seedRetiredSlpFiles(home: string, repo: string): Promise<RetiredSlpSeed> {
  const seatRoot = join(home, ".maestro", "claude");
  const linkedProjects = join(home, ".claude", "projects");
  await mkdir(linkedProjects, { recursive: true });
  for (const seat of ["lead", "peer"]) {
    await mkdir(join(seatRoot, seat, "agents"), { recursive: true });
    await writeFile(join(seatRoot, seat, "settings.json"), "{}\n");
    await writeFile(join(seatRoot, seat, "agents", `maestro-${seat}.md`), `---\nname: maestro-${seat}\n---\n`);
  }
  await symlink(linkedProjects, join(seatRoot, "lead", "projects"));
  const linkedSeat = join(home, "elsewhere", "team-supervisor");
  await mkdir(linkedSeat, { recursive: true });
  await symlink(linkedSeat, join(seatRoot, "team-supervisor"));
  await writeFile(join(seatRoot, "oauth-token"), "sk-seat-token\n", { mode: 0o600 });
  const codex = join(home, ".codex");
  await mkdir(codex, { recursive: true });
  await writeFile(join(codex, "maestro-lead.config.toml"), 'model = "opus"\ndeveloper_instructions = """\nRole: Lead.\n"""\n');
  const room = join(home, "maestro");
  await mkdir(join(room, ".maestro", "packs"), { recursive: true });
  await writeFile(join(room, ".maestro", "packs", "0a1b.md"), "pinned pack\n");
  await writeFile(join(room, "herdr-plugin.toml"), 'id = "maestro"\n');
  await writeFile(join(room, "shellrc"), "alias hm=_maestro_home\n");
  await mkdir(join(repo, ".maestro"), { recursive: true });
  await writeFile(join(repo, ".maestro", "SLP.md"), "project pin\n");
  const rc = `export OWNER_SETTING=kept\n${shellSourceLine}\n`;
  await writeFile(join(home, ".zshrc"), rc);

  const decoys = new Map([
    [join(seatRoot, "notes.txt"), "a sibling of the seats\n"],
    [join(home, ".maestro", "store.db"), "home store bytes\n"],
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
  const pin = join(await realpath(repo), ".maestro", "SLP.md");
  return {
    decoys,
    gone: [
      join(seatRoot, "lead"),
      join(seatRoot, "peer"),
      join(seatRoot, "team-supervisor"),
      join(seatRoot, "oauth-token"),
      join(codex, "maestro-lead.config.toml"),
      join(room, "herdr-plugin.toml"),
      join(room, "shellrc"),
      join(room, ".maestro", "packs"),
      pin,
    ],
    left:
      "\nleft for the owner: ~/maestro/SLP.md, ~/maestro/OWNER.md, ~/maestro/profiles, the shellrc line in ~/.zshrc, " +
      'the herdr plugin link "maestro" (run: herdr plugin unlink maestro)\n',
    rc,
    retired:
      "\nretired: ~/.maestro/claude/lead, ~/.maestro/claude/peer, ~/.maestro/claude/team-supervisor, " +
      "~/.maestro/claude/oauth-token, ~/.codex/maestro-lead.config.toml, ~/maestro/herdr-plugin.toml, " +
      `~/maestro/shellrc, ~/maestro/.maestro/packs, ${pin}\n`,
  };
}

export async function expectRetiredSlpFiles(seed: RetiredSlpSeed): Promise<void> {
  for (const gone of seed.gone) {
    expect({ gone, exists: existsSync(gone) }).toEqual({ gone, exists: false });
  }
  for (const [file, content] of seed.decoys) {
    expect({ file, content: await readFile(file, "utf8") }).toEqual({ file, content });
  }
}

export async function initializeGitRepository(repo: string): Promise<void> {
  await mkdir(join(repo, ".maestro"), { recursive: true });
  const config = join(repo, ".maestro", "config");
  if (!(await Bun.file(config).exists())) {
    await writeFile(config, `${JSON.stringify({ plugins: [] })}\n`);
  }
  const commands = [
    ["git", "init", "-b", "main"],
    ["git", "add", ".maestro/config"],
    [
      "git",
      "-c",
      "user.name=Maestro Tests",
      "-c",
      "user.email=maestro-tests@example.invalid",
      "commit",
      "-m",
      "fixture",
    ],
  ];
  for (const command of commands) {
    const result = await runTool(command, repo);
    if (result.exitCode !== 0) {
      throw new Error(`fixture git command failed: ${command.join(" ")}\n${result.stderr}`);
    }
  }
}

export async function initializeSeparateGitRepository(
  repo: string,
  gitDirectory: string,
): Promise<void> {
  await mkdir(repo, { recursive: true });
  await mkdir(dirname(gitDirectory), { recursive: true });
  const initialized = await runTool(
    ["git", "init", "-b", "main", "--separate-git-dir", gitDirectory],
    repo,
  );
  if (initialized.exitCode !== 0) {
    throw new Error(`fixture separate git init failed: ${initialized.stderr}`);
  }
  await mkdir(join(repo, ".maestro"), { recursive: true });
  await writeFile(join(repo, ".maestro", "config"), `${JSON.stringify({ plugins: [] })}\n`);
  for (const command of [
    ["git", "add", ".maestro/config"],
    [
      "git",
      "-c",
      "user.name=Maestro Tests",
      "-c",
      "user.email=maestro-tests@example.invalid",
      "commit",
      "-m",
      "fixture",
    ],
  ]) {
    const result = await runTool(command, repo);
    if (result.exitCode !== 0) {
      throw new Error(`fixture git command failed: ${command.join(" ")}\n${result.stderr}`);
    }
  }
}

export async function addLinkedWorktree(repo: string, path: string): Promise<void> {
  const result = await runTool(["git", "worktree", "add", "--detach", path], repo);
  if (result.exitCode !== 0) {
    throw new Error(`fixture git worktree add failed: ${result.stderr}`);
  }
}

export async function runTool(
  command: string[],
  cwd: string,
): Promise<CliResult> {
  const child = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

export async function writeConfig(
  fixture: Fixture,
  plugins: Array<{ disabled?: boolean; name: string }>,
): Promise<void> {
  await mkdir(join(fixture.repo, ".maestro"), { recursive: true });
  await writeFile(
    join(fixture.repo, ".maestro", "config"),
    `${JSON.stringify({ plugins })}\n`,
  );
}

export async function setPlugin(
  fixture: Fixture,
  name: string,
  disabled: boolean,
): Promise<void> {
  const path = join(fixture.repo, ".maestro", "config");
  const config = JSON.parse(await readFile(path, "utf8")) as {
    plugins: Array<{ disabled?: boolean; name: string }>;
  };
  const entry = config.plugins.find((candidate) => candidate.name === name);
  if (entry) {
    entry.disabled = disabled;
  } else {
    config.plugins.push({ name, disabled });
  }
  await writeFile(path, `${JSON.stringify(config)}\n`);
}

export async function runFixturePluginCliAt(
  fixture: Fixture,
  cwd: string,
  plugins: string[],
  args: string[],
  env: Record<string, string | undefined> = {},
): Promise<CliResult> {
  return spawnCli(
    fixture,
    [process.execPath, join(import.meta.dir, "fixture-plugins.ts"), ...args],
    cwd,
    { ...env, MAESTRO_TEST_PLUGINS: plugins.join(",") },
  );
}

export function storeTables(fixture: Fixture): string[] {
  const database = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
  try {
    return database
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => row.name);
  } finally {
    database.close();
  }
}

export function workEvents(fixture: Fixture, id: string): string {
  const database = new Database(join(fixture.repo, ".maestro", "store.db"), { readonly: true });
  try {
    return database
      .query<{ id: number; payload: string; type: string }, [string]>(
        "SELECT id, type, payload FROM event_log WHERE entity_type = 'work' AND entity_id = ? ORDER BY id",
      )
      .all(id)
      .map((event) => `${event.id} ${event.type} ${JSON.stringify(JSON.parse(event.payload))}`)
      .join("\n");
  } finally {
    database.close();
  }
}

export function idFrom(result: CliResult): string {
  const match = result.stdout.match(/\b[wd]\d+\b/);
  if (!match) {
    throw new Error(`missing entity id in stdout: ${JSON.stringify(result.stdout)}`);
  }
  return match[0];
}
