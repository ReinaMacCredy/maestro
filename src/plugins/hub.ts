import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { CliError } from "../kernel/cli.ts";
import { olderStorePath, resolveStoreLocation } from "../kernel/store.ts";
import { resolveHomeDirectory, resolveHub, samePath } from "./home.ts";

export function hubStore(home = resolveHomeDirectory()): { directory: string; storePath: string } {
  const hub = resolveHub(home);
  if (existsSync(hub.storePath)) return hub;
  const older = olderStorePath(hub.storePath);
  if (older) {
    throw new CliError(
      "HUB_NEEDS_UPDATE",
      `the Hub store ${older} was written by an older Maestro and has not been rebuilt into ${hub.storePath}; run maestro update`,
      { hub: hub.directory },
    );
  }
  throw new CliError(
    "HUB_UNAVAILABLE",
    `the Hub store ${hub.storePath} does not exist; run maestro install once`,
    { hub: hub.directory },
  );
}

export function hubNeedsUpdate(error: unknown): boolean {
  return error instanceof CliError && error.code === "HUB_NEEDS_UPDATE";
}

export function isHubStore(storePath: string): boolean {
  return samePath(storePath, resolveHub().storePath);
}

export function hubId(id: string): string | null {
  return id.startsWith("hub:") ? id.slice("hub:".length) : null;
}

// The child must land on the Hub store or it would forward again without end
// (a git-managed $HOME makes ~/maestro resolve its store to $HOME/.maestro).
// The parent checks the resolution first; the env mark refuses a second hop.
const forwardedMark = "MAESTRO_MEMORY_FORWARDED";

export async function forwardToHub<T>(
  command: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<T> {
  const hub = hubStore();
  if (process.env[forwardedMark] === "1") {
    throw new CliError(
      "HUB_UNAVAILABLE",
      `maestro ${command} was forwarded once already and ${process.cwd()} still is not the Hub store ${hub.storePath}`,
      { hub: hub.directory },
    );
  }
  const resolved = resolveStoreLocation(hub.directory).path;
  if (!samePath(resolved, hub.storePath)) {
    throw new CliError(
      "HUB_UNAVAILABLE",
      `the Hub ${hub.directory} resolves its store to ${resolved}, not ${hub.storePath}; is ${hub.directory} inside another git repository?`,
      { hub: hub.directory, resolved },
    );
  }
  const run = await runMaestroIn<T>(hub.directory, [...command.split(" "), ...args], { ...env, [forwardedMark]: "1" });
  if (run.ok) return run.data;
  const { code, message, ...details } = run.failure;
  throw new CliError(
    code ?? "HUB_UNAVAILABLE",
    message ?? `maestro ${command} in ${hub.directory} exited ${run.exitCode}`,
    { hub: hub.directory, ...(code === undefined ? { exitCode: run.exitCode } : {}), ...details },
  );
}

interface ChildFailure {
  code?: string;
  message?: string;
  [detail: string]: unknown;
}

export async function runMaestroIn<T>(
  cwd: string,
  args: string[],
  env: Record<string, string>,
): Promise<{ ok: true; data: T } | { ok: false; exitCode: number; failure: ChildFailure }> {
  const cli = resolve(process.argv[1] ?? join(import.meta.dir, "..", "..", "bin", "maestro.ts"));
  const child = Bun.spawn([process.execPath, cli, ...args, "--json"], {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode === 0) return { ok: true, data: (JSON.parse(stdout) as { data: T }).data };
  // Plugin-load warnings precede the envelope on stderr; the envelope is the
  // last JSON line, and failureEnvelope spreads the details flat into error.
  const envelopeLine = stderr.trim().split("\n").reverse().find((line) => line.startsWith("{"));
  let failure: ChildFailure = {};
  try {
    failure = (JSON.parse(envelopeLine ?? "") as { error?: ChildFailure }).error ?? {};
  } catch {
    // stderr carried no envelope; report the exit code
  }
  return { ok: false, exitCode, failure };
}
