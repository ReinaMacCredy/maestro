import { test, expect } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fixture, git, idOf, initRepo, logLines, ok, read, run, type Run, trashOf } from "./helpers.ts";

const RETURN_FENCE = "## Return\n\n```jsonl\n```\n";
const INSTALL = "curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh";

function fillReturn(path: string, lines: unknown[]): void {
  const text = read(path);
  expect(text.endsWith(RETURN_FENCE)).toBe(true);
  writeFileSync(path, text.slice(0, -4) + lines.map((l) => JSON.stringify(l) + "\n").join("") + "```\n");
}

function tracker(repo: string, home: string): string {
  ok(run(["new", "tracker", "Port the parser", "--topic", "rb", "--goal", "one parser"], repo, home));
  ok(run(["item", "add", "tokenizer", "--topic", "rb"], repo, home));
  ok(run(["item", "add", "error messages", "--topic", "rb"], repo, home));
  ok(run(["item", "note", "1", "staging db is postgres://app:hunter2@db.internal/app", "--topic", "rb"], repo, home));
  return join(repo, ".maestro", "topic", "rb");
}

/** Every file under dir, as path and bytes. */
function files(dir: string): [string, Buffer][] {
  const out: [string, Buffer][] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push([p, readFileSync(p)]);
    }
  };
  walk(dir);
  return out;
}

/** A Mac with a recipient "cloud" and the cloud's private key, as maestro key new printed it. */
function machines() {
  const f = fixture();
  const cloudHome = join(f.root, "cloud-home");
  mkdirSync(cloudHome);
  const made = run(["key", "new", "cloud"], f.repo, f.home);
  expect(made.code).toBe(0);
  const lines = made.out.trim().split("\n");
  expect(lines).toHaveLength(3);
  const secret = lines[1]!;
  expect(secret).toMatch(/^maestro-secret-[a-z2-7]+$/);
  expect(lines[2]).toContain("MAESTRO_KEY");
  const cloud = (args: string[], cwd: string, env: Record<string, string> = {}): Run => run(args, cwd, cloudHome, { MAESTRO_KEY: secret, ...env });
  return { ...f, cloudHome, secret, cloud, outputs: [made] as Run[] };
}

/** The private keys appear only in ~/maestro/key and in the one line of key new. */
function expectNoLeak(root: string, secrets: string[], outputs: Run[], keyFiles: string[]): void {
  for (const [p, bytes] of files(root)) {
    if (keyFiles.includes(p)) continue;
    for (const s of secrets) if (bytes.includes(s)) throw new Error(`private key found in ${p}`);
  }
  outputs.forEach((r, i) => {
    for (const s of secrets) if (i > 0 && (r.out + r.err).includes(s)) throw new Error(`private key in output ${i}: ${r.out}${r.err}`);
  });
}

