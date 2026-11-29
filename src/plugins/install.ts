import { constants, existsSync } from "node:fs";
import {
  access,
  chmod,
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { CliError, requiredPosition, type CliResult } from "../kernel/cli.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";
import { EventLog } from "../kernel/log.ts";
import { olderStorePath, refuseOlderStore, resolveStoreLocation, Store, storeFile } from "../kernel/store.ts";
import { warnBeforeRuntimeActivation } from "./activation-scan.ts";
import { readInstallStamp, writeInstallStamp } from "./install-stamp.ts";
import { resolveHomeDirectory, samePath } from "./home.ts";
import { cwdIsHub, installInHubMessage, scaffoldHub } from "./hub-files.ts";
import { hubNeedsUpdate, hubStore } from "./hub.ts";
import { formatSkillSync, materializeSkills } from "./skills.ts";
import { modifiedTrackedFiles } from "./git-status.ts";
import { sourceRecordPath, writeSourceRecord } from "./source-record.ts";

interface PluginEntry {
  disabled?: boolean;
  name: string;
}

interface PluginConfig {
  plugins: PluginEntry[];
}

interface HookHandler {
  command: string;
  statusMessage?: string;
  type: "command";
}

interface HookGroup {
  hooks: HookHandler[];
  matcher?: string;
}

interface HookConfig {
  description?: string;
  hooks?: Record<string, HookGroup[]>;
  [key: string]: unknown;
}

interface HubClaudeSettings extends HookConfig {
  permissions?: {
    deny?: unknown[];
    [key: string]: unknown;
  };
}

interface PackageJson {
  name?: string;
  version: string;
}

const policyDefaults: PluginEntry[] = [
  { name: "policy-proof", disabled: false },
  { name: "policy-breakdown", disabled: false },
];
const retiredPolicyNames = [
  "policy-tdd",
  "policy-qa",
  "policy-research",
  "policy-witness",
  "policy-layer",
  "policy-lifecycle",
];

const managedIgnoreBegin = "# maestro-ts:begin";
const managedIgnoreEnd = "# maestro-ts:end";
const managedIgnoreBlock = `${managedIgnoreBegin}\nmaestro.db\nmaestro.db-*\n${storeFile}*\nconfig\n${managedIgnoreEnd}`;
const managedAdapters = [
  ".maestro/hooks/record.ts",
  ".claude/hooks/maestro-record.ts",
  ".codex/hooks/maestro-record.ts",
];

function emptyObject(value: Record<string, unknown>): boolean {
  return Object.keys(value).length === 0;
}

async function executable(name: string): Promise<string | null> {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    const candidate = join(directory, name);
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    throw new CliError(
      "INVALID_CONFIG",
      `cannot update invalid JSON ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function writePolicyConfig(path: string): Promise<void> {
  const config = await readJson<PluginConfig>(path, { plugins: [] });
  config.plugins = config.plugins.filter((entry) => !retiredPolicyNames.includes(entry.name));
  const present = new Set(config.plugins.map((entry) => entry.name));
  config.plugins = [...config.plugins, ...policyDefaults.filter((entry) => !present.has(entry.name))];
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(config)}\n`);
}

async function writeHookConfig(path: string, command: string): Promise<void> {
  const config = await readJson<HookConfig>(path, { hooks: {} });
  config.hooks ??= {};
  // hub:d140 amends d137: Claude Code has no PostCompact event. A completed
  // compaction arrives as SessionStart with source "compact", so the event
  // list is unchanged and the adapter below forwards the source instead.
  for (const event of ["SessionStart", "UserPromptSubmit"]) {
    const retained = retainForeignHookGroups(config.hooks[event] ?? []);
    const handler: HookHandler = {
      type: "command",
      command,
      statusMessage: "Loading maestro state",
    };
    config.hooks[event] = [
      ...retained.groups,
      {
        hooks: [handler],
      },
    ];
  }
  // d875 retired the PreToolUse sub-agent deny; PostToolUse retired earlier.
  for (const retired of ["PreToolUse", "PostToolUse"]) {
    const groups = retainForeignHookGroups(config.hooks[retired] ?? []).groups;
    if (groups.length > 0) {
      config.hooks[retired] = groups;
    } else {
      delete config.hooks[retired];
    }
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
}

async function writeHubDenySettings(hub: string): Promise<void> {
  const path = join(hub, ".claude", "settings.json");
  const settings = await readJson<HubClaudeSettings>(path, {});
  const existingPermissions = settings.permissions;
  if (
    existingPermissions !== undefined &&
    (typeof existingPermissions !== "object" ||
      existingPermissions === null ||
      Array.isArray(existingPermissions))
  ) {
    throw new CliError("INVALID_CONFIG", `cannot update invalid permissions in ${path}`);
  }
  const permissions = existingPermissions ?? {};
  if (permissions.deny !== undefined && !Array.isArray(permissions.deny)) {
    throw new CliError("INVALID_CONFIG", `cannot update non-array permissions.deny in ${path}`);
  }
  const deny = [...(permissions.deny ?? [])];
  for (const tool of ["Agent", "Task"]) {
    if (!deny.includes(tool)) deny.push(tool);
  }
  settings.permissions = { ...permissions, deny };
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`);
  await chmod(path, 0o600);
}

function retainForeignHookGroups(groups: HookGroup[]): { changed: boolean; groups: HookGroup[] } {
  let changed = false;
  const retained = groups
    .map((group) => {
      const hooks = group.hooks.filter(
        (handler) => !managedAdapters.some((adapter) => handler.command.includes(adapter)),
      );
      if (hooks.length !== group.hooks.length) changed = true;
      return { ...group, hooks };
    })
    .filter((group) => group.hooks.length > 0);
  return { changed, groups: retained };
}

function upsertManagedBlock(existing: string, pattern: RegExp, block: string): string {
  const cleaned = existing.replace(pattern, "\n");
  return `${cleaned.trimEnd()}${cleaned.trim() ? "\n\n" : ""}${block}\n`;
}

async function removeLegacySlpMirror(path: string): Promise<boolean> {
  if (!existsSync(path)) return false;
  const existing = await readFile(path, "utf8");
  const blockEndsFile = /<!-- maestro:begin -->[\s\S]*?<!-- maestro:end -->(?:\r?\n)?$/.test(
    existing,
  );
  let cleaned = existing.replace(
    /<!-- maestro:begin -->[\s\S]*?<!-- maestro:end -->/g,
    "",
  );
  if (cleaned === existing) return false;
  if (blockEndsFile) {
    const lineEnding = existing.includes("\r\n") ? "\r\n" : "\n";
    cleaned = cleaned.trim()
      ? cleaned.replace(/(?:\r?\n)+$/, lineEnding)
      : "";
  }
  await writeFile(path, cleaned);
  return true;
}

export async function refreshManagedIgnore(path: string): Promise<void> {
  if (!existsSync(path) || !(await readFile(path, "utf8")).includes(managedIgnoreBegin)) return;
  await writeManagedIgnore(path);
}

async function writeManagedIgnore(path: string): Promise<void> {
  const existing = existsSync(path) ? await readFile(path, "utf8") : "";
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    upsertManagedBlock(
      existing,
      /\n?# maestro-ts:begin\n[\s\S]*?# maestro-ts:end\n?/g,
      managedIgnoreBlock,
    ),
  );
}

async function registerRepository(home: string, repo: string): Promise<void> {
  const registry = join(home, "maestro", "registry");
  await mkdir(dirname(registry), { recursive: true });
  const existing = existsSync(registry) ? await readFile(registry, "utf8") : "";
  const entries = existing.split(/\r?\n/).filter(Boolean);
  const next = [...new Set([...entries, resolve(repo)])];
  const content = `${next.join("\n")}\n`;
  if (content !== existing) await writeFile(registry, content);
  await chmod(registry, 0o600);
}

export async function forgetRepository(home: string, repo: string): Promise<boolean> {
  const registry = join(home, "maestro", "registry");
  if (!existsSync(registry)) return false;
  const existing = await readFile(registry, "utf8");
  const retained: string[] = [];
  for (const entry of existing.split(/\r?\n/).filter(Boolean)) {
    if (!(await samePath(entry, repo))) retained.push(entry);
  }
  const content = retained.length > 0 ? `${retained.join("\n")}\n` : "";
  if (content === existing) return false;
  await writeFile(registry, content);
  await chmod(registry, 0o600);
  return true;
}

const retiredSeatNames = ["lead", "peer", "team-supervisor"];

async function present(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

async function isSymlink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

export async function retireSlpFiles(home: string, repo: string): Promise<{ retired: string[]; lines: string[] }> {
  const seatRoot = join(home, ".maestro", "claude");
  const hub = join(home, "maestro");
  const codexSeats: string[] = [];
  for (const seat of retiredSeatNames) {
    const name = `maestro-${seat}.config.toml`;
    const file = join(home, ".codex", name);
    if (existsSync(file) && (await stat(file)).isFile() && renderedByMaestro(name, seat, await readFile(file, "utf8"))) {
      codexSeats.push(file);
    }
  }
  const linkedRoots: string[] = [];
  for (const root of [seatRoot, hub]) {
    if (await isSymlink(root)) linkedRoots.push(root);
  }
  const retired: string[] = [];
  const kept = new Map<string, string[]>();
  for (const path of [
    ...retiredSeatNames.map((seat) => join(seatRoot, seat)),
    join(seatRoot, "oauth-token"),
    ...codexSeats,
    join(hub, "herdr-plugin.toml"),
    join(hub, "shellrc"),
    join(hub, ".maestro", "packs"),
    join(repo, ".maestro", "SLP.md"),
  ]) {
    if (!(await present(path))) continue;
    const linked = linkedRoots.find((root) => path.startsWith(`${root}${sep}`));
    if (linked) {
      kept.set(linked, [...(kept.get(linked) ?? []), path]);
      continue;
    }
    await rm(path, { recursive: true, force: true });
    retired.push(path);
  }
  const left = await slpFilesLeft(home);
  if (retired.includes(join(hub, "herdr-plugin.toml"))) {
    left.push('the herdr plugin link "maestro" (run: herdr plugin unlink maestro)');
  }
  const shown = (paths: readonly string[]) => paths.map((path) => homeRelative(home, path)).join(", ");
  const lines: string[] = [];
  if (retired.length > 0) lines.push(`retired: ${shown(retired)}`);
  for (const [root, paths] of kept) {
    lines.push(`not retired: ${homeRelative(home, root)} is a symlink, so ${shown(paths)} stay; remove them by hand`);
  }
  if (left.length > 0) lines.push(`left for the owner: ${shown(left)}`);
  return { retired, lines };
}

async function slpFilesLeft(home: string): Promise<string[]> {
  const hub = join(home, "maestro");
  const owner = join(hub, "OWNER.md");
  const left: string[] = [];
  if (existsSync(join(hub, "SLP.md"))) left.push(join(hub, "SLP.md"));
  if (existsSync(owner) && /^## Seat|maestro decide|\bSLP\b/m.test(await readFile(owner, "utf8"))) left.push(owner);
  if (existsSync(join(hub, "profiles"))) left.push(join(hub, "profiles"));
  for (const rcName of [".zshrc", ".bashrc"]) {
    const rc = join(home, rcName);
    if (existsSync(rc) && (await readFile(rc, "utf8")).includes("$HOME/maestro/shellrc")) {
      left.push(`the shellrc line in ~/${rcName}`);
    }
  }
  return left;
}

function homeRelative(home: string, path: string): string {
  return path.startsWith(`${home}${sep}`) ? `~/${relative(home, path)}` : path;
}

async function initializeStore(
  home: string,
  cwd: string,
  runtimeRoot: string,
  steps: ReadonlyArray<readonly [readonly string[], Record<string, string>]>,
): Promise<string | null> {
  for (const [args, environment] of steps) {
    const child = Bun.spawn(
      [process.execPath, join(runtimeRoot, "bin", "maestro.ts"), ...args],
      {
        cwd,
        env: {
          ...process.env,
          ...environment,
          HOME: home,
          MAESTRO_READ_ONLY: "0",
          MAESTRO_SESSION_NONE: "1",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (exitCode !== 0) return `cannot initialize ${resolveStoreLocation(cwd).path}: ${stderr.trim()}`;
  }
  return null;
}

async function initializeHubStore(home: string, hub: string, runtimeRoot: string): Promise<void> {
  const failed = await initializeStore(home, hub, runtimeRoot, [[["version"], {}], [["hub", "mark"], { MAESTRO_HUB_SCAFFOLD: "1" }]]);
  if (failed) throw new CliError("HUB_STORE_INIT", failed);
  await chmod(join(hub, ".maestro"), 0o700);
  for (const suffix of ["", "-wal", "-shm"]) {
    const path = join(hub, ".maestro", `${storeFile}${suffix}`);
    if (existsSync(path)) await chmod(path, 0o600);
  }
}

async function removeManagedHooks(path: string): Promise<boolean> {
  if (!existsSync(path)) return false;
  const config = await readJson<HookConfig>(path, { hooks: {} });
  let changed = false;
  if (config.hooks) {
    for (const [event, groups] of Object.entries(config.hooks)) {
      const retained = retainForeignHookGroups(groups);
      if (retained.changed) changed = true;
      if (retained.groups.length > 0) {
        config.hooks[event] = retained.groups;
      } else {
        delete config.hooks[event];
      }
    }
    if (emptyObject(config.hooks)) delete config.hooks;
  }
  if (!changed) return false;
  if (emptyObject(config)) {
    await rm(path, { force: true });
  } else {
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
  }
  return true;
}

async function removeManagedBlock(path: string, pattern: RegExp): Promise<boolean> {
  if (!existsSync(path)) return false;
  const existing = await readFile(path, "utf8");
  const cleaned = existing.replace(pattern, "\n");
  if (cleaned === existing) return false;
  const normalized = cleaned.replace(/\n{3,}/g, "\n\n").trimEnd();
  if (!normalized) {
    await rm(path, { force: true });
  } else {
    await writeFile(path, `${normalized}\n`);
  }
  return true;
}

async function removeManagedPolicyConfig(path: string): Promise<boolean> {
  if (!existsSync(path)) return false;
  const config = await readJson<Record<string, unknown> & { plugins?: PluginEntry[] }>(path, {});
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];
  const managed = new Set([...policyDefaults.map((entry) => entry.name), ...retiredPolicyNames]);
  const retained = plugins.filter((entry) => !managed.has(entry.name));
  if (retained.length === plugins.length) return false;
  if (retained.length > 0) {
    config.plugins = retained;
  } else {
    delete config.plugins;
  }
  if (emptyObject(config)) {
    await rm(path, { force: true });
  } else {
    await writeFile(path, `${JSON.stringify(config)}\n`);
  }
  return true;
}

export async function uninstallRepo(repo: string): Promise<string[]> {
  const removed: string[] = [];
  for (const path of [
    join(repo, ".claude", "hooks", "maestro-record.ts"),
    join(repo, ".codex", "hooks", "maestro-record.ts"),
  ]) {
    if (!existsSync(path)) continue;
    await rm(path, { force: true });
    removed.push(path);
  }
  for (const path of [
    join(repo, ".claude", "settings.json"),
    join(repo, ".codex", "hooks.json"),
  ]) {
    if (await removeManagedHooks(path)) removed.push(`${path} managed hooks`);
  }
  for (const path of [join(repo, "AGENTS.md"), join(repo, "CLAUDE.md")]) {
    if (
      await removeManagedBlock(
        path,
        /\n?<!-- maestro:begin -->[\s\S]*?<!-- maestro:end -->\n?/g,
      )
    ) removed.push(`${path} mirror block`);
  }
  const config = join(repo, ".maestro", "config");
  if (await removeManagedPolicyConfig(config)) removed.push(`${config} managed plugins`);
  const ignore = join(repo, ".maestro", ".gitignore");
  if (
    await removeManagedBlock(
      ignore,
      /\n?# maestro-ts:begin\n[\s\S]*?# maestro-ts:end\n?/g,
    )
  ) removed.push(`${ignore} managed block`);
  return removed;
}

function hookSource(): string {
  return `#!/usr/bin/env bun
const raw = await Bun.stdin.text();
const input = raw.trim() ? JSON.parse(raw) : {};
const event = typeof input.hook_event_name === "string" ? input.hook_event_name : "SessionStart";
const child = Bun.spawn(["maestro", "hook", "record", "--event", event], {
  cwd: typeof input.cwd === "string" ? input.cwd : process.cwd(),
  stdin: new TextEncoder().encode(raw),
  stdout: "pipe",
  stderr: "pipe",
});
const [stdout, stderr, exitCode] = await Promise.all([
  new Response(child.stdout).text(),
  new Response(child.stderr).text(),
  child.exited,
]);
if (stdout) process.stdout.write(stdout);
if (stderr) process.stderr.write(stderr);
process.exitCode = exitCode;
`;
}

async function writeHarnessWiring(root: string): Promise<boolean> {
  const codexConfigPath = join(root, ".codex", "hooks.json");
  const codexHooksBefore = existsSync(codexConfigPath)
    ? await readFile(codexConfigPath, "utf8")
    : null;
  const adapters = [
    {
      configPath: join(root, ".claude", "settings.json"),
      hookCommand: 'bun "${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/maestro-record.ts"',
      hookPath: join(root, ".claude", "hooks", "maestro-record.ts"),
    },
    {
      configPath: codexConfigPath,
      hookCommand: "bun .codex/hooks/maestro-record.ts",
      hookPath: join(root, ".codex", "hooks", "maestro-record.ts"),
    },
  ];
  for (const adapter of adapters) {
    await mkdir(dirname(adapter.hookPath), { recursive: true });
    await writeFile(adapter.hookPath, hookSource());
    await chmod(adapter.hookPath, 0o755);
    await writeHookConfig(adapter.configPath, adapter.hookCommand);
  }
  return codexHooksBefore !== await readFile(codexConfigPath, "utf8");
}

// Codex records hook trust in ~/.codex/config.toml as
// [hooks.state."<hooks.json>:<event>:<group>:<index>"] trusted_hash = "sha256:..."
// (Codex CLI 0.149, read 2026-08-27). The hashed bytes are undocumented, so
// this only proves Codex recorded trust for both events at this path; it never
// verifies the hash.
export async function codexHookTrustRecorded(root: string, home: string): Promise<boolean> {
  const config = join(home, ".codex", "config.toml");
  if (!existsSync(config)) return false;
  const text = await readFile(config, "utf8");
  const hooks = join(root, ".codex", "hooks.json");
  const missing = new Set(["session_start", "user_prompt_submit"]);
  for (const [, path, event, body] of text.matchAll(
    /^\[hooks\.state\."(.+?):([a-z_]+):0:0"\]\n((?:(?!\n\[)[\s\S])*)/gm,
  )) {
    if (!event || !missing.has(event) || !path || !body) continue;
    if (!/^\s*trusted_hash\s*=\s*"sha256:[0-9a-f]+"/m.test(body)) continue;
    // Codex records the path as it saw it; the fixture and macOS /tmp can
    // differ by a symlink, so compare resolved paths.
    if (await samePath(path, hooks)) missing.delete(event);
  }
  return missing.size === 0;
}

function agentFileStem(name: string): string | undefined {
  return /^maestro-([a-z0-9-]+)\.(?:md|toml|config\.toml)$/.exec(name)?.[1];
}

function renderedByMaestro(name: string, stem: string, text: string): boolean {
  if (name.endsWith(".config.toml")) {
    return /^(?:model = "[^"\n]*"\n)?(?:model_reasoning_effort = "[^"\n]*"\n)?developer_instructions = """\n[\s\S]*\n"""\n$/.test(text);
  }
  if (name.endsWith(".toml")) {
    return text.startsWith(`name = "maestro-${stem}"\ndescription = "`) && text.includes('\ndeveloper_instructions = """\n');
  }
  return text.startsWith(`---\nname: maestro-${stem}\ndescription: "`);
}

// d906: a maestro- file without the lines the old renderer wrote is the owner's.
export async function retireAgentFiles(directories: readonly string[], keep: ReadonlySet<string> = new Set()): Promise<string[]> {
  const retired: string[] = [];
  for (const directory of directories) {
    if (!existsSync(directory)) continue;
    for (const entry of await readdir(directory)) {
      const file = join(directory, entry);
      // ~/.codex holds other tools' files, some of them gigabytes: only a maestro- name is opened.
      const stem = agentFileStem(entry);
      if (!stem || keep.has(file) || !(await stat(file)).isFile()) continue;
      if (!renderedByMaestro(entry, stem, await readFile(file, "utf8"))) continue;
      await rm(file, { force: true });
      retired.push(file);
    }
  }
  return retired;
}

export function agentDirectories(home: string): string[] {
  return [join(home, ".claude", "agents"), join(home, ".codex", "agents")];
}

export function formatRetired(retired: readonly string[]): string {
  return retired.length > 0
    ? `retired ${retired.length} maestro agent files an earlier install wrote; maestro ships no sub-agent definitions`
    : "";
}

export async function syncRuntime(sourceRoot: string, runtimeRoot: string): Promise<void> {
  if (await samePath(sourceRoot, runtimeRoot)) return;
  await rm(runtimeRoot, { recursive: true, force: true });
  await mkdir(runtimeRoot, { recursive: true });
  for (const entry of ["package.json", "tsconfig.json", "bin", "src"]) {
    await cp(join(sourceRoot, entry), join(runtimeRoot, entry), { recursive: true });
  }
}

// Codex resolves project hook config to the git MAIN worktree, so wiring written
// only into a linked worktree is never read. Measured with Codex CLI v0.149.1
// running in a linked worktree: its /hooks panel names the main checkout's file
// and loads exactly one project config (d39).
export async function gitMainWorktree(repo: string): Promise<string | null> {
  const git = Bun.spawn(["git", "-C", repo, "rev-parse", "--git-common-dir"], {
    stderr: "ignore",
    stdout: "pipe",
  });
  const out = (await new Response(git.stdout).text()).trim();
  if ((await git.exited) !== 0 || !out) return null;
  const commonDir = resolve(repo, out);
  const root = basename(commonDir) === ".git" ? dirname(commonDir) : commonDir;
  return (await samePath(root, repo)) ? null : root;
}

export async function resolveSourceRoot(repo: string): Promise<string> {
  const loadedRoot = resolve(import.meta.dir, "..", "..");
  const packagePath = join(repo, "package.json");
  if (!existsSync(packagePath) || !existsSync(join(repo, "bin", "maestro.ts"))) {
    return loadedRoot;
  }
  try {
    const packageJson = JSON.parse(await readFile(packagePath, "utf8")) as PackageJson;
    return packageJson.name === "maestro" ? repo : loadedRoot;
  } catch {
    return loadedRoot;
  }
}

export async function readGitHeadCommit(sourceRoot: string): Promise<string | null> {
  const git = Bun.spawn(["git", "-C", sourceRoot, "rev-parse", "HEAD"], {
    stderr: "ignore",
    stdout: "pipe",
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(git.stdout).text(),
    git.exited,
  ]);
  const commit = stdout.trim();
  return exitCode === 0 && /^[0-9a-f]{40}$/.test(commit) ? commit : null;
}

async function readStampedCommit(sourceRoot: string): Promise<string | null> {
  const result = await readInstallStamp(sourceRoot);
  return result.status === "valid" ? result.stamp.commit : null;
}

export async function stampRuntime(sourceRoot: string, runtimeRoot: string): Promise<void> {
  const packageJson = JSON.parse(
    await readFile(join(sourceRoot, "package.json"), "utf8"),
  ) as PackageJson;
  let commit: string | null;
  if (await samePath(sourceRoot, runtimeRoot)) {
    commit = await readStampedCommit(sourceRoot);
  } else {
    commit = await readGitHeadCommit(sourceRoot);
    commit ??= await readStampedCommit(sourceRoot);
  }
  if (!commit) {
    throw new CliError(
      "SOURCE_COMMIT_UNKNOWN",
      "cannot determine the Maestro source commit; run install from the Maestro source checkout",
    );
  }
  await writeInstallStamp(runtimeRoot, {
    version: packageJson.version,
    commit,
    installedAt: new Date().toISOString(),
  });
}

export const installPlugin: BuiltInPlugin = {
  name: "install",
  apply(context) {
    context.store.migrate(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    context.effect(() =>
      context.cli.register("hub mark", (): CliResult => {
        if (process.env.MAESTRO_HUB_SCAFFOLD !== "1") {
          throw new CliError(
            "HUB_MARK_INTERNAL",
            "hub mark is reserved for the Hub scaffolding code path",
          );
        }
        const path = resolveStoreLocation(process.cwd()).path;
        const older = existsSync(path) ? null : olderStorePath(path);
        if (older) {
          return {
            data: { kind: "hub", older },
            text: `the Hub store ${older} was written by an older Maestro; maestro update rebuilds it with its mark`,
          };
        }
        context.store.database
          .query(
            `INSERT INTO meta (key, value) VALUES ('kind', 'hub')
             ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          )
          .run();
        return { data: { kind: "hub" }, text: "Hub marked" };
      }),
    );
    context.effect(() =>
      context.cli.register(
        "hub forget",
        async (invocation): Promise<CliResult> => {
          const path = resolve(requiredPosition(invocation, 0, "repository path"));
          const forgotten = await forgetRepository(resolveHomeDirectory(), path);
          return {
            data: { forgotten, path },
            text: forgotten ? `forgot: ${path}` : `not registered: ${path}`,
          };
        },
        {
          description: "Remove one repository from the Hub registry without uninstalling it.",
          positionals: [{ name: "path", required: true }],
          rootDescription: "Manage the Hub repository registry.",
        },
      ),
    );

    context.effect(() =>
      context.cli.register("install", async (invocation): Promise<CliResult> => {
        const repo = process.cwd();
        if (cwdIsHub(repo)) {
          throw new CliError("INSTALL_IN_HUB", installInHubMessage);
        }
        const repoStore = resolveStoreLocation(repo).path;
        if (existsSync(repoStore)) new Store(repoStore, { readonly: true }).close();
        const home = resolveHomeDirectory();
        const existingSourceRecord = sourceRecordPath(home);
        if (existsSync(existingSourceRecord)) {
          await chmod(dirname(existingSourceRecord), 0o700);
          await chmod(existingSourceRecord, 0o600);
        }
        const localBin = join(home, ".local", "bin");
        const shim = join(localBin, "maestro");
        const sensorShim = join(localBin, "maestro-team-sensor");
        const watchShim = join(localBin, "maestro-slp-watch");
        const observeShim = join(localBin, "maestro-slp-observe");
        const legacy = join(localBin, "maestro-legacy");
        const runtimeRoot = join(home, ".maestro", "runtime");
        const sourceRoot = await resolveSourceRoot(repo);
        const installedRuntime = await samePath(sourceRoot, runtimeRoot);
        const dirtySource = installedRuntime ? 0 : await modifiedTrackedFiles(sourceRoot);
        if (!installedRuntime) {
          const existingLegacy = await executable("maestro-legacy");
          const existingMaestro = await executable("maestro");
          await mkdir(localBin, { recursive: true });
          let createdLegacy = false;
          if (!existingLegacy && existingMaestro) {
            await copyFile(existingMaestro, legacy);
            await chmod(legacy, 0o755);
            createdLegacy = true;
          }
          if (createdLegacy && !(await executable("maestro-legacy"))) {
            throw new CliError(
              "ROLLBACK_NOT_ON_PATH",
              `${legacy} was created but maestro-legacy is not available on PATH`,
            );
          }

          const stampBefore = await readInstallStamp(runtimeRoot);
          await warnBeforeRuntimeActivation(home, "install");
          await syncRuntime(sourceRoot, runtimeRoot);
          await stampRuntime(sourceRoot, runtimeRoot);
          // Wiring content (hook sources and generated Hub files) lives as constants in
          // the RUNNING process, which may still be the pre-sync runtime; when
          // the synced code changed, re-exec install in the new runtime so the
          // wiring it writes matches the code it installs.
          const stampAfter = await readInstallStamp(runtimeRoot);
          // import.meta.dir is symlink-resolved (e.g. /var -> /private/var);
          // compare realpaths or the runtime never recognizes itself.
          const runningRoot = resolve(import.meta.dir, "..", "..");
          if (
            !process.env.MAESTRO_INSTALL_REEXEC &&
            runningRoot === (await realpath(runtimeRoot)) &&
            stampBefore.status === "valid" &&
            stampAfter.status === "valid" &&
            stampBefore.stamp.commit !== stampAfter.stamp.commit
          ) {
            const child = Bun.spawnSync(
              [process.execPath, join(runtimeRoot, "bin", "maestro.ts"), ...process.argv.slice(2)],
              {
                cwd: repo,
                env: { ...process.env, MAESTRO_INSTALL_REEXEC: "1" },
                stdout: "inherit",
                stderr: "inherit",
              },
            );
            process.exit(child.exitCode ?? 1);
          }
          if ((await readGitHeadCommit(sourceRoot)) !== null) {
            await writeSourceRecord(home, sourceRoot);
          }
          await writeFile(
            shim,
            `#!/usr/bin/env bun\nawait import(${JSON.stringify(pathToFileURL(join(runtimeRoot, "bin", "maestro.ts")).href)});\n`,
          );
          await chmod(shim, 0o755);
        }
        refuseOlderStore(repoStore);
        try {
          hubStore(home);
        } catch (error) {
          if (hubNeedsUpdate(error)) throw error;
        }
        await writePolicyConfig(join(repo, ".maestro", "config"));
        await writeManagedIgnore(join(repo, ".maestro", ".gitignore"));
        const storeFailed = await initializeStore(home, repo, runtimeRoot, [[["version"], {}]]);
        if (storeFailed) throw new CliError("STORE_INIT", storeFailed);

        const codexHooksChanged = await writeHarnessWiring(repo);
        const mainWorktree = await gitMainWorktree(repo);
        if (mainWorktree) {
          const mirrorHook = join(mainWorktree, ".codex", "hooks", "maestro-record.ts");
          await mkdir(dirname(mirrorHook), { recursive: true });
          await writeFile(mirrorHook, hookSource());
          await chmod(mirrorHook, 0o755);
          await writeHookConfig(
            join(mainWorktree, ".codex", "hooks.json"),
            "bun .codex/hooks/maestro-record.ts",
          );
        }
        const legacyBlocks: string[] = [];
        for (const name of ["AGENTS.md", "CLAUDE.md"]) {
          if (await removeLegacySlpMirror(join(repo, name))) legacyBlocks.push(name);
        }

        const skillCommit = (await readGitHeadCommit(sourceRoot)) ??
          (await readStampedCommit(runtimeRoot));
        const skillSync = skillCommit ? await materializeSkills(home, skillCommit) : null;

        await mkdir(localBin, { recursive: true });
        // Hub d97/d98: the sentinel shim is retired with the Observer seat;
        // Hub d96: the Watch shim with the runtime pane.
        await rm(watchShim, { force: true });
        await rm(observeShim, { force: true });
        await rm(sensorShim, { force: true });
        const slp = await retireSlpFiles(home, repo);
        const hub = await scaffoldHub(home);
        const retired = formatRetired(await retireAgentFiles(agentDirectories(home)));
        await writeHarnessWiring(hub);
        await writeHubDenySettings(hub);
        const hubCodexHookTrustRecorded = await codexHookTrustRecorded(hub, home);
        await initializeHubStore(home, hub, runtimeRoot);
        await registerRepository(home, repo);
        const store = new Store(repoStore);
        try {
          new EventLog(store).append({
            type: "install",
            entityType: "repo",
            entityId: repo,
            payload: { runtimeRoot, shim },
          });
        } finally {
          store.close();
        }
        return {
          data: { repo, runtimeRoot, shim, legacy },
          text:
            `maestro installed for ${repo}` +
            "\nwrote: .maestro/, .claude/hooks/, .codex/hooks/" +
            (legacyBlocks.length > 0
              ? `\nremoved the legacy maestro managed block from ${legacyBlocks.join(", ")}`
              : "") +
            (mainWorktree
              ? `\nalso wrote ${join(mainWorktree, ".codex")} (Codex reads project hooks from the git main worktree)`
              : "") +
            (skillSync ? `\n${formatSkillSync(skillSync)}` : "") +
            (retired ? `\n${retired}` : "") +
            slp.lines.map((line) => `\n${line}`).join("") +
            `\nHub: ${hub}` +
            `\nregistered: ${resolve(repo)} in ${join(home, "maestro", "registry")}` +
            (hubCodexHookTrustRecorded
              ? "\nHub Codex hooks: Codex has recorded trust for both hooks (the hash is not verifiable here); re-check with /hooks if they stop firing"
              : `\nHub Codex setup: trust ${hub} when Codex asks, then open /hooks and trust both Hub-local Maestro hooks; start a new Codex session afterward`) +
            (codexHooksChanged ? "\nreview Codex hook trust with /hooks" : "") +
            (dirtySource > 0
              ? `\nwarning: ${sourceRoot} has ${dirtySource} modified tracked files; the installed runtime carries uncommitted changes`
              : ""),
        };
      }, {
        description: "Install Maestro runtime and repository hook wiring.",
      }),
    );
  },
};
