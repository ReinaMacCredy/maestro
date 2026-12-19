/**
 * Sealed files: maestro's own small envelope, built from node:crypto as Bun 1.4.0 ships it
 * (X25519, HKDF-SHA256, AES-256-GCM, SHA-256; Bun 1.4.0 has no chacha20-poly1305, so not age).
 *
 * Keys. Each machine has one X25519 pair. Written as one line of lowercase base32:
 *   maestro-pub-<32-byte public key + 4-byte check>     maestro-secret-<32-byte private key + 4-byte check>
 * where check = SHA-256(prefix + key bytes)[0..4], so a mistyped or truncated key is refused. ~/maestro/key holds
 * that private line. The line `key new` prints for an environment that keeps no file (its MAESTRO_KEY) is
 *   maestro-secret-<32-byte private key + the owner machine's 32-byte public key + 4-byte check over all 64>
 * which is how that environment knows its owner.
 *
 * A sealed file is text: a plain preamble for whoever finds it, then
 *   -----BEGIN MAESTRO SEALED FILE-----
 *   version: 1
 *   pack: <pack id>
 *   file: <its name, relative to the pack>                (attachments only)
 *   from: <sealer's public key S>
 *   to: <recipient public key R> <base64 wrap>          (one line per recipient)
 *   <blank line>
 *   <base64 body, 64 columns>
 *   -----END MAESTRO SEALED FILE-----
 *
 * Derived, per file:
 *   core  = every byte before the body with the wraps left out: the preamble, the BEGIN line, the header with each
 *           recipient line cut to "to: R", and the blank line; CRLF read as LF
 *   K     = 32 random bytes, the file key
 *   box   = nonce(12, random) || AES-256-GCM(K, nonce, plaintext, aad = core) || tag(16); the body is its base64
 * Per recipient R:
 *   W_R   = HKDF-SHA256(ikm = X25519(s, R), salt = S || R, info = "maestro seal v1 wrap", 32 bytes)
 *   wrap  = nonce(12, random) || AES-256-GCM(W_R, nonce, K, aad = A_R) || tag(16)
 *   A_R   = "maestro seal v1 wrap" || S || R || SHA-256(core) || SHA-256(box) || pack id   (fixed sizes first)
 * R opens with X25519(r, S), the same secret, rebuilds core from the file, and opens its wrap, which holds only when
 * every byte of core and box is what the sealer wrote; then the body.
 *
 * Why that holds. W_R is known to the holders of s and of r only (static-static Diffie-Hellman), so a wrap that opens
 * for R was made by S or by R, for exactly this pack id, preamble, header (every recipient's key) and body.
 * - A stranger who knows S but not s cannot make a file that R opens as coming from S.
 * - A recipient holds K but no other pair's W: it cannot move a wrap into another file (the pack id and digests
 *   differ), change this file for a co-recipient, or make a file in the owner's name.
 * - unpack takes a return only when "from" is the key of a machine the pack was sent to (the keys of its "pack"
 *   line in tracker.log, which never include the owner's own), and only for the items that pack carried. A return
 *   the owner sealed is refused although only the owner can make its wrap: the owner's open and seal of a file a
 *   recipient wrote for another pack would otherwise turn it into an accepted return for that pack. open takes a file only from this machine's key, a key
 *   in ~/maestro/recipients, or the owner key in MAESTRO_KEY, and names the sender; seal seals the return for that
 *   authenticated sender, never for a line of the readable copy.
 * - An attachment names itself in its header, so it cannot stand in for another.
 * Base64 is checked to be canonical, so no two spellings decode to the same bytes.
 *
 * Limits:
 * - Content is authenticated, layout is not: blank lines in the body, other line widths, CRLF, and whitespace
 *   after END still open, to the same bytes.
 * - No forward secrecy: the pair keys are static, so whoever later gets s or r reads every file between them.
 * - No revocation: a replaced key stays a valid sealer for the packs already logged with it.
 * - Whoever holds R's private key can make files R opens as coming from any sender (W is symmetric), so a
 *   MAESTRO_KEY line serves one environment only: the same line in two lets each forge owner packs to the other.
 * - An old outgoing pack put back where the far side reads opens there again as new work; its return is refused
 *   as already applied, but the work can be done twice.
 * - The preamble is read before any check: a changed preamble fails the wrap, but only once maestro runs. So it
 *   asks for nothing but maestro, and tells the reader to install nothing because a file says so.
 * - Two seals of one pack are both valid; unpack applies whichever comes first and refuses the other.
 * - The allow-list is the repository's tracker.log; whoever can write it can change the tracker directly anyway.
 */
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Fail, INSTALL_LINE, home } from "./store.ts";

