import { test, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fixture, run, ok, read, logLines, idOf, spawnArgs, trashOf } from "./helpers.ts";

test("help is one page that states the model, the Reina rule and the commands of this slice", () => {
  const { home, repo } = fixture();
  const page = ok(run([], repo, home));
  expect(ok(run(["help"], repo, home))).toBe(page);
  expect(ok(run(["--help"], repo, home))).toBe(page);
  expect(page.split("\n").length).toBeLessThan(60);
  expect(page).toContain("An artifact whose reader is Reina is ended only on Reina's word.");
  for (const c of ["new", "item", "rule", "check", "done", "promote", "refresh", "queue", "show", "search", "overview", "migrate"]) expect(page).toContain(`maestro ${c}`);
  for (const flag of ["--said", "--log", "pipefail"]) expect(page).toContain(flag);
  for (const c of ["impact", "sweep", "pack", "unpack", "key", "open", "seal"]) {
    expect(page).not.toContain(`maestro ${c}`);
    expect(run([c], repo, home).code).toBe(2);
  }
  expect(run(["why", "x", "--draft"], repo, home).code).toBe(2);
  expect(run(["project", "x", "--share", "d7"], repo, home).code).toBe(2);
  expect(existsSync(join(home, "maestro"))).toBe(false);
});

test("an old install's update lands on a notice: --after-swap exits 0 and changes nothing, a plain update names the install line", () => {
  const { root, home, repo } = fixture();
  const line = "curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh";
  const page = ok(run(["help"], repo, home));
  const homeBefore = readdirSync(home);
  const swap = run(["update", "--after-swap"], repo, home);
  expect(swap.code).toBe(0);
  for (const s of ["plain files", "work, decision and topic", "hooks, skills and recipes", "untouched", "maestro migrate --all", "--apply", line]) expect(swap.out).toContain(s);
  expect(swap.err).toBe("");
  const plain = run(["update"], repo, home);
  expect(plain.code).toBe(2);
  expect(plain.err).toContain(line);
  expect(readdirSync(home)).toEqual(homeBefore);
  expect(readdirSync(repo).sort()).toEqual([".git", ".gitignore"]);
  expect(readdirSync(root).sort()).toEqual(["home", "repo"]);
  expect(page).not.toContain("update");
  expect(page).not.toContain("after-swap");
});

test("the owner's name comes from MAESTRO_OWNER, else the first line of ~/maestro/owner, else the login name", () => {
  const { home, repo } = fixture();
  const rule = (env: Record<string, string | undefined>) => ok(run([], repo, home, env)).split("\n").find((l) => l.startsWith("An artifact whose reader"));
  expect(rule({ MAESTRO_OWNER: "Alex" })).toBe("An artifact whose reader is Alex is ended only on Alex's word.");
  mkdirSync(join(home, "maestro"));
  writeFileSync(join(home, "maestro", "owner"), "\n  Bao Tran  \nsomeone else\n");
  expect(rule({ MAESTRO_OWNER: "Alex" })).toBe("An artifact whose reader is Alex is ended only on Alex's word.");
  expect(rule({ MAESTRO_OWNER: " " })).toBe("An artifact whose reader is Bao Tran is ended only on Bao Tran's word.");
  expect(rule({ MAESTRO_OWNER: undefined })).toBe("An artifact whose reader is Bao Tran is ended only on Bao Tran's word.");
  const report = ok(run(["new", "report", "for bao", "--topic", "t"], repo, home, { MAESTRO_OWNER: undefined }));
  expect(read(report)).toContain("reader: Bao Tran\n");
  const queue = ok(run(["queue"], repo, home, { MAESTRO_OWNER: undefined })).split("\n");
  expect(queue[0]).toStartWith("waiting on Bao Tran,");
  expect(queue[1]).toContain("for bao");
  // Bun's userInfo() takes the login name from USER (USERNAME on Windows), which the test env otherwise leaves out
  const login = { MAESTRO_OWNER: undefined, USER: "pat", USERNAME: "pat" };
  writeFileSync(join(home, "maestro", "owner"), " \n\n");
  expect(rule(login)).toBe("An artifact whose reader is pat is ended only on pat's word.");
  ok(run(["new", "tracker", "jobs", "--topic", "t"], repo, home, login));
  expect(ok(run(["item", "add", "a job", "--topic", "t"], repo, home, login))).toBe("1");
  expect(read(join(repo, ".maestro", "topic", "t", "tracker.md"))).toContain("a job (owner pat)");
});

test("hook, which old hook scripts call on every prompt, prints nothing and exits 0, and is not on the help page", () => {
  const { home, repo } = fixture();
  for (const args of [["hook"], ["hook", "record", "--event", "UserPromptSubmit"], ["hook", "--bogus", "x"]]) expect(run(args, repo, home)).toEqual({ code: 0, out: "", err: "" });
  expect(ok(run([], repo, home))).not.toContain("maestro hook");
  expect(existsSync(join(home, "maestro"))).toBe(false);
});

