import { test, expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, run, ok, read, idOf, git } from "./helpers.ts";

const TRICKY = "pick </script> $& $' layout";
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/;

/** One waiting entry of each queue type, a tracker with every state, a living ref, scratch and an unregistered file. */
function fiveTypes() {
  const f = fixture();
  const { root, home, repo } = f;
  const outside = join(root, "outside");
  mkdirSync(outside);
  const tryIt = ok(run(["new", "prototype", "faux tabs", "--topic", "ui"], repo, home));
  writeFileSync(join(dirname(tryIt), "tabs.html"), "<p>tabs</p>");
  const readIt = ok(run(["new", "report", "tab flicker trên Windows", "--topic", "misc", "--dir"], outside, home));
  mkdirSync(join(dirname(readIt), "captures"));
  writeFileSync(join(dirname(readIt), "captures", "shot.png"), "png!");
  ok(run(["new", "tracker", "Rebuild", "--topic", "rebuild"], repo, home));
  for (const t of ["core slice", "pack", "docs", "ui", "old idea"]) ok(run(["item", "add", t, "--topic", "rebuild"], repo, home));
  expect(run(["check", "1", `bun -e "console.log('</script> $& tail'); process.exit(3)"`, "--topic", "rebuild"], repo, home).code).toBe(1);
  ok(run(["item", "state", "2", "doing", "--topic", "rebuild"], repo, home));
  ok(run(["item", "state", "2", "waiting", "--ask", "PC or cloud first?", "--topic", "rebuild"], repo, home));
  ok(run(["item", "state", "3", "done", "--statement", "seen", "--topic", "rebuild"], repo, home));
  ok(run(["item", "state", "4", "doing", "--topic", "rebuild"], repo, home));
  ok(run(["item", "state", "5", "dropped", "--topic", "rebuild"], repo, home));
  const decide = ok(run(["new", "decision", TRICKY, "--topic", "rebuild", "--for", "4"], repo, home));
  const ref = ok(run(["new", "ref", "PC access", "--topic", "machine"], repo, home));
  const topic = join(repo, ".maestro", "topic");
  mkdirSync(join(topic, "ui", "scratch", "clone"), { recursive: true });
  writeFileSync(join(topic, "ui", "scratch", "clone", "build.o"), "x".repeat(5000));
  writeFileSync(join(topic, "ui", "notes.txt"), "loose notes\n");
  return { ...f, outside, decide, tryIt, readIt, ref };
}

function pageData(path: string) {
  const html = read(path);
  expect(html.split('id="overview-data"').length).toBe(2);
  const m = html.match(/<script id="overview-data" type="application\/json">([\s\S]*?)<\/script>/);
  expect(m).not.toBeNull();
  return JSON.parse(m![1]!);
}

const size = (p: string) => statSync(p).size;

test("queue lists the five types in its own format", () => {
  const { home, repo, decide, tryIt, readIt } = fiveTypes();
  const q = ok(run(["queue"], repo, home)).split("\n");
  expect(q[0]).toMatch(/^waiting on Reina, computed \d{4}-\S+, 2 stores$/);
  expect(q.slice(1, 3).sort()).toEqual([`decide  ${idOf(decide)}  ${TRICKY}  repo`, `try  ${idOf(tryIt)}  faux tabs  repo`].sort());
  expect(q.slice(3)).toEqual(["red  rebuild#1  core slice  repo", "answer  rebuild#2  PC or cloud first?  repo", `read  ${idOf(readIt)}  tab flicker trên Windows  home`]);
}, 60000);