const PUB = "maestro-pub-";
const SECRET = "maestro-secret-";
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const BEGIN = "-----BEGIN MAESTRO SEALED FILE-----";
const END = "-----END MAESTRO SEALED FILE-----";
const WRAP_INFO = "maestro seal v1 wrap";
const SPKI = Buffer.from("302a300506032b656e032100", "hex");
const PKCS8 = Buffer.from("302e020100300506032b656e04220420", "hex");

function base32(b: Buffer): string {
  let out = "";
  let bits = 0;
  let acc = 0;
  for (const byte of b) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) out += B32[(acc >>> (bits -= 5)) & 31];
  }
  return bits ? out + B32[(acc << (5 - bits)) & 31] : out;
}

function unbase32(s: string): Buffer | null {
  const out: number[] = [];
  let bits = 0;
  let acc = 0;
  for (const c of s) {
    const v = B32.indexOf(c);
    if (v < 0) return null;
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) out.push((acc >>> (bits -= 8)) & 255);
  }
  return Buffer.from(out);
}

const check = (prefix: string, raw: Buffer) => createHash("sha256").update(prefix).update(raw).digest().subarray(0, 4);
const keyText = (prefix: string, raw: Buffer) => prefix + base32(Buffer.concat([raw, check(prefix, raw)]));

/** The key bytes of a key line (32, or 64 for a private key that carries its owner's), or a Fail that never repeats the line, since it may be a private key. */
function parseKey(text: string, want: "public" | "private", what: string, fix: string, code = 2, withOwner = false): Buffer {
  const t = text.trim().toLowerCase();
  const prefix = want === "public" ? PUB : SECRET;
  if (!t.startsWith(prefix)) {
    const other = want === "public" ? t.startsWith(SECRET) : t.startsWith(PUB);
    throw new Fail(other ? `${what} is a ${want === "public" ? "private" : "public"} key, not a ${want} one` : `${what} is not a maestro ${want} key: it does not start with ${prefix}`, fix, code);
  }
  const raw = unbase32(t.slice(prefix.length));
  if (want === "private" && !withOwner && raw?.length === 68 && keyText(prefix, raw.subarray(0, 64)) === t && raw.subarray(64).equals(check(prefix, raw.subarray(0, 64))))
    throw new Fail(`${what} holds the MAESTRO_KEY line of an environment, made by maestro key new`, `that line belongs in that environment's MAESTRO_KEY, not in ${what}; move it away and run maestro key to make this machine's own pair`, code);
  const n = raw?.length === 68 && withOwner ? 64 : 32;
  if (!raw || raw.length !== n + 4 || keyText(prefix, raw.subarray(0, n)) !== t || !raw.subarray(n).equals(check(prefix, raw.subarray(0, n))))
    throw new Fail(`${what} is mistyped or cut short: its checksum does not match`, fix, code);
  return raw.subarray(0, n);
}

export const parsePublic = (text: string, what: string, fix: string, code = 2) => keyText(PUB, parseKey(text, "public", what, fix, code));

const pubObject = (raw: Buffer) => createPublicKey({ key: Buffer.concat([SPKI, raw]), format: "der", type: "spki" });
const rawPub = (k: KeyObject) => (k.export({ format: "der", type: "spki" }) as Buffer).subarray(SPKI.length);
const rawPriv = (k: KeyObject) => (k.export({ format: "der", type: "pkcs8" }) as Buffer).subarray(PKCS8.length);

/** owner: the owner machine's public key that a MAESTRO_KEY line carries. */
export type Me = { priv: KeyObject; pub: string; from: string; owner?: string };

function meFrom(raw: Buffer, from: string): Me {
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8, raw.subarray(0, 32)]), format: "der", type: "pkcs8" });
  return { priv, pub: keyText(PUB, rawPub(createPublicKey(priv))), from, ...(raw.length === 64 ? { owner: keyText(PUB, raw.subarray(32)) } : {}) };
}