test("usage errors exit 2 and name a command that works", () => {
  const { home, repo } = fixture();
  const noTopic = run(["new", "report", "x"], repo, home);
  expect(noTopic.code).toBe(2);
  expect(noTopic.err).toBe('maestro: new needs --topic; maestro new report "x" --topic <slug>\n');
  expect(run(["new", "memo", "x", "--topic", "t"], repo, home).code).toBe(2);
  expect(run(["bogus", "t"], repo, home).code).toBe(2);
  expect(run(["new", "report", "x", "--topic", "t", "--bogus"], repo, home).code).toBe(2);
  expect(run(["new", "report", "x", "--topic", "NUL"], repo, home).code).toBe(2);
  const owner = run(["new", "report", "x", "--topic", "t", "--owner", "me"], repo, home);
  expect(owner.code).toBe(2);
  expect(owner.err).toContain("--living");
  expect(run(["item", "add", "x", "--topic", "nope"], repo, home).err).toContain("maestro new tracker");
  expect(existsSync(join(repo, ".maestro"))).toBe(false);
});

test("topic slugs are normalized, --topic is inferred inside a topic folder, and common gets a tracker on first need", () => {
  const { home, repo } = fixture();
  const p = ok(run(["new", "brief", "Hello", "--topic", "Win Tab_Flicker"], repo, home));
  expect(p).toContain(join(".maestro", "topic", "win-tab-flicker", ""));
  const inside = ok(run(["new", "investigation", "deeper", "--living"], dirname(p), home));
  expect(dirname(inside)).toBe(dirname(p));
  const text = read(inside);
  expect(text).toContain("life: living\nreader: agent\nserves: win-tab-flicker\nstatus: open\n");
  expect(text).toMatch(/owner: Reina\nrefreshed: \d{4}-\d\d-\d\d\n/);
  expect(ok(run(["item", "add", "loose job", "--topic", "common", "--by", "someone"], repo, home))).toBe("1");
  expect(read(join(repo, ".maestro", "topic", "common", "tracker.md"))).toContain("#1 open");
  expect(logLines(join(repo, ".maestro", "topic", "common", "tracker.log")).at(-1)).toMatchObject({ op: "item.add", by: "someone" });
  for (const args of [["--home", "new", "report", "at home", "--topic", "h"], ["new", "report", "at home too", "--topic", "h", "--home"]])
    expect(ok(run(args, repo, home)).startsWith(join(home, "maestro", "topic", "h", ""))).toBe(true);
  expect(existsSync(join(repo, ".maestro", "topic", "h"))).toBe(false);
  expect(read(join(home, "maestro", "stores")).trim()).toBe(repo);
});

test("promote, refresh and show keep unknown header keys and log to the topic's tracker", () => {
  const { home, repo } = fixture();
  ok(run(["new", "tracker", "T", "--topic", "t"], repo, home));
  const p = ok(run(["new", "report", "findings", "--topic", "t"], repo, home));
  const id = idOf(p);
  writeFileSync(p, read(p).replace("created:", "custom: kept value\ncreated:") + "\nbody text\n");
  expect(run(["refresh", id, "x"], repo, home).code).toBe(1);
  ok(run(["promote", id, "--owner", "lead"], repo, home));
  const promoted = read(p);
  expect(promoted).toContain("life: living\n");
  expect(promoted).toContain("status: open\n");
  expect(promoted).toContain("custom: kept value\n");
  expect(promoted).toContain("owner: lead\n");
  expect(promoted.endsWith("body text\n")).toBe(true);
  ok(run(["refresh", id, "added the PC section"], repo, home));
  const log = logLines(join(repo, ".maestro", "topic", "t", "tracker.log"));
  expect(log.map((l) => l.op)).toEqual(["open", "artifact.new", "artifact.promote", "refresh"]);
  expect(log[3]).toMatchObject({ id, text: "added the PC section" });
  expect(run(["done", id, "--nothing"], repo, home).code).toBe(1);

  const shown = ok(run(["show", id], repo, home));
  expect(shown).toContain(`id: ${id}`);
  expect(shown).toContain(`path: ${p}`);
  expect(shown).toMatch(/files: 1, \d+ B/);
  ok(run(["item", "add", "pipe", "--topic", "t"], repo, home));
  const note = "a long log reaches past a pipe buffer ".repeat(180);
  for (let i = 0; i < 12; i++) ok(run(["item", "note", "1", note, "--topic", "t"], repo, home));
  const args = ["show", "t", "--log"];
  const expected = run(args, repo, home).out;
  expect(expected.split(note)).toHaveLength(13);
  const s = spawnArgs(args, repo, home);
  // a real shell pipe: Bun's own "pipe" stdio does not cut a process that exits early
  const counter = join(home, "count.ts");
  writeFileSync(counter, "let n = 0; for await (const c of Bun.stdin.stream()) n += c.length; console.log(n)");
  const line = [...s.cmd, "|", "bun", counter].map((a) => (a === "|" ? a : `"${a}"`)).join(" ");
  const win = process.platform === "win32";
  const piped = Bun.spawnSync(win ? [process.env.ComSpec || "cmd.exe", "/d", "/s", "/c", `"${line}"`] : ["sh", "-c", line], { cwd: s.cwd, env: s.env, windowsVerbatimArguments: win });
  expect(Number(piped.stdout.toString().trim())).toBe(Buffer.byteLength(expected));
  ok(run(["new", "brief", "loose", "--topic", "loose"], repo, home));
  expect(ok(run(["show", "loose"], repo, home))).toContain("loose");
  const list = ok(run(["show"], repo, home));
  expect(list).toMatch(/^t +tracker +1 live/m);
  expect(list).toMatch(/^loose +no tracker +1 live/m);
}, 30000);

