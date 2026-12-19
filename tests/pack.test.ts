import { test, expect } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fixture, run, ok, read, logLines, idOf, git, trashOf } from "./helpers.ts";

const RETURN_FENCE = "## Return\n\n```jsonl\n```\n";

/** Writes lines into the Return block of a pack file, as the other machine would. */
function fillReturn(path: string, lines: unknown[]): void {
  // a clone made with core.autocrlf=true, the Git for Windows default, hands the pack over with CRLF
  const text = read(path).replace(/\r\n/g, "\n");
  expect(text.endsWith(RETURN_FENCE)).toBe(true);
  const body = lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l)) + "\n").join("");
  writeFileSync(path, text.slice(0, -4) + body + "```\n");
}

function tracker(repo: string, home: string): string {
  ok(run(["new", "tracker", "Rebuild maestro", "--topic", "rb", "--goal", "one entity"], repo, home));
  ok(run(["item", "add", "core slice", "--topic", "rb"], repo, home));
  ok(run(["item", "add", "pc port", "--topic", "rb", "--owner", "agent"], repo, home));
  ok(run(["item", "add", "abandoned idea", "--topic", "rb"], repo, home));
  ok(run(["item", "state", "3", "dropped", "--topic", "rb"], repo, home));
  ok(run(["rule", "maestro is independent of the editor", "--topic", "rb"], repo, home));
  ok(run(["item", "note", "2", "builds with cmake", "--topic", "rb"], repo, home));
  return join(repo, ".maestro", "topic", "rb");
}