export const keyFile = () => join(home(), "maestro", "key");
export const recipientsFile = () => join(home(), "maestro", "recipients");

export const NO_KEY = "the owner runs `maestro key new <name>` on their machine, stores the line it prints as the secret MAESTRO_KEY of this environment, and packs again with --to <name>";

/** This machine's key: MAESTRO_KEY when set (no file is read or written), else ~/maestro/key, made here when create is set. */
export function thisMachine(create: boolean): Me {
  const env = process.env.MAESTRO_KEY;
  if (env?.trim()) return meFrom(parseKey(env, "private", "MAESTRO_KEY", "set MAESTRO_KEY to the whole line `maestro key new` printed", 2, true), "MAESTRO_KEY");
  const file = keyFile();
  if (existsSync(file)) return meFrom(parseKey(readFileSync(file, "utf8"), "private", file, `${file} was changed; restore it from a backup, or move it away and run maestro key to make a new pair`), file);
  if (!create) throw new Fail(`this machine has no maestro key: MAESTRO_KEY is not set and ${file} does not exist`, NO_KEY);
  const { privateKey } = generateKeyPairSync("x25519");
  mkdirSync(join(home(), "maestro"), { recursive: true });
  writeFileSync(file, keyText(SECRET, rawPriv(privateKey)) + "\n", { mode: 0o600, flag: "wx" });
  return meFrom(rawPriv(privateKey), file);
}

export type Recipient = { name: string; key: string };

export function recipients(): Recipient[] {
  const file = recipientsFile();
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i) => {
      const [name, key, extra] = l.split(/\s+/);
      if (!name || !key || extra) throw new Fail(`${file}:${i + 1} is not "<name> <public key>"`, `fix that line of ${file}`);
      return { name, key: parsePublic(key, `the key of ${name} in ${file}`, `fix that line of ${file}, or run maestro key add ${name} <public key> again`) };
    });
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function checkName(name: string): void {
  if (!NAME.test(name)) throw new Fail(`"${name}" is not a recipient name`, "use letters, digits, ., _ and -, as in maestro key add cloud <public key>", 2);
}

function record(name: string, key: string): string {
  checkName(name);
  const list = recipients();
  const had = list.find((r) => r.name === name);
  const next = had ? list.map((r) => (r.name === name ? { name, key } : r)) : [...list, { name, key }];
  mkdirSync(join(home(), "maestro"), { recursive: true });
  writeFileSync(recipientsFile(), next.map((r) => `${r.name} ${r.key}\n`).join(""));
  return `${had ? (had.key === key ? "already known" : "replaced") : "added"}: ${name} ${key}`;
}

export function cmdKey(p: string[]): string {
  const [sub, name, key] = p;
  if (sub === undefined) {
    const me = thisMachine(true);
    const list = recipients();
    return [
      `this machine: ${me.pub}${me.from === "MAESTRO_KEY" ? " (from MAESTRO_KEY)" : ""}`,
      ...(me.from !== "MAESTRO_KEY" ? [] : [me.owner ? `owner: ${me.owner}, the only sender open trusts here` : "owner: none, so open refuses every file; MAESTRO_KEY must be the whole line maestro key new prints"]),
      list.length ? "recipients:" : "recipients: none; maestro key add <name> <public key> adds one",
      ...list.map((r) => `  ${r.name} ${r.key}`),
    ].join("\n");
  }
  if (sub === "add" && name && key && p.length === 3) return record(name, parsePublic(key, "that key", `give the public key that maestro key prints on the other machine: maestro key add ${name} maestro-pub-...`));
  if (sub === "new" && name && p.length === 2) {
    if (process.env.MAESTRO_KEY?.trim())
      throw new Fail("maestro key new runs on the owner's machine, and MAESTRO_KEY is set here: the new line would name that key as its owner", "unset MAESTRO_KEY in this shell and run maestro key new again", 2);
    checkName(name);
    const owner = parseKey(thisMachine(true).pub, "public", "", "");
    const { privateKey, publicKey } = generateKeyPairSync("x25519");
    const added = record(name, keyText(PUB, rawPub(publicKey)));
    return [added, keyText(SECRET, Buffer.concat([rawPriv(privateKey), owner])), `Store the line above as the secret MAESTRO_KEY of the environment ${name} and of no other, and install maestro in its setup (${INSTALL_LINE}): maestro keeps no copy of the line and does not show it again.`].join("\n");
  }
  throw new Fail("key takes nothing, add <name> <public key>, or new <name>", "maestro key | maestro key add <name> <public key> | maestro key new <name>", 2);
}

