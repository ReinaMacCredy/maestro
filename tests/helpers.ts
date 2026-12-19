import { afterAll } from "bun:test";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

const BIN = join(import.meta.dir, "..", "bin", "maestro.ts");
// .native expands a Windows 8.3 name (RUNNER~1) to the long path the CLI prints; the plain call keeps it
const TMP = realpathSync.native(tmpdir());
const made: string[] = [];

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function underTmp(path: string): boolean {
  const real = realpathSync.native(path);
  return real.startsWith(TMP + sep) && !real.includes(sep + "Code" + sep + "maestro");
}

export type Run = { code: number; out: string; err: string };

/** Where the CLI's Trash is for a test HOME: the system's own place on macOS and Linux, a folder through MAESTRO_TRASH on Windows. */
export function trashOf(home: string): string {
  return process.platform === "linux" ? join(home, ".local", "share", "Trash", "files") : join(home, ".Trash");
}

/** Check commands that mean the same under sh and cmd.exe. */
export const PRINT_CWD = 'bun -e "console.log(process.cwd())"';
export const FAIL_3 = `bun -e "process.stdout.write('failing here\\r\\n'); process.exit(3)"`;
export const PASS = "bun --version";

export type Fixture = { root: string; home: string; repo: string };

export function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, env: { PATH: process.env.PATH ?? "" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

export function initRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "user.email", "t@t");
  writeFileSync(join(dir, ".gitignore"), ".maestro/\n");
  git(dir, "add", ".gitignore");
  git(dir, "commit", "-q", "-m", "init");
  return realpathSync.native(dir);
}

/** A temp root holding a HOME and one git repository with a commit. */
export function fixture(): Fixture {
  const root = realpathSync.native(mkdtempSync(join(TMP, "maestro-test-")));
  made.push(root);
  const home = join(root, "home");
  mkdirSync(home);
  return { root, home, repo: initRepo(join(root, "repo")) };
}

/** The only place the suite starts the CLI: refuses any cwd or HOME outside the system temp directory. */
export function spawnArgs(args: string[], cwd: string, home: string, by = "tester") {
  if (!underTmp(cwd) || !underTmp(home)) throw new Error(`refusing to run maestro outside the temp dir: ${cwd} ${home}`);
  return {
    cmd: ["bun", BIN, ...args],
    cwd,
    env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, TMPDIR: process.env.TMPDIR ?? TMP, MAESTRO_BY: by, MAESTRO_OWNER: "Reina", ...(process.platform === "win32" ? { MAESTRO_TRASH: trashOf(home) } : {}) } as Record<string, string>,
  };
}

/** extra env entries replace the defaults; an undefined value removes one. */
export function run(args: string[], cwd: string, home: string, extra: Record<string, string | undefined> = {}): Run {
  const s = spawnArgs(args, cwd, home);
  const env = { ...s.env };
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k];
  else env[k] = v;
  const r = Bun.spawnSync(s.cmd, { cwd: s.cwd, env });
  return { code: r.exitCode ?? -1, out: r.stdout.toString(), err: r.stderr.toString() };
}

export function migrate(args: string[], cwd: string, home: string): Run {
  return run(["migrate", ...args], cwd, home);
}

export function ok(r: Run): string {
  if (r.code !== 0) throw new Error(`exit ${r.code}\nstdout: ${r.out}\nstderr: ${r.err}`);
  return r.out.trim();
}

export function read(path: string): string {
  return readFileSync(path, "utf8");
}

export function logLines(path: string): Record<string, unknown>[] {
  return read(path).trim().split("\n").map((l) => JSON.parse(l));
}

export function idOf(path: string): string {
  const m = read(path).match(/^id: (\S+)$/m);
  if (!m?.[1]) throw new Error(`no id in ${path}`);
  return m[1];
}
