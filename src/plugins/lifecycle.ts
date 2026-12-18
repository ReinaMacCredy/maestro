import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CliError, type CliResult } from "../kernel/cli.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";
import { olderStorePath, openReadOnly, resolveStoreLocation, storeFile, tableExists } from "../kernel/store.ts";
import { warnBeforeRuntimeActivation } from "./activation-scan.ts";
import {
  agentDirectories,
  codexHookTrustRecorded,
  forgetRepository,
  readGitHeadCommit,
  retireAgentFiles,
  retireSlpFiles,
  gitMainWorktree,
  stampRuntime,
  uninstallRepo,
} from "./install.ts";
import { readInstallStamp } from "./install-stamp.ts";
import { rebuildStores, type StoreReport } from "./migrate.ts";
import { resolveHomeDirectory, samePath } from "./home.ts";
import { bufferFactsLine } from "./memory.ts";
import { cwdIsHub, installInHubMessage, scaffoldHub } from "./hub-files.ts";
import { formatStaleInstructions, staleInstructions } from "./stale-instructions.ts";
import { formatSkillSync, materializeSkills, skillNames } from "./skills.ts";
import { readSourceRecord } from "./source-record.ts";

interface CommandResult {
  exitCode: number;
  stderr: string;
  stdout: string;
}

interface DoctorIssue {
  component: string;
  fix: string;
  message: string;
}

interface PackageJson {
  version: string;
}

const runtimeEntries = ["package.json", "tsconfig.json", "bin", "src"];

function homeDirectory(): string {
  return resolveHomeDirectory();
}

function runtimeRoot(home: string): string {
  return join(home, ".maestro", "runtime");
}

function refuseRepositoryWiringInHub(cwd: string): void {
  if (cwdIsHub(cwd)) throw new CliError("INSTALL_IN_HUB", installInHubMessage);
}

