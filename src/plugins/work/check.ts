import { constants } from "node:os";
import { oneLine } from "../observability.ts";

export interface CheckRecord {
  command: string;
  exitCode: number;
  durationMs: number;
  commit: string | null;
  clean: boolean | null;
}

function gitOutput(root: string, args: string[]): string | null {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "ignore", stdout: "pipe" });
  return result.exitCode === 0 ? result.stdout.toString() : null;
}

export function headCommit(root: string): string | null {
  return gitOutput(root, ["rev-parse", "HEAD"])?.trim() ?? null;
}

// The check's stdout joins stderr so a --json caller still reads one envelope on stdout.
export function runCheck(command: string, root: string): CheckRecord {
  const started = performance.now();
  const result = Bun.spawnSync(["sh", "-c", command], { cwd: root, stdio: ["ignore", 2, 2] });
  const durationMs = Math.round(performance.now() - started);
  const status = gitOutput(root, ["status", "--porcelain"]);
  return {
    command,
    exitCode: result.exitCode ?? 128 + (constants.signals[result.signalCode as keyof typeof constants.signals] ?? 0),
    durationMs,
    commit: headCommit(root),
    clean: status === null ? null : status.trim() === "",
  };
}

export function checkFacts(check: CheckRecord): string {
  const tree = check.clean === null ? "no tree" : check.clean ? "clean tree" : "dirty tree";
  return `${oneLine(check.command, 160)} (exit ${check.exitCode}, ${check.durationMs} ms, commit ${check.commit ?? "none"}, ${tree})`;
}

export function checkLine(check: CheckRecord): string {
  return `check: ${checkFacts(check)}`;
}