test("key: one pair per machine in ~/maestro/key, recipients by name, and keys that refuse a typo without echoing them", () => {
  const { home, repo } = fixture();
  const first = ok(run(["key"], repo, home));
  expect(first).toMatch(/^this machine: maestro-pub-[a-z2-7]+\nrecipients: none/);
  const keyFile = join(home, "maestro", "key");
  expect(read(keyFile)).toMatch(/^maestro-secret-[a-z2-7]+\n$/);
  if (process.platform !== "win32") expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  expect(ok(run(["key"], repo, home)).split("\n")[0]).toBe(first.split("\n")[0]!);

  const made = ok(run(["key", "new", "cloud"], repo, home)).split("\n");
  const cloudPub = made[0]!.split(" ").at(-1)!;
  const secret = made[1]!;
  expect(read(join(home, "maestro", "recipients"))).toBe(`cloud ${cloudPub}\n`);
  expect(ok(run(["key"], repo, home))).toContain(`  cloud ${cloudPub}`);
  expect(ok(run(["key"], repo, home, { MAESTRO_KEY: secret })).split("\n")[0]).toBe(`this machine: ${cloudPub} (from MAESTRO_KEY)`);

  const typo = cloudPub.slice(0, -3) + (cloudPub.endsWith("a") ? "b" : "a") + cloudPub.slice(-2);
  const cut = cloudPub.slice(0, -4);
  for (const bad of [typo, cut]) {
    const r = run(["key", "add", "pc", bad], repo, home);
    expect(r.code).toBe(2);
    expect(r.err).toContain("mistyped or cut short");
  }
  const priv = run(["key", "add", "pc", secret], repo, home);
  expect(priv.code).toBe(2);
  expect(priv.err).toContain("private key");
  expect(priv.err).not.toContain(secret);
  const env = run(["key"], repo, home, { MAESTRO_KEY: secret.slice(0, -2) });
  expect(env.code).toBe(2);
  expect(env.err).toContain("MAESTRO_KEY");
  expect(env.err).not.toContain(secret.slice(0, -2));
  expect(read(join(home, "maestro", "recipients"))).toBe(`cloud ${cloudPub}\n`);
  ok(run(["key", "add", "pc", cloudPub], repo, home));
  expect(read(join(home, "maestro", "recipients"))).toBe(`cloud ${cloudPub}\npc ${cloudPub}\n`);
  const shown = [first, "", ...[typo, cut].map((k) => run(["key", "add", "x", k], repo, home)).map((r) => r.out + r.err), priv.out + priv.err, env.out + env.err, ok(run(["key"], repo, home))];
  for (const s of [secret, read(keyFile).trim()]) for (const o of shown) expect(o).not.toContain(s);
  expectNoLeak(dirname(home), [secret, read(keyFile).trim()], [], [keyFile]);
});

test("every pack warns on stderr where its text looks like a secret or personal data, by kind and place, never the value, and still packs", () => {
  const { home, repo } = fixture();
  ok(run(["new", "tracker", "Ship it", "--topic", "s", "--goal", "mail ops@example.com when done"], repo, home));
  ok(run(["rule", "db_password = swordfish", "--topic", "s"], repo, home));
  ok(run(["item", "add", "rotate ghp_abcdefghijklmnopqrstuvwxyz0123", "--topic", "s"], repo, home));
  ok(run(["item", "add", "clean item", "--topic", "s"], repo, home));
  const note = ok(run(["new", "report", "deploy notes", "--topic", "s", "--for", "2"], repo, home));
  writeFileSync(note, read(note) + "\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaA\n");
  const r = run(["pack", "s"], repo, home);
  expect(r.code).toBe(0);
  const lines = r.err.trim().split("\n");
  expect(lines).toEqual([
    "maestro: warning: goal 1 looks like it holds an email address; the pack carries it as written",
    "maestro: warning: rule R1 looks like it holds a password or token assignment; the pack carries it as written",
    "maestro: warning: item 1, its title looks like it holds a token; the pack carries it as written",
    `maestro: warning: artifact ${idOf(note)} looks like it holds a private key; the pack carries it as written`,
  ]);
  for (const v of ["ops@example.com", "swordfish", "ghp_abc", "b3BlbnNzaA"]) expect(r.err).not.toContain(v);
});

