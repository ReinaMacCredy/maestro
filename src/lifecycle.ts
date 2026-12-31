import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Fail, home, moveToTrash } from "./store.ts";

const previous =
  "Use `maestro why <file>` or `maestro project <domain>` for context, `maestro impact` for revision changes and `maestro verify <query>` for reported evidence. Check sources and scope. Preview missing decisions or lessons with `maestro record`. Save only authorized, shareable material. See `maestro help`.";
const current =
  "Code shows what was built, not what was decided, tried or rejected, and a code search misses it. `maestro why <file or topic>` finds it, looks and behavior included. `maestro verify <topic>` shows what the evidence covers. Check sources and scope. Preview missing decisions with `maestro record`. Save only authorized, shareable material. See `maestro help`.";
const start = "<!-- maestro:guide -->";
const created = "<!-- maestro:guide created -->";
const end = "<!-- /maestro:guide -->";
const custom = /\bmaestro (project|why|impact|verify|record)\b/i;
const stat = (p: string) => lstatSync(p, { throwIfNoEntry: false });
type Output = (line: string) => void;

function directory(path: string) {
  if (!isAbsolute(path)) return false;
  for (let dir = resolve(path); dirname(dir) !== dir; dir = dirname(dir)) {
    if (!stat(dir)?.isDirectory()) return false;
    if (dir === home()) break;
  }
  return true;
}