test("pack and unpack round trip: every op comes back, new items get numbers, the pack ends in the Trash", () => {
  const { root, home, repo } = fixture();
  const dir = tracker(repo, home);
  const report = ok(run(["new", "report", "PC findings so far", "--topic", "rb", "--for", "2"], repo, home));
  writeFileSync(report, read(report) + "\nThe tab bar redraws twice.\n```\ncode in a fence\n```\n");
  const conventions = ok(run(["new", "ref", "repo conventions", "--topic", "rb"], repo, home));
  writeFileSync(conventions, read(conventions) + "\nUse bun.\n");
  const unrelated = ok(run(["new", "brief", "not for the PC", "--topic", "rb"], repo, home));

  const pack = ok(run(["pack", "rb", "--artifact", idOf(conventions)], repo, home));
  expect(pack).not.toContain("\n");
  expect(dirname(pack)).toBe(dir);
  const packId = idOf(pack);
  const text = read(pack);
  expect(text).toContain("kind: brief\nlife: ephemeral\nreader: agent\nserves: rb\nstatus: waiting\n");
  for (const s of ["Tracker: Rebuild maestro", "one entity", "maestro is independent of the editor", "core slice", "pc port", "builds with cmake", "The tab bar redraws twice.", "Use bun.", idOf(report), idOf(conventions)])
    expect(text).toContain(s);
  expect(text).not.toContain("abandoned idea");
  expect(text).not.toContain(idOf(unrelated));
  const order = ["Tracker: Rebuild maestro", "maestro is independent of the editor", "core slice", "The tab bar redraws twice.", "## How to report back", "## Return"].map((s) => text.indexOf(s));
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(text.endsWith(RETURN_FENCE)).toBe(true);
  expect(logLines(join(dir, "tracker.log")).slice(-2)).toMatchObject([{ op: "artifact.new", id: packId, kind: "brief" }, { op: "pack", id: packId, items: [1, 2] }]);
  expect(ok(run(["sweep", "rb"], repo, home))).toMatch(/^rb +tracker +4 live/m);

  const other = join(root, "other-machine");
  mkdirSync(other);
  const away = join(other, "pack.md");
  copyFileSync(pack, away);
  writeFileSync(join(other, "capture.txt"), "frame 12 blank");
  fillReturn(away, [
    { op: "item.note", n: 1, text: "store resolution works on Windows" },
    { op: "check", n: 1, cmd: "bun test", exit: 0, commit: "0123456789abcdef0123456789abcdef01234567", tail: ["13 pass", "0 fail"] },
    { op: "item.state", n: 1, state: "done" },
    { op: "item.add", title: "linux port", owner: "agent", ref: "p1", t: "2026-12-01T10:00:00+07:00", by: "pc-agent" },
    "",
    { op: "item.note", n: "p1", text: "needs a Linux box" },
    { op: "item.state", n: "p1", state: "waiting", ask: "which distro?" },
    { op: "artifact.new", kind: "report", title: "Linux plan", for: "p1", body: "# Linux plan\n\nStart with Debian.\n" },
    { op: "artifact.new", kind: "investigation", title: "capture", for: 2, file: "capture.txt" },
    { op: "artifact.new", kind: "report", title: "trace", for: 2, file: "trace.bin" },
    { op: "artifact.new", kind: "report", title: "loose dump", file: "dump.bin" },
  ]);
  const before = logLines(join(dir, "tracker.log")).length;
  const out = ok(run(["unpack", away], repo, home));
  expect(out).toContain(packId);
  expect(out).toContain("#4");

  const log = logLines(join(dir, "tracker.log"));
  const fresh = log.slice(before);
  const via = fresh.filter((l) => l.via === packId);
  expect(via.map((l) => l.op)).toEqual(["item.note", "check", "item.state", "item.add", "item.note", "item.state", "artifact.new", "artifact.new", "item.note", "note"]);
  for (const l of via.filter((l) => l.op !== "item.add")) expect(l.by).toBe("pack");
  expect(via[3]).toMatchObject({ op: "item.add", n: 4, title: "linux port", owner: "agent", by: "pc-agent", t: "2026-12-01T10:00:00+07:00" });
  expect(via[1]).toMatchObject({ op: "check", n: 1, exit: 0, remote: true, tail: ["13 pass", "0 fail"] });
  expect(via[2]).toMatchObject({ op: "item.state", n: 1, state: "done", remote: true });
  expect(via[4]).toMatchObject({ n: 4, text: "needs a Linux box" });
  expect(via[5]).toMatchObject({ n: 4, state: "waiting", ask: "which distro?" });
  expect(via[6]).toMatchObject({ kind: "report", title: "Linux plan", for: 4 });
  expect(via[7]).toMatchObject({ kind: "investigation", title: "capture", for: 2 });
  expect(via[8]).toMatchObject({ n: 2 });
  expect(String(via[8]!.text)).toContain("trace.bin");
  expect(String(via[9]!.text)).toContain("dump.bin");
  expect(String(via[0]!.t)).toMatch(/^\d{4}-\d\d-\d\dT/);

  const plan = ok(run(["show", String(via[6]!.id)], repo, home));
  expect(plan).toContain("serves: rb#4");
  expect(plan).toContain("status: waiting");
  const planPath = plan.match(/^path: (.+)$/m)![1]!;
  expect(read(planPath)).toContain("Start with Debian.");
  const capture = ok(run(["show", String(via[7]!.id)], repo, home)).match(/^path: (.+)$/m)![1]!;
  expect(read(join(capture, "capture.txt"))).toBe("frame 12 blank");

  expect(fresh.at(-1)).toMatchObject({ op: "artifact.done", id: packId, kind: "brief" });
  expect(existsSync(pack)).toBe(false);
  expect(read(join(trashOf(home), basename(pack)))).toBe(text);
  const md = read(join(dir, "tracker.md"));
  expect(md).toMatch(/#1 done +core slice/);
  expect(md).toMatch(/#4 waiting +linux port \(owner agent\)/);
  expect(md).toContain("remote");
  expect(md).not.toContain("NaN");

  const again = run(["unpack", away], repo, home);
  expect(again.code).toBe(1);
  expect(again.err).toContain("already");
  expect(logLines(join(dir, "tracker.log")).length).toBe(log.length);
}, 60000);

test("unpack refuses a bad line, an empty return and a remote done with no proof, and applies nothing", () => {
  const { home, repo } = fixture();
  const dir = tracker(repo, home);
  const pack = ok(run(["pack", "rb", "--item", "2"], repo, home));
  expect(read(pack)).not.toContain("core slice");

  const empty = run(["unpack", pack], repo, home);
  expect(empty.code).toBe(1);
  expect(empty.err).toContain("nothing to unpack");

  const good = { op: "item.note", n: 2, text: "fine" };
  const bad: [unknown, string][] = [
    ["{not json", "JSON"],
    [{ op: "item.delete", n: 2 }, "item.delete"],
    [{ op: "item.note", n: 9, text: "x" }, "9"],
    [{ op: "item.state", n: 2, state: "finished" }, "finished"],
    [{ op: "item.state", n: 2, state: "done" }, "done"],
    [{ op: "check", n: 2, cmd: "make", exit: "0" }, "exit"],
    [{ op: "item.note", n: "p1", text: "ref used before item.add" }, "p1"],
    [{ op: "artifact.new", kind: "report", title: "x", file: "../escape.txt" }, "file"],
    [{ op: "item.note", n: 2, text: "x", t: "yesterday" }, "t"],
  ];
  const logBefore = read(join(dir, "tracker.log"));
  const original = read(pack);
  for (const [line, word] of bad) {
    writeFileSync(pack, original);
    fillReturn(pack, [good, good, line]);
    const r = run(["unpack", pack], repo, home);
    expect(r.code).toBe(1);
    expect(r.err).toContain(":" + (original.split("\n").length + 1));
    expect(r.err).toContain(word);
    expect(read(join(dir, "tracker.log"))).toBe(logBefore);
    expect(existsSync(pack)).toBe(true);
  }
  writeFileSync(pack, original);
  fillReturn(pack, [{ op: "check", n: 2, cmd: "make", exit: 1 }, { op: "item.state", n: 2, state: "done" }]);
  expect(run(["unpack", pack], repo, home).code).toBe(1);
  expect(read(join(dir, "tracker.log"))).toBe(logBefore);
  writeFileSync(pack, original);
  fillReturn(pack, [{ op: "item.state", n: 2, state: "done", statement: "seen working on the PC" }]);
  ok(run(["unpack", pack], repo, home));
  expect(logLines(join(dir, "tracker.log")).find((l) => l.op === "item.state" && l.state === "done")).toMatchObject({ n: 2, remote: true, statement: "seen working on the PC" });

  expect(run(["pack", "nope"], repo, home).code).toBe(1);
  expect(existsSync(join(repo, ".maestro", "topic", "nope"))).toBe(false);
  expect(run(["pack", "rb", "--item", "9"], repo, home).code).toBe(1);
}, 60000);

test("the report-back examples in a pack are valid return lines", () => {
  const { home, repo } = fixture();
  tracker(repo, home);
  const pack = ok(run(["pack", "rb"], repo, home));
  const text = read(pack);
  const examples = text.split("\n").filter((l) => l.startsWith('{"op":'));
  const ops = examples.map((l) => JSON.parse(l).op);
  for (const op of ["item.note", "item.state", "check", "item.add", "artifact.new"]) expect(ops).toContain(op);
  fillReturn(pack, examples);
  ok(run(["unpack", pack], repo, home));
}, 30000);

test("unpack --branch validates every pack at the ref before applying any", () => {
  const { home, repo } = fixture();
  git(repo, "config", "user.name", "t");
  git(repo, "config", "user.email", "t@t");
  const dir = tracker(repo, home);
  const made = [ok(run(["pack", "rb", "--item", "1", "--branch", "--plain"], repo, home)), ok(run(["pack", "rb", "--item", "2", "--branch", "--plain"], repo, home))].map(idOf);
  const [a, b] = [...made].sort() as [string, string]; // b is read last, so a would already be applied without the first pass
  const carried = (id: string) => made.indexOf(id) + 1;
  const relA = join(repo, ".maestro-pack", `${a}.md`);
  const relB = join(repo, ".maestro-pack", `${b}.md`);
  const originalB = read(relB);
  fillReturn(relA, [{ op: "item.note", n: carried(a), text: "from A" }]);
  fillReturn(relB, [{ op: "item.note", n: 7, text: "from B" }]);
  git(repo, "commit", "-q", "-am", "returns");
  const refused = run(["unpack", "--branch"], repo, home);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(`HEAD:.maestro-pack/${b}.md:`);
  expect(logLines(join(dir, "tracker.log")).some((l) => l.via === a)).toBe(false);

  writeFileSync(relB, originalB);
  fillReturn(relB, [{ op: "item.note", n: carried(b), text: "from B" }]);
  git(repo, "commit", "-q", "-am", "fixed return");
  const head = git(repo, "rev-parse", "HEAD");
  ok(run(["unpack", "--branch"], repo, home));
  const log = logLines(join(dir, "tracker.log"));
  expect(log.filter((l) => l.via === a || l.via === b).map((l) => l.text).sort()).toEqual(["from A", "from B"]);
  expect(git(repo, "rev-parse", "HEAD~2")).toBe(head);
  expect(existsSync(join(repo, ".maestro-pack"))).toBe(false);
  expect(run(["unpack", "--branch"], repo, home).err).toContain("no pack");
}, 60000);

test("pack --branch commits only the pack; unpack --branch reads it from a ref and commits its removal", () => {
  const { root, home, repo } = fixture();
  git(repo, "config", "user.name", "t");
  git(repo, "config", "user.email", "t@t");
  const bare = join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", "main", bare);
  git(repo, "remote", "add", "origin", bare);
  git(repo, "push", "-q", "-u", "origin", "main");
  const dir = tracker(repo, home);
  writeFileSync(join(repo, "staged.txt"), "not mine");
  git(repo, "add", "staged.txt");
  const start = git(repo, "rev-parse", "HEAD");

  const r = run(["pack", "rb", "--branch", "--plain"], repo, home);
  expect(r.code).toBe(0);
  const pack = r.out.trim();
  const id = idOf(pack);
  const rel = `.maestro-pack/${id}.md`;
  expect(r.err).toContain("history");
  expect(r.err).toContain("public");
  expect(read(join(repo, rel))).toBe(read(pack));
  expect(read(pack)).toContain(rel);
  const packCommit = git(repo, "rev-parse", "HEAD");
  expect(git(repo, "rev-parse", "HEAD~1")).toBe(start);
  expect(git(repo, "show", "--name-only", "--format=", "HEAD")).toBe(rel);
  expect(git(repo, "diff", "--cached", "--name-only")).toBe("staged.txt");
  expect(git(bare, "rev-parse", "main")).toBe(start);

  git(repo, "push", "-q", "origin", "main");
  const clone = join(root, "clone");
  git(root, "clone", "-q", bare, clone);
  fillReturn(join(clone, rel), [
    { op: "item.note", n: 2, text: "done on the PC" },
    { op: "artifact.new", kind: "report", title: "PC log", for: 2, file: "pc.md" },
  ]);
  writeFileSync(join(clone, ".maestro-pack", "pc.md"), "log line");
  git(clone, "add", ".");
  git(clone, "commit", "-q", "-m", "return");
  git(clone, "push", "-q", "origin", "main");
  const returned = git(bare, "rev-parse", "main");

  git(repo, "fetch", "-q", "origin");
  ok(run(["unpack", "--branch", "origin/main"], repo, home));
  const log = logLines(join(dir, "tracker.log"));
  expect(log.filter((l) => l.via === id).map((l) => l.op)).toEqual(["item.note", "artifact.new"]);
  const art = log.find((l) => l.op === "artifact.new" && l.via === id)!;
  const artPath = ok(run(["show", String(art.id)], repo, home)).match(/^path: (.+)$/m)![1]!;
  expect(read(join(artPath, "pc.md"))).toBe("log line");
  expect(log.at(-1)).toMatchObject({ op: "artifact.done", id });
  expect(existsSync(pack)).toBe(false);

  expect(existsSync(join(repo, rel))).toBe(false);
  expect(git(repo, "rev-parse", "HEAD~1")).toBe(packCommit);
  expect(git(repo, "show", "--name-status", "--format=", "HEAD")).toBe(`D\t${rel}`);
  expect(git(repo, "diff", "--cached", "--name-only")).toBe("staged.txt");
  git(repo, "merge-base", "--is-ancestor", start, "HEAD");
  expect(git(bare, "rev-parse", "main")).toBe(returned);
  expect(readdirSync(trashOf(home))).toContain(basename(pack));

  const again = run(["unpack", "--branch", "origin/main"], repo, home);
  expect(again.code).toBe(1);
  expect(again.err).toContain("already");
  expect(git(repo, "rev-parse", "HEAD~1")).toBe(packCommit);
}, 60000);