test("a pack sealed --to cloud goes there and back by file: the cloud opens and seals with only MAESTRO_KEY, home unpacks", () => {
  const m = machines();
  const dir = tracker(m.repo, m.home);
  const packed = run(["pack", "rb", "--to", "cloud"], m.repo, m.home);
  m.outputs.push(packed);
  expect(packed.code).toBe(0);
  const enc = packed.out.trim();
  expect(enc.endsWith(".md.enc")).toBe(true);
  expect(packed.err).toContain("item 1, note 1 looks like it holds a URL with credentials");
  expect(packed.err).not.toContain("hunter2");
  const plain = enc.slice(0, -4);
  const id = idOf(plain);
  expect(read(plain)).toContain("tokenizer");
  const sealed = read(enc);
  for (const s of ["tokenizer", "hunter2", "Port the parser"]) expect(sealed).not.toContain(s);
  for (const s of [INSTALL, "bun", "MAESTRO_KEY", "~/maestro/key", "maestro key new <name>", `maestro open ${basename(enc)}`, "maestro seal", "Send"]) expect(sealed).toContain(s);
  expect(logLines(join(dir, "tracker.log")).at(-1)).toMatchObject({ op: "pack.sealed", id, to: ["cloud"] });

  const away = initRepo(join(m.root, "cloud"));
  const there = join(away, basename(enc));
  copyFileSync(enc, there);
  const opened = m.cloud(["open", there], away);
  m.outputs.push(opened);
  const open = ok(opened);
  expect(open).toBe(there.replace(/\.md\.enc$/, ".open.md"));
  expect(read(open)).toBe(read(plain));
  expect(read(open)).toContain("maestro seal");
  expect(existsSync(join(m.cloudHome, "maestro"))).toBe(false);
  fillReturn(open, [
    { op: "item.note", n: 2, text: "messages now name the line" },
    { op: "artifact.new", kind: "investigation", title: "trace", for: 2, file: "trace.txt" },
  ]);
  writeFileSync(join(away, "trace.txt"), "frame 3");
  const sealedBack = m.cloud(["seal", open], away);
  m.outputs.push(sealedBack);
  expect(ok(sealedBack).split("\n")).toEqual([there, join(away, "trace.txt.enc")]);
  expect(existsSync(open)).toBe(false);
  expect(read(there)).not.toContain("messages now name the line");
  expect(read(there)).toContain("maestro unpack");
  expect(existsSync(join(m.cloudHome, "maestro"))).toBe(false);

  const back = join(m.root, "back");
  mkdirSync(back);
  copyFileSync(there, join(back, basename(there)));
  copyFileSync(join(away, "trace.txt.enc"), join(back, "trace.txt.enc"));
  const unpacked = run(["unpack", join(back, basename(there))], m.repo, m.home);
  m.outputs.push(unpacked);
  expect(ok(unpacked)).toContain(`unpacked ${id} into rb: 2 lines`);
  expect(read(join(dir, "tracker.md"))).toContain("note: messages now name the line");
  const art = logLines(join(dir, "tracker.log")).find((l) => l.op === "artifact.new" && l.via === id)!;
  const artPath = ok(run(["show", String(art.id)], m.repo, m.home)).match(/^path: (.+)$/m)![1]!;
  expect(read(join(artPath, "trace.txt"))).toBe("frame 3");
  expect(existsSync(plain)).toBe(false);
  expect(existsSync(enc)).toBe(false);
  expect(readdirSync(trashOf(m.home))).toContain(basename(enc));

  expectNoLeak(m.root, [m.secret, read(join(m.home, "maestro", "key")).trim()], m.outputs, [join(m.home, "maestro", "key")]);
}, 60000);