// Claude Code follows @path up to four files deep and ignores it inside code:
// https://code.claude.com/docs/en/memory
function reachable(entry: string, hops: number) {
  const found = new Map<string, string>();
  for (let paths = [entry]; paths.length && hops >= 0; hops--) {
    const next: string[] = [];
    for (const path of paths) {
      try {
        const real = realpathSync(path);
        const s = statSync(real);
        if (found.has(real) || !s.isFile() || s.size > 1024 * 1024) continue;
        const text = readFileSync(real, "utf8");
        found.set(real, text);
        const prose = text.replace(/^ {0,3}(`{3,}|~{3,})[\s\S]*?(?:^ {0,3}\1|$(?![\s\S]))/gm, "").replace(/(`+)[^`]+\1/g, "");
        for (const [, raw] of prose.matchAll(/(?:^|\s)@((?:\\ |[^\s"'])+)/g))
          next.push(resolve(dirname(path), raw!.replaceAll("\\ ", " ").replace(/^~(?=\/)/, () => home())));
      } catch {
        // An import that is missing or unreadable loads nothing.
      }
    }
    paths = next;
  }
  return found;
}

function publish(path: string, before: Buffer | undefined, next: string | null, mode: number) {
  const unchanged = () => {
    const s = stat(path);
    if (!s?.isFile() || s.nlink !== 1 || !before?.equals(readFileSync(path))) throw new Error("file changed during review");
  };
  if (next === null) {
    unchanged();
    moveToTrash(path);
    return;
  }
  const temp = join(dirname(path), ".maestro-" + randomUUID());
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, next);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(temp, mode & 0o777);
    if (before) {
      unchanged();
      renameSync(temp, path);
    } else linkSync(temp, path);
  } finally {
    if (stat(temp)) unlinkSync(temp);
  }
  if (!readFileSync(path).equals(Buffer.from(next))) throw new Error("could not confirm write");
}

function guide(dir: string, name: string, remove: boolean, apply: boolean, out: Output) {
  const path = join(dir, name);
  const keep = (reason: string) => out(`kept ${path} (${reason})`);
  if (!stat(dir)) return;
  const s = stat(path);
  const linked = !directory(dir) || s?.isSymbolicLink();
  const files = reachable(path, name === "CLAUDE.md" ? 4 : 0);
  if (!linked && s) files.delete(realpathSync(path));
  const shared = [...files].filter(([, text]) => text.includes(start) || text.includes(created));
  for (const [file, text] of shared) {
    if (!remove && text.includes(current)) out(`kept ${file} (guide current, loaded by ${path})`);
    else out(`kept ${file} (loaded by ${path}; ${remove ? "remove" : "update"} its guide by hand)`);
  }
  if (!directory(dir)) return keep("linked or unsupported directory");
  if (s && (!s.isFile() || s.nlink !== 1 || s.size > 1024 * 1024)) return keep("linked, large or non-regular file");
  if (s && !(s.mode & 0o222)) return keep("read-only file");
  const raw = s ? readFileSync(path) : undefined;
  const text = raw?.toString() ?? "";
  if (raw && (text.includes("\0") || !raw.equals(Buffer.from(text)))) return keep("unsupported encoding");
  const markers = text.match(/maestro:guide/gi)?.length ?? 0;
  let action: string;
  let next: string | null;
  if (!markers) {
    if (remove) return;
    if (shared.length) return;
    const own = custom.test(text) ? path : [...files].find(([, text]) => custom.test(text))?.[0];
    if (own) return keep(own === path ? "custom instructions" : "custom instructions in " + own);
    const eol = text.includes("\r\n") || (!text && process.platform === "win32") ? "\r\n" : "\n";
    next = text + (text ? eol + eol : "") + [s ? start : created, current, end, ""].join(eol);
    action = "add";
  } else {
    const original = text.includes(created) ? created : start;
    const i = text.indexOf(original);
    const eol = text.startsWith("\r\n", i + original.length) ? "\r\n" : "\n";
    const block = (body: string) => [original, body, end].join(eol);
    const body = [current, previous].find((b) => text.startsWith(block(b), i));
    const j = i + (body ? block(body).length : 0);
    if (markers !== 2 || i < 0 || !body || (i && text[i - 1] !== "\n") || (j < text.length && !text.startsWith(eol, j)))
      return keep("edited, duplicate or incomplete guide");
    if (remove) {
      const prefix = text.slice(0, i);
      const suffix = text.slice(j + eol.length);
      next = (!suffix && original === start && prefix.endsWith(eol + eol) ? prefix.slice(0, -2 * eol.length) : prefix) + suffix;
      if (!next && original === created) next = null;
      action = "remove";
    } else {
      if (body === current) return keep("guide current");
      next = text.slice(0, i) + block(current) + text.slice(j);
      action = "update";
    }
  }
  if (apply) publish(path, raw, next, s?.mode ?? 0o600);
  out(`${apply ? "applied" : "would"} ${action} guide: ${path}`);
}

function uninstall(apply: boolean, out: Output) {
  const root = dirname(import.meta.dir);
  if (process.platform === "win32") {
    const global = join(process.env.BUN_INSTALL || join(home(), ".bun"), "install", "global");
    if (root !== join(global, "node_modules", "maestro") || !directory(root))
      return out("kept unrecognized or development installation");
    out(`${apply ? "running" : "would run"} bun remove -g maestro`);
    if (apply && Bun.spawnSync([process.execPath, "remove", "-g", "maestro"], { cwd: global }).exitCode !== 0)
      throw new Error("Bun could not remove the global package");
    return;
  }
  const shim = join(home(), ".local", "bin", "maestro");
  const s = stat(shim);
  if (!s) return out("no installed shim found");
  const entry = join(root, "bin", "maestro.ts").replaceAll("'", "'\\''");
  const expected = `#!/bin/sh\nexec bun '${entry}' "$@"\n`;
  if (
    !directory(dirname(shim)) ||
    !s.isFile() ||
    s.nlink !== 1 ||
    s.size !== Buffer.byteLength(expected) ||
    readFileSync(shim, "utf8") !== expected
  )
    return out("kept modified or unrelated shim: " + shim);
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(["git", "--no-optional-locks", ...args], { cwd: root });
    return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
  };
  const clean =
    root === join(home(), ".maestro", "source") &&
    directory(root) &&
    stat(join(root, ".git"))?.isDirectory() &&
    !Object.keys(process.env).some((k) => k.startsWith("GIT_")) &&
    git("stash", "list") === "" &&
    git("rev-list", "--max-count=1", "--branches", "--not", "--remotes") === "" &&
    git("branch", "--show-current") === "maestro-release" &&
    git("status", "--porcelain", "--ignored", "--untracked-files=all") === "" &&
    git("worktree", "list", "--porcelain")
      ?.split("\n")
      .filter((l) => l.startsWith("worktree ")).length === 1 &&
    git("branch", "-r", "--contains", "HEAD")?.includes("origin/");
  if (apply) moveToTrash(shim);
  out(`${apply ? "moved" : "would move"} to Trash: ${shim}`);
  if (!clean) return out("kept custom, modified or unverified checkout: " + root);
  if (apply) moveToTrash(root);
  out(`${apply ? "moved" : "would move"} to Trash: ${root}`);
}

export function lifecycle(cmd: "guide" | "uninstall", remove: boolean, apply: boolean, out: Output) {
  const removing = cmd === "uninstall" || remove;
  if (!apply) out("Preview only. Add --apply to write.");
  try {
    guide(process.env.CODEX_HOME || join(home(), ".codex"), "AGENTS.md", removing, apply, out);
    guide(process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude"), "CLAUDE.md", removing, apply, out);
    if (cmd === "uninstall") uninstall(apply, out);
  } catch (error) {
    throw new Fail((error as Error).message, "check the paths above and retry after resolving the error");
  }
  return 0;
}