test("done --keep turns a file of a folder artifact into a living ref; keeping a whole single-file artifact names promote", () => {
  const { home, repo } = fixture();
  const p = ok(run(["new", "prototype", "faux tabs", "--topic", "tabs"], repo, home));
  const id = idOf(p);
  writeFileSync(join(dirname(p), "demo.html"), "<html>");
  writeFileSync(join(dirname(p), "notes.md"), "# keep me\nfacts\n");
  expect(run(["done", id, "--keep", "demo.html", "--nothing"], repo, home).code).toBe(2);
  ok(run(["done", id, "--keep", "demo.html", "--keep", "notes.md", "--said", "keep these"], repo, home));
  expect(existsSync(dirname(p))).toBe(false);
  const log = logLines(join(repo, ".maestro", "topic", "common", "tracker.log"));
  const done = log.find((l) => l.op === "artifact.done")!;
  expect(done.files).toBe(3);
  const kept = done.kept as string[];
  expect(kept.length).toBe(2);
  const topic = join(repo, ".maestro", "topic", "tabs");
  const shown = ok(run(["show", "tabs"], repo, home));
  for (const k of kept) expect(shown).toContain(k);
  const keptMd = ok(run(["show", kept[1]!], repo, home));
  expect(keptMd).toContain("kind: ref");
  expect(keptMd).toContain("life: living");
  expect(keptMd).toContain("serves: tabs");
  expect(existsSync(join(trashOf(home), basename(dirname(p)), "index.md"))).toBe(true);
  expect(existsSync(join(trashOf(home), basename(dirname(p)), "demo.html"))).toBe(false);
  expect(read(join(topic, `${kept[0]}-demo-html`, "demo.html"))).toBe("<html>");

  const single = ok(run(["new", "report", "one file", "--topic", "tabs"], repo, home));
  const r = run(["done", idOf(single), "--keep", single, "--said", "keep it"], repo, home);
  expect(r.code).toBe(1);
  expect(r.err).toContain(`maestro promote ${idOf(single)}`);
});

test("done --close refuses while artifacts wait, then archives the tracker to old/ and trashes the rest", () => {
  const { home, repo } = fixture();
  ok(run(["new", "tracker", "Short initiative", "--topic", "short"], repo, home));
  const p = ok(run(["new", "report", "result", "--topic", "short"], repo, home));
  mkdirSync(join(repo, ".maestro", "topic", "short", "scratch"));
  writeFileSync(join(repo, ".maestro", "topic", "short", "scratch", "big.bin"), "x");
  const refused = run(["done", "short", "--close", "--nothing"], repo, home);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(idOf(p));
  ok(run(["done", idOf(p), "--nothing", "--said", "read"], repo, home));
  ok(run(["done", "short", "--close", "--nothing"], repo, home));
  const old = join(repo, ".maestro", "old", "short");
  expect(logLines(join(old, "tracker.log")).at(-1)).toMatchObject({ op: "close" });
  expect(read(join(old, "tracker.md"))).toContain("status: closed");
  expect(existsSync(join(repo, ".maestro", "topic", "short"))).toBe(false);
  expect(existsSync(join(trashOf(home), "short", "scratch", "big.bin"))).toBe(true);
  expect(ok(run(["search", "short initiative"], repo, home))).toContain(join(old, "tracker.md"));
});