test("pack --branch needs --to or --plain; sealed, it commits only the .md.enc, the opened copy stays ignored, and unpack --branch takes the sealed return", () => {
  const m = machines();
  const bare = join(m.root, "remote.git");
  git(m.root, "init", "-q", "--bare", "-b", "main", bare);
  git(m.repo, "remote", "add", "origin", bare);
  git(m.repo, "push", "-q", "-u", "origin", "main");
  const dir = tracker(m.repo, m.home);

  const bare2 = run(["pack", "rb", "--branch"], m.repo, m.home);
  expect(bare2.code).toBe(2);
  expect(bare2.err).toContain("readable");
  expect(bare2.err).toContain("--plain");
  expect(run(["pack", "rb", "--to", "cloud", "--plain"], m.repo, m.home).code).toBe(2);
  expect(run(["pack", "rb", "--to", "nobody"], m.repo, m.home).err).toContain("maestro key add nobody");

  const r = run(["pack", "rb", "--branch", "--to", "cloud"], m.repo, m.home);
  m.outputs.push(r);
  expect(r.code).toBe(0);
  const id = idOf(r.out.trim().slice(0, -4));
  const rel = `.maestro-pack/${id}.md.enc`;
  expect(git(m.repo, "show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual([".maestro-pack/.gitignore", rel]);
  expect(git(m.repo, "show", "HEAD")).not.toContain("tokenizer");
  expect(read(join(m.repo, ".maestro-pack", ".gitignore"))).toBe("*.open.md\n");
  expect(read(join(m.repo, rel))).toContain(`maestro open ${rel}`);
  git(m.repo, "push", "-q", "origin", "main");

  const clone = join(m.root, "clone");
  git(m.root, "clone", "-q", bare, clone);
  const open = ok(m.cloud(["open", rel], clone));
  expect(open).toBe(join(clone, ".maestro-pack", `${id}.open.md`));
  expect(git(clone, "status", "--porcelain")).toBe("");
  fillReturn(open, [
    { op: "item.note", n: 1, text: "tokenizer done on the cloud" },
    { op: "artifact.new", kind: "investigation", title: "cloud log", for: 1, file: "cloud.log" },
  ]);
  writeFileSync(join(clone, ".maestro-pack", "cloud.log"), "parsed 12 files");
  ok(m.cloud(["seal", open], clone));
  git(clone, "add", ".");
  expect(git(clone, "diff", "--cached", "--name-only").split("\n").sort()).toEqual([".maestro-pack/.gitignore", rel, ".maestro-pack/cloud.log.enc"].sort());
  expect(read(join(clone, ".maestro-pack", ".gitignore"))).toBe("*.open.md\n/cloud.log\n");
  git(clone, "commit", "-q", "-m", "return");
  git(clone, "push", "-q", "origin", "main");
  expect(git(clone, "show", "HEAD")).not.toContain("tokenizer done");
  expect(git(clone, "show", "HEAD")).not.toContain("parsed 12 files");

  git(m.repo, "fetch", "-q", "origin");
  const u = run(["unpack", "--branch", "origin/main"], m.repo, m.home);
  m.outputs.push(u);
  expect(ok(u)).toContain(`removed ${rel}`);
  expect(read(join(dir, "tracker.md"))).toContain("note: tokenizer done on the cloud");
  const art = logLines(join(dir, "tracker.log")).find((l) => l.op === "artifact.new" && l.via === id)!;
  const artPath = ok(run(["show", String(art.id)], m.repo, m.home)).match(/^path: (.+)$/m)![1]!;
  expect(read(join(artPath, "cloud.log"))).toBe("parsed 12 files");
  expect(git(m.repo, "show", "--name-status", "--format=", "HEAD")).toBe(`D\t${rel}`);
  expectNoLeak(m.root, [m.secret], m.outputs, [join(m.home, "maestro", "key")]);
}, 60000);

test("refused: a changed byte, a machine the pack was not sealed for, a return sealed by a stranger, a plain return for a sealed pack", () => {
  const m = machines();
  const dir = tracker(m.repo, m.home);
  const enc = ok(run(["pack", "rb", "--to", "cloud"], m.repo, m.home));
  const id = idOf(enc.slice(0, -4));
  const away = initRepo(join(m.root, "cloud"));
  const original = read(enc);

  const tampered = join(away, "t.md.enc");
  const swap = (c: string) => (c === "a" ? "b" : c === "A" ? "B" : /[a-z]/.test(c) ? "a" : "A");
  const flip = (text: string, at: number) => text.slice(0, at) + swap(text[at]!) + text.slice(at + 1);
  const lines = original.split("\n");
  const bodyAt = original.indexOf("\n\n", original.indexOf("-----BEGIN")) + 2 + 10;
  const fromAt = original.indexOf("from: maestro-pub-") + 25;
  const toAt = original.indexOf("to: maestro-pub-") + 30;
  const wrapAt = original.indexOf(" ", toAt) + 10;
  const preambleAt = original.indexOf("encrypted");
  for (const at of [bodyAt, fromAt, toAt, wrapAt, preambleAt, original.indexOf("pack: ") + 8]) {
    writeFileSync(tampered, flip(original, at));
    const r = m.cloud(["open", tampered], away);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/changed after it was sealed|not sealed for this machine/);
    expect(existsSync(join(away, "t.open.md"))).toBe(false);
  }
  expect(lines.length).toBeGreaterThan(25);

  const strangerHome = join(m.root, "stranger-home");
  mkdirSync(strangerHome);
  const strangerKey = ok(run(["key"], m.repo, strangerHome)).split("\n")[0]!.split(" ")[2]!;
  const strangerSecret = read(join(strangerHome, "maestro", "key")).trim();
  const there = join(away, basename(enc));
  copyFileSync(enc, there);
  const notMine = run(["open", there], away, strangerHome);
  expect(notMine.code).toBe(1);
  expect(notMine.err).toContain("not sealed for this machine");
  expect(notMine.err).toContain(strangerKey);
  const noKey = run(["open", there], away, join(m.root, "cloud"));
  expect(noKey.code).toBe(1);
  expect(noKey.err).toContain("no maestro key");
  expect(noKey.err).toContain("maestro key new <name>");

  // the stranger knows the text and the sender's public key, but holds neither private key
  const open = ok(m.cloud(["open", there], away));
  const known = read(open);
  fillReturn(open, [{ op: "item.state", n: 1, state: "dropped" }]);
  const forged = join(m.root, "forged");
  mkdirSync(forged);
  const forgedOpen = join(forged, basename(open));
  writeFileSync(forgedOpen, read(open));
  ok(run(["seal", forgedOpen], forged, strangerHome));
  const before = read(join(dir, "tracker.log"));
  const refused = run(["unpack", forgedOpen.replace(/\.open\.md$/, ".md.enc")], m.repo, m.home);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(`sealed by ${strangerKey}, which pack ${id} was not sealed for`);
  // naming a key the pack was sealed for does not help: the wrap for home was made with the stranger's private key
  const cloudKey = known.match(/^Sealed by \S+ for cloud (\S+)\.$/m)![1]!;
  const forgedEnc = forgedOpen.replace(/\.open\.md$/, ".md.enc");
  writeFileSync(forgedEnc, read(forgedEnc).replace(`from: ${strangerKey}`, `from: ${cloudKey}`));
  const claimed = run(["unpack", forgedEnc], m.repo, m.home);
  expect(claimed.code).toBe(1);
  expect(claimed.err).toContain("was not sealed by the key it names as its sender");

  const plainReturn = join(forged, "plain.md");
  writeFileSync(plainReturn, known);
  fillReturn(plainReturn, [{ op: "item.state", n: 1, state: "dropped" }]);
  const plainRefused = run(["unpack", plainReturn], m.repo, m.home);
  expect(plainRefused.code).toBe(1);
  expect(plainRefused.err).toContain(`pack ${id} left sealed`);

  ok(m.cloud(["seal", open], away));
  writeFileSync(there, flip(read(there), read(there).indexOf("\n\n", read(there).indexOf("-----BEGIN")) + 20));
  expect(run(["unpack", there], m.repo, m.home).code).toBe(1);
  expect(read(join(dir, "tracker.log"))).toBe(before);
  expect(read(join(dir, "tracker.md"))).toMatch(/#1 open/);
  expect(strangerSecret).toMatch(/^maestro-secret-/);
  const keyFiles = [join(m.home, "maestro", "key"), join(strangerHome, "maestro", "key")];
  expectNoLeak(m.root, [m.secret, strangerSecret, read(keyFiles[0]!).trim()], [m.outputs[0]!, notMine, noKey, refused, plainRefused, claimed], keyFiles);
}, 60000);