test("overview writes ~/maestro/overview.html with every section computed from the stores", () => {
  const { home, repo, decide, tryIt, readIt, ref } = fiveTypes();
  const r = run(["overview"], repo, home);
  expect(r.code).toBe(0);
  const path = join(home, "maestro", "overview.html");
  expect(r.out).toBe(path + "\n");
  expect(existsSync(path)).toBe(true);
  const data = pageData(path);
  expect(data.computed).toMatch(ISO);
  expect(data.stores).toBe(2);
  expect(data.queue.map((e: { type: string }) => e.type).sort()).toEqual(["answer", "decide", "read", "red", "try"]);
  const by = (type: string) => data.queue.find((e: { type: string }) => e.type === type);
  for (const e of data.queue) expect(e.since).toMatch(ISO);
  const tracker = join(repo, ".maestro", "topic", "rebuild", "tracker.md");

  const said = process.platform === "win32" ? '"read on the overview page"' : "'read on the overview page'";
  expect(by("decide")).toEqual({ type: "decide", title: TRICKY, store: "repo", topic: "rebuild", item: 4, id: idOf(decide), since: expect.any(String), path: decide, command: `cd ${repo} && maestro done ${idOf(decide)} --nothing --said ${said}` });
  expect(by("try")).toMatchObject({ title: "faux tabs", store: "repo", topic: "ui", id: idOf(tryIt), path: tryIt, attachments: { files: 1, bytes: 11 } });
  expect(by("read")).toEqual({ type: "read", title: "tab flicker trên Windows", store: "home", topic: "misc", id: idOf(readIt), since: expect.any(String), path: readIt, attachments: { files: 1, bytes: 4 }, command: `maestro done ${idOf(readIt)} --nothing --home --said ${said}` });
  expect(by("answer")).toEqual({ type: "answer", title: "PC or cloud first?", store: "repo", topic: "rebuild", item: 2, since: expect.any(String), path: tracker, askedBy: "tester", command: `cd ${repo} && maestro item state 2 doing --topic rebuild --answer ""` });
  expect(by("red")).toEqual({ type: "red", title: "core slice", store: "repo", topic: "rebuild", item: 1, since: expect.any(String), path: tracker, exit: 3, commit: git(repo, "rev-parse", "HEAD"), dirty: false, tail: ["</script> $& tail"], command: `cd ${repo} && maestro show rebuild` });
  const log = read(join(repo, ".maestro", "topic", "rebuild", "tracker.log")).trim().split("\n").map((l) => JSON.parse(l));
  expect(by("red").since).toBe(log.find((o) => o.op === "check").t);
  expect(by("answer").since).toBe(log.findLast((o) => o.op === "item.state" && o.n === 2).t);
  expect(data.initiatives).toEqual([{ topic: "rebuild", title: "Rebuild", store: "repo", path: tracker, items: { done: 1, doing: 1, waiting: 1, open: 1 }, changed: log.at(-1).t }]);
  expect(data.references).toEqual([{ id: idOf(ref), title: "PC access", store: "home", topic: "machine", owner: "Reina", refreshed: read(ref).match(/^refreshed: (.+)$/m)![1], path: ref }]);
  const artifactBytes = size(decide) + size(tryIt) + 11 + size(readIt) + 4 + size(ref);
  expect(data.storage).toEqual({ scratch: { topics: 1, bytes: 5000 }, unregistered: { topics: 1, bytes: 12 }, artifacts: { count: 4, bytes: artifactBytes }, total: 5000 + 12 + artifactBytes });
}, 60000);

test("overview of an empty store is a valid page with empty lists", () => {
  const { home, repo } = fixture();
  const out = ok(run(["overview"], repo, home));
  const data = pageData(out);
  expect(data).toEqual({ computed: expect.stringMatching(ISO), stores: 0, queue: [], initiatives: [], references: [], storage: { scratch: { topics: 0, bytes: 0 }, unregistered: { topics: 0, bytes: 0 }, artifacts: { count: 0, bytes: 0 }, total: 0 } });
}, 30000);

test("the committed page template is built from the current ui sources and has one data slot", () => {
  const template = readFileSync(join(import.meta.dir, "..", "src", "overview.html"), "utf8");
  const stamp = template.match(/<meta name="maestro-ui-source" content="([0-9a-f]{64})">/);
  // run, not imported, so the root tsc stays out of ui/
  const hash = Bun.spawnSync(["bun", "-e", 'import { uiSourceHash } from "./ui/source-hash.ts"; console.log(uiSourceHash("ui"))'], { cwd: join(import.meta.dir, "..") });
  expect(stamp?.[1]).toBe(hash.stdout.toString().trim());
  expect(template.split('<script id="overview-data" type="application/json">').length).toBe(2);
});