test("search reads artifacts, trackers, old exports and sources, every word must occur, documents rank above exports and loose files", () => {
  const { root, home, repo } = fixture();
  const a = ok(run(["new", "report", "flicker on Windows", "--topic", "win"], repo, home));
  writeFileSync(a, read(a) + "Windows tab flicker, flicker again, flicker.\n");
  const b = ok(run(["new", "brief", "other flicker", "--topic", "win"], repo, home));
  writeFileSync(b, read(b) + "only windows once\n");
  ok(run(["new", "brief", "unrelated", "--topic", "win"], repo, home));
  mkdirSync(join(repo, ".maestro", "old"));
  writeFileSync(join(repo, ".maestro", "old", "work.md"), Array.from({ length: 8 }, (_, i) => `w${i} windows flicker`).join("\n") + "\nno match here\n");
  const mem = join(root, "claude", "proj-a", "memory");
  mkdirSync(mem, { recursive: true });
  writeFileSync(join(mem, "note.md"), "# PC notes\nwindows flicker seen\n");
  writeFileSync(join(home, "maestro", "sources"), join(root, "claude", "*", "memory") + "\n");
  const legacy = join(repo, ".maestro", "topic", "legacy");
  mkdirSync(join(legacy, "sub", "deep"), { recursive: true });
  mkdirSync(join(legacy, "scratch"));
  writeFileSync(join(legacy, "NOTES.md"), "# Old notes\nwindows flicker in a folder with no header\n");
  writeFileSync(join(legacy, "sub", "REPORT.txt"), "windows flicker one level down\n");
  writeFileSync(join(legacy, "profile.txt"), "windows flicker sample\n".repeat(50));
  writeFileSync(join(legacy, "sub", "deep", "too-deep.md"), "windows flicker too deep\n");
  writeFileSync(join(legacy, "scratch", "junk.md"), "windows flicker in scratch\n");

  const out = ok(run(["search", "FLICKER windows"], repo, home)).split("\n");
  expect(out.some((l) => l.includes("/unregistered") && l.includes("legacy/NOTES.md") && l.includes("Old notes"))).toBe(true);
  expect(out.some((l) => l.includes("legacy/sub/REPORT.txt"))).toBe(true);
  expect(out.some((l) => l.includes("too-deep") || l.includes("junk.md"))).toBe(false);
  expect(out[0]).toContain(idOf(a));
  expect(out[1]).toContain(idOf(b));
  const at = (part: string) => out.findIndex((l) => l.includes(part));
  expect(at("note.md")).toBe(2);
  expect(at("work.md:")).toBe(3);
  expect(at("legacy/profile.txt")).toBe(8);
  expect(at("legacy/profile.txt")).toBeLessThan(at("legacy/NOTES.md"));
  expect(out.filter((l) => l.includes("work.md:")).length).toBe(5);
  expect(out.some((l) => l.includes("work.md:3") && l.includes("w2 windows flicker"))).toBe(true);
  expect(out.some((l) => l.includes("note.md") && l.includes("PC notes") && l.includes(join(mem, "note.md")))).toBe(true);
  expect(out.some((l) => l.includes("unrelated"))).toBe(false);
  expect(ok(run(["search", "flicker", "--limit", "2"], repo, home)).split("\n")).toEqual([...out.slice(0, 2), "9 more hits; add words or --limit 11"]);
  expect(ok(run(["search", "zzz"], repo, home))).toBe('no match for "zzz"');
});

test("search and queue read the current store before anything was written there", () => {
  const { home, repo } = fixture();
  const legacy = join(repo, ".maestro", "topic", "legacy");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, "NOTES.md"), "# Old notes\nkeyboard shortcut research\n");
  writeFileSync(join(legacy, "a261218-abcd-report.md"), "---\nid: a261218-abcd\nkind: report\nlife: ephemeral\nreader: Reina\nserves: legacy\nstatus: waiting\ncreated: 2026-12-18\n---\n# hand-made report\n");
  expect(ok(run(["search", "keyboard shortcut"], repo, home))).toContain("legacy/NOTES.md");
  expect(ok(run(["queue"], repo, home))).toContain("a261218-abcd");
  expect(existsSync(join(home, "maestro", "stores"))).toBe(false);
});

test.skipIf(process.platform !== "win32" || !process.env.CI)("on Windows without MAESTRO_TRASH an ended artifact goes to the Recycle Bin", () => {
  const { home, repo } = fixture();
  const p = ok(run(["new", "report", "recycle me", "--topic", "bin"], repo, home));
  const system = Object.fromEntries(["SystemRoot", "windir", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "PSModulePath"].map((k) => [k, process.env[k]]));
  const r = run(["done", idOf(p), "--nothing", "--said", "read"], repo, home, { ...system, MAESTRO_TRASH: undefined });
  expect(r.err).toBe("");
  expect(r.out).toContain("Recycle Bin: ");
  expect(existsSync(p)).toBe(false);
}, 60000);