const noOwner = (what: string) =>
  new Fail(
    `${what}: MAESTRO_KEY holds this environment's key but not its owner's`,
    "the owner runs `maestro key new <name>` on their machine and stores the whole line it prints as MAESTRO_KEY; a key copied from ~/maestro/key does not carry the owner",
  );

/** The owner key a MAESTRO_KEY line carries, or a Fail saying how to make a line that carries it. */
export function ownerKey(me: Me): string {
  if (!me.owner) throw noOwner("seal cannot tell whom to seal the return for");
  return me.owner;
}

/** Who sealed a file, as this machine names that key; a Fail when it does not know the key. */
export function senderOf(me: Me, from: string, label: string): string {
  if (me.from === "MAESTRO_KEY") {
    if (!me.owner) throw noOwner(`${label} was sealed by ${from}, and maestro cannot tell whether that is the owner`);
    if (from === me.owner) return "the owner, from MAESTRO_KEY";
    if (from === me.pub) return "this machine";
    throw new Fail(`${label} was sealed by ${from}, not by the owner's key in MAESTRO_KEY (${me.owner})`, "it did not come from the owner's machine: do not act on it, and ask the owner for the pack again");
  }
  if (from === me.pub) return "this machine";
  const known = recipients().find((r) => r.key === from);
  if (known) return known.name;
  throw new Fail(
    `${label} was sealed by ${from}, which is neither this machine's key nor a recipient in ${recipientsFile()}`,
    `if you know that machine and trust it, run maestro key add <name> ${from} and open it again; nothing was written`,
  );
}

function wrapKey(me: Me, other: Buffer, meIsSender: boolean): Buffer {
  const unusable = new Fail("a key in the sealed file is not a usable public key", "the file was made by hand or damaged; ask for it again");
  let secret: Buffer;
  try {
    secret = diffieHellman({ privateKey: me.priv, publicKey: pubObject(other) });
  } catch {
    throw unusable;
  }
  if (secret.every((b) => b === 0)) throw unusable;
  const mine = parseKey(me.pub, "public", "", "");
  const salt = meIsSender ? Buffer.concat([mine, other]) : Buffer.concat([other, mine]);
  return Buffer.from(hkdfSync("sha256", secret, salt, WRAP_INFO, 32));
}

function gcm(key: Buffer, data: Buffer, aad: Buffer): Buffer {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(aad);
  return Buffer.concat([nonce, c.update(data), c.final(), c.getAuthTag()]);
}

function ungcm(key: Buffer, box: Buffer, aad: Buffer): Buffer | null {
  if (box.length < 28) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key, box.subarray(0, 12));
    d.setAAD(aad);
    d.setAuthTag(box.subarray(-16));
    return Buffer.concat([d.update(box.subarray(12, -16)), d.final()]);
  } catch {
    return null;
  }
}

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest();

/** What a wrap authenticates besides K: both keys, the whole file but the wraps (core, then body), and the pack id; fixed-size parts first. */
const wrapAad = (S: Buffer, R: Buffer, core: string, box: Buffer, pack: string) => Buffer.concat([Buffer.from(WRAP_INFO), S, R, sha256(core), sha256(box), Buffer.from(pack)]);