async function command(cwd: string, args: string[]): Promise<CommandResult> {
  const child = Bun.spawn(args, {
    cwd,
    env: { ...process.env, LC_ALL: "C" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout: stdout.trim(), stderr: stderr.trim() };
}

async function requireSource(home: string): Promise<string> {
  const record = await readSourceRecord(home);
  if (record.status !== "valid") {
    throw new CliError(
      record.status === "missing" ? "SOURCE_RECORD_MISSING" : "SOURCE_RECORD_INVALID",
      "Maestro source checkout record is missing or invalid; run maestro install from the source checkout",
      { fix: "run maestro install from the Maestro source checkout" },
    );
  }
  if (!existsSync(record.record.path)) {
    throw new CliError(
      "SOURCE_CHECKOUT_MISSING",
      `recorded Maestro source checkout is missing: ${record.record.path}; run maestro install from the source checkout`,
      { fix: "run maestro install from the Maestro source checkout", path: record.record.path },
    );
  }
  return record.record.path;
}

async function stageRuntime(source: string, runtime: string): Promise<string> {
  const staged = join(dirname(runtime), `.runtime-stage-${process.pid}-${Date.now()}`);
  await rm(staged, { recursive: true, force: true });
  await mkdir(staged, { recursive: true });
  try {
    for (const entry of runtimeEntries) {
      await cp(join(source, entry), join(staged, entry), { recursive: true });
    }
    await stampRuntime(source, staged);
    return staged;
  } catch (error) {
    await rm(staged, { recursive: true, force: true });
    throw error;
  }
}

async function swapRuntime(staged: string, runtime: string): Promise<void> {
  const backup = join(dirname(runtime), `.runtime-backup-${process.pid}-${Date.now()}`);
  const hadRuntime = existsSync(runtime);
  if (hadRuntime) await rename(runtime, backup);
  try {
    await rename(staged, runtime);
    if (hadRuntime) await rm(backup, { recursive: true, force: true });
  } catch (error) {
    if (existsSync(runtime)) await rm(runtime, { recursive: true, force: true });
    if (hadRuntime && existsSync(backup)) await rename(backup, runtime);
    throw error;
  }
}

// scripts/install.sh leaves an adopter's checkout on this branch, sitting at a
// release tag with no upstream (d714).
const pinnedBranch = "maestro-release";

// Version order, not string order: v0.9.0 outranks v0.10.0 lexicographically.
export function newestReleaseTag(tags: readonly string[]): string | null {
  let best: { tag: string; value: number } | null = null;
  for (const tag of tags) {
    const parts = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
    if (!parts) continue;
    const value = Number(parts[1]) * 1_000_000 + Number(parts[2]) * 1_000 + Number(parts[3]);
    if (!best || value > best.value) best = { tag, value };
  }
  return best?.tag ?? null;
}

async function fastForwardToNewestTag(source: string): Promise<void> {
  const fetched = await command(source, ["git", "fetch", "--tags", "origin"]);
  if (fetched.exitCode !== 0) {
    throw new CliError(
      "UPDATE_FETCH_FAILED",
      `cannot fetch release tags for the Maestro source: ${fetched.stderr || "git fetch failed"}; fix remote connectivity, then run maestro update`,
      { fix: "fix the source remote or network, then run maestro update" },
    );
  }
  const listed = await command(source, ["git", "tag", "--list"]);
  const tag = newestReleaseTag(listed.stdout.split("\n").map((line) => line.trim()));
  if (!tag) {
    throw new CliError(
      "UPDATE_NO_RELEASE_TAG",
      `the Maestro source on ${pinnedBranch} has no release tag to follow; check out a branch that tracks an upstream, then run maestro update`,
      { fix: "check out a tracking branch, then run maestro update" },
    );
  }
  const merged = await command(source, ["git", "merge", "--ff-only", tag]);
  if (merged.exitCode !== 0) {
    throw new CliError(
      "UPDATE_MERGE_FAILED",
      `cannot fast-forward the pinned Maestro source to ${tag}: ${merged.stderr || "git merge --ff-only failed"}; fix the checkout, then run maestro update`,
      { fix: "fix the source checkout, then run maestro update" },
    );
  }
}

// A store that failed to rebuild must not hide the other's result, and 0.128.0's update prints only the stderr of a failed after-swap.
async function rebuildReport(): Promise<StoreReport[]> {
  const reports = await rebuildStores(resolve(process.cwd()), homeDirectory());
  const failed = reports.find((report) => report.state === "failed");
  if (failed === undefined) return reports;
  for (const report of reports) for (const line of report.lines) process.stderr.write(`${line}\n`);
  throw failed.error;
}

const changedStores = (reports: readonly StoreReport[]) =>
  reports.filter((report) => report.state !== "current").flatMap((report) => report.lines);

async function update(): Promise<CliResult> {
  const reports = await rebuildReport();
  try {
    const result = await updateRuntime();
    return { ...result, text: [...reports.flatMap((report) => report.lines), result.text].join("\n") };
  } catch (error) {
    for (const line of changedStores(reports)) process.stderr.write(`${line}\n`);
    throw error;
  }
}

async function updateRuntime(): Promise<CliResult> {
  refuseRepositoryWiringInHub(resolve(process.cwd()));
  const home = homeDirectory();
  const source = await requireSource(home);
  const runtime = runtimeRoot(home);
  const oldCommit = await readGitHeadCommit(source);
  if (!oldCommit) {
    throw new CliError(
      "SOURCE_GIT_INVALID",
      `recorded Maestro source is not a readable git checkout: ${source}; run maestro install from a valid source checkout`,
      { fix: "run maestro install from a valid Maestro source checkout" },
    );
  }
  // Untracked files outside the runtime surface are ignored: install itself
  // leaves untracked wiring (.claude/, .codex/) in a wired source checkout.
  // An untracked file under the surface that syncRuntime copies would ship
  // in a runtime stamped as HEAD, so it counts as dirt.
  const status = await command(source, ["git", "status", "--porcelain", "--untracked-files=all"]);
  const runtimeSurface = /^(package\.json|tsconfig\.json|bin\/|src\/)/;
  const dirt = status.stdout
    .split("\n")
    .filter((line) => line.length > 3)
    .filter((line) => !line.startsWith("??") || runtimeSurface.test(line.slice(3)));
  if (status.exitCode !== 0 || dirt.length > 0) {
    throw new CliError(
      "UPDATE_SOURCE_DIRTY",
      "Maestro source checkout has local changes; commit or stash them, then run maestro update",
      { fix: "commit or stash source changes, then run maestro update" },
    );
  }
  const branch = await command(source, ["git", "symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (branch.exitCode !== 0 || !branch.stdout) {
    throw new CliError(
      "UPDATE_DETACHED_HEAD",
      "Maestro source checkout is detached; check out its update branch, then run maestro update",
      { fix: "check out the Maestro source branch, then run maestro update" },
    );
  }
  // A checkout scripts/install.sh pinned follows the release tag line, not a
  // branch tip, and has no upstream to pull from (d714). The branch name is the
  // signal: right after a release, main and the newest tag are the same commit,
  // so HEAD-sits-on-a-tag would misread a main checkout as pinned.
  const pinned = branch.stdout === pinnedBranch;
  if (pinned) await fastForwardToNewestTag(source);
  const upstream = pinned
    ? { exitCode: 1, stdout: "", stderr: "" }
    : await command(source, [
      "git",
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{upstream}",
    ]);
  // A branch nobody has pushed has nothing to pull, which is the same situation
  // the ahead-only path below already rules is not an error. Resync the runtime
  // and name the missing upstream so a real misconfiguration stays visible (d38).
  const noUpstream = !pinned && (upstream.exitCode !== 0 || !upstream.stdout);
  // Every lane branches inside this same checkout, so a branch no remote has
  // published is unreviewed code, and the drift nag that asks for the update
  // reads the same either way (d728). d38's ruling that a missing upstream is
  // not an error survives where it was written, a checkout with no remote.
  if (noUpstream && (await command(source, ["git", "remote"])).stdout) {
    throw new CliError(
      "UPDATE_SOURCE_UNPUBLISHED",
      `Maestro source is on ${branch.stdout}, a branch no remote has published; check out the branch the runtime follows, then run maestro update, or run maestro install from ${source} to install this branch on purpose`,
      { fix: `check out the branch the runtime follows in ${source}, then run maestro update` },
    );
  }
  const sourceBranch = noUpstream
    ? (await command(source, ["git", "rev-parse", "--abbrev-ref", "HEAD"])).stdout || "HEAD"
    : "";
  let aheadOnly = false;
  if (!pinned && !noUpstream) {
  const fetched = await command(source, ["git", "fetch", "--no-tags"]);
  if (fetched.exitCode !== 0) {
    throw new CliError(
      "UPDATE_FETCH_FAILED",
      `cannot fetch the Maestro source remote: ${fetched.stderr || "git fetch failed"}; fix remote connectivity, then run maestro update`,
      { fix: "fix the source remote or network, then run maestro update" },
    );
  }
  const ancestor = await command(source, [
    "git",
    "merge-base",
    "--is-ancestor",
    oldCommit,
    upstream.stdout,
  ]);
  if (ancestor.exitCode !== 0) {
    // A source strictly ahead of its upstream has nothing to pull; still
    // resync so the runtime converges on the current source commit.
    const behind = await command(source, [
      "git",
      "merge-base",
      "--is-ancestor",
      upstream.stdout,
      oldCommit,
    ]);
    if (behind.exitCode !== 0) {
      throw new CliError(
        "UPDATE_DIVERGED",
        "Maestro source has diverged from its upstream; rebase or reset it, then run maestro update",
        { fix: "rebase or reset the Maestro source branch, then run maestro update" },
      );
    }
    aheadOnly = true;
  }
  if (!aheadOnly) {
    const merged = await command(source, ["git", "merge", "--ff-only", upstream.stdout]);
    if (merged.exitCode !== 0) {
      throw new CliError(
        "UPDATE_MERGE_FAILED",
        `cannot fast-forward the Maestro source: ${merged.stderr || "git merge --ff-only failed"}; fix the checkout, then run maestro update`,
        { fix: "fix the source checkout, then run maestro update" },
      );
    }
  }
  }
  let staged: string | null = null;
  try {
    await warnBeforeRuntimeActivation(home, "update");
    staged = await stageRuntime(source, runtime);
    await swapRuntime(staged, runtime);
    staged = null;
  } catch (error) {
    const reset = await command(source, ["git", "reset", "--hard", oldCommit]);
    if (staged && existsSync(staged)) await rm(staged, { recursive: true, force: true });
    const currentCommit = await readGitHeadCommit(source);
    if (reset.exitCode !== 0 || currentCommit !== oldCommit) {
      const recoveryCommand = `git -C ${JSON.stringify(source)} reset --hard ${oldCommit}`;
      throw new CliError(
        "UPDATE_ROLLBACK_FAILED",
        `runtime resync failed and source rollback failed; old commit ${oldCommit}; current commit ${currentCommit ?? "unknown"}; reset: ${reset.stderr || `git exited ${reset.exitCode}`}; run: ${recoveryCommand}`,
        { currentCommit, oldCommit, recoveryCommand, resetStderr: reset.stderr },
      );
    }
    throw new CliError(
      "UPDATE_RESYNC_FAILED",
      `source fast-forward was rolled back because runtime resync failed: ${error instanceof Error ? error.message : String(error)}; fix the runtime path, then run maestro update`,
      { fix: "fix the Maestro runtime path, then run maestro update" },
    );
  }
  const newCommit = await readGitHeadCommit(source);
  const packageJson = JSON.parse(
    await readFile(join(source, "package.json"), "utf8"),
  ) as PackageJson;
  // Bun caches modules by path, so only a fresh process of the swapped runtime writes the new release's files.
  const refreshed = await command(process.cwd(), [
    process.execPath,
    join(runtime, "bin", "maestro.ts"),
    "update",
    "--after-swap",
  ]);
  if (refreshed.exitCode !== 0) {
    throw new CliError(
      "UPDATE_REFRESH_FAILED",
      `runtime installed but the generated files were not refreshed: ${refreshed.stderr || `bun exited ${refreshed.exitCode}`}; run maestro update again`,
      { fix: "run maestro update again" },
    );
  }
  const skillText = refreshed.stdout.trim();
  return {
    data: { aheadOnly, noUpstream, oldCommit, newCommit, version: packageJson.version },
    text: (noUpstream
      ? `${oldCommit} up to date (no upstream for ${sourceBranch}; nothing to pull)\nmaestro ${packageJson.version}`
      : aheadOnly
      ? `${oldCommit} up to date (source ahead of upstream; nothing to pull)\nmaestro ${packageJson.version}`
      : `${oldCommit} -> ${newCommit}\nmaestro ${packageJson.version}`) +
      (skillText ? `\n${skillText}` : ""),
  };
}

export async function driftAdvisory(_home: string, runningRoot: string): Promise<string> {
  if (process.env.MAESTRO_AUTO_UPDATE === "0") return "";
  const home = resolveHomeDirectory();
  const [stampRead, recordRead] = await Promise.all([
    readInstallStamp(runningRoot),
    readSourceRecord(home),
  ]);
  if (stampRead.status !== "valid" || recordRead.status !== "valid") return "";
  const sourceCommit = await readGitHeadCommit(recordRead.record.path);
  if (!sourceCommit || sourceCommit === stampRead.stamp.commit) return "";
  const source = recordRead.record.path;
  const branch = await command(source, ["git", "symbolic-ref", "--quiet", "--short", "HEAD"]);
  const where = branch.stdout ? `on ${branch.stdout}` : "on a detached HEAD";
  // The branch says which line the update would install; the count says how much
  // of it nobody else can see, which is the shape update still accepts on a
  // tracking branch that is only ahead (d728). Both are meaningless without a
  // remote to be unpublished against.
  const counted = (await command(source, ["git", "remote"])).stdout
    ? Number((await command(source, ["git", "rev-list", "--count", "HEAD", "--not", "--remotes"])).stdout)
    : 0;
  // A nag is advisory: a git call that fails here drops the count rather than
  // printing NaN beside a commit the reader is meant to trust.
  const unpublished = Number.isFinite(counted) ? counted : 0;
  const commits = (count: number) => `${count} commit${count === 1 ? "" : "s"}`;
  // w706: the sentence used to state a difference with no size ("differs from")
  // and then the unpublished count, and readers took the second number for the
  // size of the first - three seats read one commit of runtime drift as eight.
  // Measure the drift itself. --left-right counts both sides of the range, so a
  // runtime that is not an ancestor of the source head is reported as diverged
  // instead of being given a single "behind" number that computes but lies; a
  // failed call drops to the old size-free wording rather than printing NaN.
  const range = await command(source, [
    "git",
    "rev-list",
    "--left-right",
    "--count",
    `${stampRead.stamp.commit}...${sourceCommit}`,
  ]);
  const sides = range.exitCode === 0 ? range.stdout.split(/\s+/).map(Number) : [];
  const measured = sides.length === 2 && sides.every((side) => Number.isFinite(side));
  const ahead = measured ? (sides[0] ?? 0) : 0;
  const behind = measured ? (sides[1] ?? 0) : 0;
  const from = `source ${sourceCommit.slice(0, 8)} ${where}`;
  const drift = !measured
    ? `differs from ${from}`
    : ahead > 0 && behind > 0
    ? `has diverged from ${from}: ${commits(behind)} behind and ${ahead} ahead`
    : ahead > 0
    ? `is ${commits(ahead)} ahead of ${from}`
    : `is ${commits(behind)} behind ${from}`;
  // The unpublished count is a different quantity, so it gets its own clause and
  // its own subject rather than a parenthetical abutting the drift.
  const held = unpublished > 0 ? `; separately, the source holds ${commits(unpublished)} no remote has` : "";
  return `[update] runtime ${stampRead.stamp.commit.slice(0, 8)} ${drift}${held}; run maestro update`;
}

async function readJsonObject(path: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function codexTrustCheck(repo: string, home: string): Promise<string> {
  const mainWorktree = await gitMainWorktree(repo);
  const hooks = join(mainWorktree ?? repo, ".codex", "hooks.json");
  if (!existsSync(hooks)) return "codex hooks: absent";
  const requiredHooks = [
    { event: "SessionStart", trust: "session_start" },
    { event: "UserPromptSubmit", trust: "user_prompt_submit" },
  ] as const;
  let declared: string[] = [];
  try {
    const wiring = JSON.parse(await readFile(hooks, "utf8")) as { hooks?: Record<string, unknown> };
    declared = Object.keys(wiring.hooks ?? wiring);
  } catch {
    declared = [];
  }
  const missing = requiredHooks.filter(({ event }) => !declared.includes(event));
  if (missing.length > 0) {
    return `codex hooks: stale (missing ${missing.map(({ event }) => event).join(", ")} in ${hooks}; run maestro install)`;
  }
  return await codexHookTrustRecorded(mainWorktree ?? repo, home)
    ? "codex hooks: recorded by Codex (both events trusted in ~/.codex/config.toml; hash not verifiable)"
    : "codex hooks: unverified (Codex trust hash contract unavailable; run /hooks in Codex to verify)";
}

// Printed at the end of every update: this line of maestro gets no more changes.
const SUCCESSOR_NOTICE = `maestro 1.0 is out: a different tool that keeps work records as plain files, with no database, hooks or skills.
This install stays on 0.131, which gets no more changes. To move, when you choose to:
  curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
  maestro migrate --all            # shows what it would do; add --apply to do it
The install keeps this version as maestro-legacy and changes none of your stores.
https://github.com/ReinaMacCredy/maestro#coming-from-maestro-0131-or-earlier`;

async function afterSwap(): Promise<CliResult> {
  const home = homeDirectory();
  const stamp = await readInstallStamp(resolve(import.meta.dir, "..", ".."));
  const lines = changedStores(await rebuildReport());
  if (stamp.status === "valid") lines.push(formatSkillSync(await materializeSkills(home, stamp.stamp.commit)));
  lines.push(...(await retireSlpFiles(home, resolve(process.cwd()))).lines);
  await scaffoldHub(home);
  await retireAgentFiles(agentDirectories(home));
  lines.push(SUCCESSOR_NOTICE);
  return { data: { refreshed: true }, text: lines.join("\n") };
}

async function doctor(): Promise<CliResult> {
  const home = homeDirectory();
  const repo = resolve(process.cwd());
  const runtime = runtimeRoot(home);
  const checks: string[] = [];
  const issues: DoctorIssue[] = [];
  const installFix = "run maestro install from the Maestro source checkout";
  const inHub = cwdIsHub(repo);
  const hubFix =
    "run maestro install or maestro update from a registered repository checkout (registry lists them)";
  const now = new Date();
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  for (const name of skillNames) {
    const skill = join(home, "maestro", "skills", name, "SKILL.md");
    if (!existsSync(skill)) continue;
    const frontmatter = (await readFile(skill, "utf8")).match(
      /^---\r?\n([\s\S]*?)\r?\n---/,
    )?.[1];
    const reviewDate = frontmatter?.match(
      /^review-date:\s*(\d{4}-\d{2}-\d{2})\s*$/m,
    )?.[1];
    if (reviewDate && reviewDate < today) {
      issues.push({
        component: "skills",
        fix: "review the rule or move the date",
        message: `review date ${reviewDate} is past due: ${skill}`,
      });
    }
  }

  const shim = join(home, ".local", "bin", "maestro");
  if (!existsSync(shim)) {
    issues.push({ component: "shim", fix: installFix, message: `missing shim: ${shim}` });
  } else {
    const shimText = await readFile(shim, "utf8");
    const target = pathToFileURL(join(runtime, "bin", "maestro.ts")).href;
    if (!shimText.includes(target)) {
      issues.push({ component: "shim", fix: installFix, message: "shim target is stale" });
    } else {
      checks.push(`shim: ok -> ${target}`);
    }
  }

  const stampRead = await readInstallStamp(runtime);
  if (stampRead.status !== "valid") {
    issues.push({
      component: "runtime",
      fix: installFix,
      message: `runtime stamp is ${stampRead.status}`,
    });
  } else {
    checks.push(
      `runtime: ok ${stampRead.stamp.version} ${stampRead.stamp.commit} ${stampRead.stamp.installedAt}`,
    );
  }

  const recordRead = await readSourceRecord(home);
  if (recordRead.status !== "valid" || !existsSync(recordRead.record.path)) {
    issues.push({
      component: "source",
      fix: installFix,
      message: recordRead.status === "valid"
        ? `recorded source is missing: ${recordRead.record.path}`
        : `source record is ${recordRead.status}`,
    });
  } else {
    const [head, state] = await Promise.all([
      readGitHeadCommit(recordRead.record.path),
      command(recordRead.record.path, ["git", "status", "--porcelain", "--untracked-files=no"]),
    ]);
    if (!head || state.exitCode !== 0) {
      issues.push({
        component: "source",
        fix: installFix,
        message: `recorded source is not a readable git checkout: ${recordRead.record.path}`,
      });
    } else {
      checks.push(`source: ok ${recordRead.record.path} ${head} ${state.stdout ? "dirty" : "clean"}`);
    }
  }

  if (inHub) {
    let filesHealthy = true;
    for (const name of ["IDENTITY.md", "AGENTS.md", "CLAUDE.md", "OWNER.md"]) {
      const path = join(repo, name);
      if (!existsSync(path)) {
        filesHealthy = false;
        issues.push({ component: "hub", fix: hubFix, message: `missing Hub file: ${path}` });
      }
    }
    if (filesHealthy) checks.push("Hub files: ok");
    const registry = join(repo, "registry");
    if (existsSync(registry)) {
      checks.push("Hub registry: ok");
    } else {
      issues.push({ component: "hub", fix: hubFix, message: `missing Hub registry: ${registry}` });
    }

    let hooksHealthy = true;
    for (const path of [
      join(repo, ".claude", "hooks", "maestro-record.ts"),
      join(repo, ".codex", "hooks", "maestro-record.ts"),
    ]) {
      if (!existsSync(path)) {
        hooksHealthy = false;
        issues.push({ component: "hub", fix: hubFix, message: `missing Hub hook: ${path}` });
      }
    }
    for (const path of [
      join(repo, ".claude", "settings.json"),
      join(repo, ".codex", "hooks.json"),
    ]) {
      const settings = await readJsonObject(path);
      if (!settings || !JSON.stringify(settings).includes("maestro-record.ts")) {
        hooksHealthy = false;
        issues.push({
          component: "hub",
          fix: hubFix,
          message: `missing Hub hook settings: ${path}`,
        });
      }
    }
    if (hooksHealthy) checks.push("Hub hooks: ok");
  } else {
    const wiringPaths = [
      join(repo, ".claude", "hooks", "maestro-record.ts"),
      join(repo, ".codex", "hooks", "maestro-record.ts"),
    ];
    for (const path of wiringPaths) {
      if (!existsSync(path)) {
        issues.push({ component: "wiring", fix: "run maestro install", message: `missing hook: ${path}` });
      }
    }
    for (const path of [join(repo, ".claude", "settings.json"), join(repo, ".codex", "hooks.json")]) {
      const settings = await readJsonObject(path);
      if (!settings || !JSON.stringify(settings).includes("maestro-record.ts")) {
        issues.push({ component: "wiring", fix: "run maestro install", message: `missing managed settings in ${path}` });
      }
    }
    const policy = await readJsonObject(join(repo, ".maestro", "config"));
    const ignore = join(repo, ".maestro", ".gitignore");
    if (!policy || !JSON.stringify(policy).includes("policy-proof")) {
      issues.push({ component: "wiring", fix: "run maestro install", message: "missing managed plugin config" });
    }
    if (!existsSync(ignore) || !(await readFile(ignore, "utf8")).includes("# maestro-ts:begin")) {
      issues.push({ component: "wiring", fix: "run maestro install", message: "missing managed .maestro/.gitignore block" });
    }
    if (!issues.some((issue) => issue.component === "wiring")) checks.push("wiring: ok");
    checks.push(await codexTrustCheck(repo, home));
  }
  const hubRoot = inHub ? repo : join(home, "maestro");
  const hubSettings = await readJsonObject(join(hubRoot, ".claude", "settings.json"));
  const hubPermissions = hubSettings?.permissions;
  const hubDeny = hubPermissions && typeof hubPermissions === "object" &&
      !Array.isArray(hubPermissions)
    ? (hubPermissions as Record<string, unknown>).deny
    : null;
  const hubDenyHealthy = Array.isArray(hubDeny) &&
    hubDeny.includes("Agent") && hubDeny.includes("Task");
  checks.push(
    `Hub deny list: ${hubDenyHealthy ? "ok" : "missing"}`,
  );
  if (inHub && !hubDenyHealthy) {
    issues.push({ component: "hub", fix: hubFix, message: "Hub deny list is missing" });
  }

  const storeLocation = resolveStoreLocation(repo);
  const storePath = storeLocation.path;
  if (storeLocation.orphanPath) {
    checks.push(`orphan store: ${storeLocation.orphanPath} left untouched`);
  }
  const olderStore = existsSync(storePath) ? null : olderStorePath(storePath);
  if (olderStore) {
    issues.push({
      component: "store",
      fix: "run maestro update",
      message: `${olderStore} was written by an older Maestro and has not been rebuilt into ${storePath}`,
    });
  } else if (!existsSync(storePath)) {
    issues.push({ component: "store", fix: "run maestro install", message: `store is missing: ${storePath}` });
  } else {
    try {
      const database = openReadOnly(storePath);
      const tables = database
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .get();
      const archive = archiveRecord(database);
      database.close();
      checks.push(`store: ok (${tables?.count ?? 0} tables)`);
      if (archive && existsSync(archive.path) && sha256(await readFile(archive.path)) !== archive.sha256) {
        issues.push({
          component: "archive",
          fix: "read them with the older release, or move store.db away and run maestro update again to rebuild from the archive",
          message: `${archive.path} changed after the rebuild (an older Maestro wrote to it); those writes are not in ${storePath}`,
        });
      }
    } catch (error) {
      issues.push({
        component: "store",
        fix: "restore store access, then run maestro doctor",
        message: `store is inaccessible: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const registry = join(home, "maestro", "registry");
  const registered = existsSync(registry) ? (await readFile(registry, "utf8")).split(/\r?\n/).filter(Boolean) : [];
  for (const other of registered) {
    const otherStore = join(other, ".maestro", storeFile);
    if (!samePath(other, repo) && !existsSync(otherStore) && olderStorePath(otherStore)) {
      checks.push(`not rebuilt: ${other}; run maestro update there`);
    }
  }

  const buffer = bufferFactsLine(home);
  if (buffer) checks.push(buffer);
  const stale = staleInstructions(home, repo);

  if (issues.length > 0) {
    const advice = [buffer, stale.length > 0 ? `stale instructions (${stale.length})` : ""].filter(Boolean);
    throw new CliError(
      "DOCTOR_ISSUES",
      issues.map((issue) => `${issue.component}: ${issue.message}; fix: ${issue.fix}`).join(" | ") +
        (advice.length > 0 ? ` (also, not issues: ${advice.join("; ")})` : ""),
      { checks, issues, stale },
    );
  }
  return {
    data: { checks, healthy: true, stale },
    text: ["doctor: healthy", ...checks, ...formatStaleInstructions(stale)].join("\n"),
  };
}

function archiveRecord(database: Database): { path: string; sha256: string } | null {
  if (!tableExists(database, "meta")) return null;
  const value = (key: string) => database.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;
  const path = value("migration.archive_path");
  const sha256 = value("migration.archive_sha256");
  return path && sha256 ? { path, sha256 } : null;
}

function sha256(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

async function uninstall(): Promise<CliResult> {
  const repo = resolve(process.cwd());
  refuseRepositoryWiringInHub(repo);
  const removed = await uninstallRepo(repo);
  removed.push(...await retireAgentFiles(agentDirectories(homeDirectory())));
  const leftovers = await retireSlpFiles(homeDirectory(), repo);
  removed.push(...leftovers.retired);
  if (await forgetRepository(homeDirectory(), repo)) removed.push(`${repo} registry line`);
  return {
    data: { removed },
    text: (removed.length > 0
      ? `maestro uninstall removed ${removed.length} managed item${removed.length === 1 ? "" : "s"}`
      : "maestro uninstall: no changes") +
      leftovers.lines.map((line) => `\n${line}`).join(""),
  };
}

export const lifecyclePlugin: BuiltInPlugin = {
  name: "lifecycle",
  apply(context) {
    context.effect(() =>
      context.cli.register("doctor", () => doctor(), {
        description: "Diagnose the machine runtime and current repository wiring read-only.",
        mutates: false,
      })
    );
    context.effect(() =>
      context.cli.register("uninstall", () => uninstall(), {
        description: "Remove Maestro-managed wiring from the current repository; to drop a repository from the Hub registry only, run maestro hub forget <path>.",
      })
    );
    context.effect(() =>
      context.cli.register(
        "update",
        (invocation) => invocation.options["after-swap"] === true ? afterSwap() : update(),
        {
          description: "Fast-forward the recorded source checkout and resync the runtime.",
          flags: { "--after-swap": { hidden: true } },
        },
      )
    );
  },
};
