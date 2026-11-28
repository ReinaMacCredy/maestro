import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

interface WorkListEnvelope {
  data?: { works?: unknown };
}

interface RepoActivationScan {
  repo: string;
  unsafe: boolean;
}

const cli = resolve(process.argv[1] ?? join(import.meta.dir, "..", "..", "bin", "maestro.ts"));

async function registeredRepos(home: string): Promise<string[] | null> {
  const registry = join(home, "maestro", "registry");
  if (!existsSync(registry)) return [];
  try {
    return (await readFile(registry, "utf8")).split(/\r?\n/).filter(Boolean);
  } catch {
    return null;
  }
}

async function readRepoJson(repo: string, args: string[]): Promise<unknown | null> {
  try {
    const child = Bun.spawn([process.execPath, cli, ...args], {
      cwd: repo,
      env: { ...process.env, MAESTRO_READ_ONLY: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, , exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (exitCode !== 0) return null;
    return JSON.parse(stdout) as unknown;
  } catch {
    return null;
  }
}

async function scanRepo(repo: string): Promise<RepoActivationScan> {
  try {
    const [repoStat, storeStat] = await Promise.all([stat(repo), stat(join(repo, ".maestro"))]);
    if (!repoStat.isDirectory() || !storeStat.isDirectory()) return { repo, unsafe: true };
  } catch {
    return { repo, unsafe: true };
  }
  const listed = await readRepoJson(repo, ["work", "list", "--json"]) as WorkListEnvelope | null;
  return { repo, unsafe: !Array.isArray(listed?.data?.works) };
}

export async function warnBeforeRuntimeActivation(
  home: string,
  action: "install" | "update",
): Promise<void> {
  const repos = await registeredRepos(home);
  if (repos === null) {
    process.stderr.write(`[${action}] repository registry unreadable; treating as unsafe\n`);
    return;
  }
  const results = await Promise.all(repos.map(scanRepo));
  const unsafeRepos = results.filter((result) => result.unsafe).map((result) => result.repo);
  if (unsafeRepos.length > 0) {
    const subject = unsafeRepos.length === 1
      ? "1 registered repository"
      : `${unsafeRepos.length} registered repositories`;
    process.stderr.write(
      `[${action}] ${subject} unreadable (repos: ${unsafeRepos.join(", ")}); treating as unsafe\n`,
    );
  }
}