/** The sealed text of data, readable by each key in to (public key lines); file names an attachment, relative to its pack. */
export function seal(data: Buffer, preamble: string, pack: string, me: Me, to: string[], file?: string): string {
  const K = randomBytes(32);
  const keys = [...new Set(to)];
  const head = (wraps: string[]) =>
    `${preamble.replace(/\r\n/g, "\n").trimEnd()}\n\n${[BEGIN, "version: 1", `pack: ${pack}`, ...(file === undefined ? [] : [`file: ${file}`]), `from: ${me.pub}`, ...keys.map((k, i) => `to: ${k}${wraps[i] ?? ""}`)].join("\n")}\n\n`;
  const core = head([]);
  const box = gcm(K, data, Buffer.from(core));
  const S = parseKey(me.pub, "public", "", "");
  const wraps = keys.map((k) => {
    const R = parseKey(k, "public", "", "");
    return " " + gcm(wrapKey(me, R, true), K, wrapAad(S, R, core, box, pack)).toString("base64");
  });
  return head(wraps) + box.toString("base64").match(/.{1,64}/g)!.join("\n") + "\n" + END + "\n";
}

export type Opened = { pack: string; file?: string; from: string; to: string[]; data: Buffer };

const canonical = (b64: string): Buffer | null => {
  const b = Buffer.from(b64, "base64");
  return b.toString("base64") === b64 ? b : null;
};

export const isSealed = (text: string) => text.replace(/\r\n/g, "\n").includes(`\n${BEGIN}\n`);

/** Opens a sealed text with this machine's key; label names it in every refusal. */
export function unseal(raw: string, me: Me, label: string): Opened {
  const text = raw.replace(/\r\n/g, "\n");
  const damaged = (why: string) => new Fail(`${label} ${why}`, "it was changed after it was sealed, or damaged on the way; nothing was read from it");
  const at = text.indexOf(`\n${BEGIN}\n`);
  if (at < 0) throw new Fail(`${label} is not a sealed maestro file`, "maestro open takes the .md.enc that maestro pack --to wrote");
  const blank = text.indexOf("\n\n", at + 1);
  if (blank < 0) throw damaged("has no end to its header");
  const fields = text.slice(at + 1 + BEGIN.length + 1, blank).split("\n");
  const one = (k: string) => {
    const v = fields.filter((f) => f.startsWith(`${k}: `)).map((f) => f.slice(k.length + 2));
    if (v.length !== 1) throw damaged(`has ${v.length} "${k}" lines in its header`);
    return v[0]!;
  };
  if (fields.some((f) => !/^(version|pack|file|from|to): /.test(f))) throw damaged("has a header line maestro does not know");
  if (one("version") !== "1") throw new Fail(`${label} is sealed in a format this maestro does not read`, "update maestro: run the install line again");
  const pack = one("pack");
  const file = fields.some((f) => f.startsWith("file: ")) ? one("file") : undefined;
  const from = parsePublic(one("from"), `the sender key of ${label}`, "it was changed after it was sealed, or damaged on the way; nothing was read from it", 1);
  const to = fields.filter((f) => f.startsWith("to: ")).map((f) => f.slice(4).split(" "));
  if (!to.length || to.some((t) => t.length !== 2)) throw damaged("has a broken recipient line");
  const mine = to.find((t) => t[0] === me.pub);
  if (!mine)
    throw new Fail(
      `${label} is not sealed for this machine: its key ${me.pub} (${me.from}) is not among ${to.map((t) => t[0]).join(", ")}`,
      `the owner runs maestro key add <name> ${me.pub} on their machine and packs again with --to <name>`,
    );
  const lines = text.slice(blank + 2).split("\n");
  const end = lines.indexOf(END);
  if (end < 0 || lines.slice(end + 1).some((l) => l.trim())) throw damaged("has no END line, or text after it");
  const box = canonical(lines.slice(0, end).join(""));
  if (!box) throw damaged("fails its integrity check");
  const core = text.slice(0, at + 1) + [BEGIN, ...fields.map((f) => (f.startsWith("to: ") ? f.slice(0, f.lastIndexOf(" ")) : f))].join("\n") + "\n\n";
  const S = parseKey(from, "public", "", "");
  const wrap = canonical(mine[1]!);
  const K = wrap && ungcm(wrapKey(me, S, false), wrap, wrapAad(S, parseKey(me.pub, "public", "", ""), core, box, pack));
  if (!K) throw damaged("was not sealed by the key it names as its sender, or was changed after it was sealed");
  const data = ungcm(K, box, Buffer.from(core));
  if (!data) throw damaged("fails its integrity check");
  return { pack, ...(file === undefined ? {} : { file }), from, to: to.map((t) => t[0]!), data };
}
