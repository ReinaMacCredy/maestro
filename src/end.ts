import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { Fail, RESERVED, ensureTopic, findArtifact, freeName, moveToTrash, newId, ownerName, scanTopic, sizeOf, storeForTopic, titleOf, today, topicDir, writeArtifact, type Artifact, type Store } from "./store.ts";
import { adopt, inside } from "./new.ts";
import { head } from "./items.ts";
import { hasTracker, readLog, replay, update, type Body } from "./tracker.ts";

/** The topic's own log, else the store's catch-all: common in a repository, machine in the home store. */
function logTopic(store: Store, topic: string): string {
  if (hasTracker(store, topic) || RESERVED.includes(topic)) return topic;
  return store.owner ? "common" : "machine";
}

function log(store: Store, topic: string, by: string, body: Body): void {
  update(store, logTopic(store, topic), by, () => [body]);
}

function keepAsRef(store: Store, src: string, destTopic: string, serves: string): string {
  const id = newId(store);
  const text = src.endsWith(".md") || src.endsWith(".txt") ? readFileSync(src, "utf8") : "";
  const title = titleOf(text) || basename(src);
  adopt(src, ensureTopic(store, destTopic), { id, kind: "ref", life: "living", reader: "all", serves, status: "open", created: today(), owner: ownerName(), refreshed: today() }, title);
  return id;
}

function resolveKeep(raw: string, within: string, cwd: string): string {
  const candidates = isAbsolute(raw) ? [raw] : [join(within, raw), resolve(cwd, raw)];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Fail(`${raw} does not exist`, `give --keep a path inside ${within}`);
  return realpathSync(found);
}

export function cmdDone(store: Store, id: string, keep: string[], nothing: boolean, by: string, cwd: string, said?: string): string {
  const a = findArtifact(store, id);
  if (a.fields.life !== "ephemeral")
    throw new Fail(`${id} is living; done ends ephemeral artifacts`, `a living artifact goes when its topic closes: maestro done ${a.topic} --close --nothing`);
  if (!keep.length && !nothing) throw new Fail(`say what to keep from ${id}`, `maestro done ${id} --keep <file>... or maestro done ${id} --nothing`);
  const owner = ownerName();
  if (a.fields.reader?.toLowerCase() === owner.toLowerCase() && !said?.trim())
    throw new Fail(`ask ${owner} first`, `maestro done ${id} --nothing --said "<their words>"`);
  const promote = `maestro promote ${id} keeps the whole artifact as a living one`;
  const sources = keep.map((k) => {
    const p = resolveKeep(k, a.folder ? a.root : dirname(a.root), cwd);
    const root = realpathSync(a.root);
    if (!a.folder || p === root || p === join(root, "index.md")) throw new Fail(`--keep ${k} would keep the whole of ${id}`, promote);
    if (!inside(p, root)) throw new Fail(`${k} is not inside ${id}`, `maestro done ${id} --keep <a file inside ${a.root}>`);
    return p;
  });
  const size = sizeOf(a.root);
  const kept = sources.map((p) => keepAsRef(store, p, a.topic, a.fields.serves ?? a.topic));
  log(store, a.topic, by, { op: "artifact.done", id, kind: a.fields.kind, title: a.title, topic: a.topic, files: size.files, bytes: size.bytes, commit: head(store.checkout), kept, said });
  return [moveToTrash(a.root), ...kept].join("\n");
}

export function cmdClose(base: Store, topic: string, keep: string[], nothing: boolean, by: string, cwd: string): string {
  const store = storeForTopic(base, topic);
  const dir = topicDir(store, topic);
  if (!existsSync(dir)) throw new Fail(`no topic ${topic} in ${store.dir}`, "maestro show");
  if (!keep.length && !nothing) throw new Fail(`say what to keep from ${topic}`, `maestro done ${topic} --close --keep <file>... or --nothing`);
  const tracker = replay(topic, readLog(dir));
  const active = [...(tracker?.items.values() ?? [])].filter((it) => it.state !== "done" && it.state !== "dropped");
  if (active.length)
    throw new Fail(`topic ${topic} has ${active.length} unfinished items: ${active.slice(0, 5).map((it) => `#${it.n} ${it.state} ${it.title}`).join(", ")}`,
      `maestro item state <n> done --statement "<what shows it is done>" --topic ${topic} or maestro item state <n> dropped --topic ${topic}`);
  const waiting = scanTopic(store, topic).artifacts.filter((a) => a.fields.life === "ephemeral");
  if (waiting.length)
    throw new Fail(`topic ${topic} still has live ephemeral artifacts: ${waiting.map((a) => `${a.id} ${a.title}`).join(", ")}`, `maestro done <id> --nothing for each once read, then close again`);
  const real = realpathSync(dir);
  const sources = keep.map((k) => {
    const p = resolveKeep(k, dir, cwd);
    if (!inside(p, real)) throw new Fail(`${k} is not inside topic ${topic}`, `maestro done ${topic} --close --keep <a file inside ${dir}>`);
    return p;
  });
  const catchAll = store.owner ? "common" : "machine";
  if (topic === catchAll && sources.length) throw new Fail(`kept files have nowhere to go when ${topic} closes`, `maestro done ${topic} --close --nothing`);
  const kept = sources.map((p) => keepAsRef(store, p, catchAll, topic));
  const out: string[] = [];
  if (hasTracker(store, topic)) {
    update(store, topic, by, () => [{ op: "close", kept }]);
    const old = join(store.dir, "old");
    mkdirSync(old, { recursive: true });
    const dest = freeName(old, topic);
    mkdirSync(dest);
    for (const f of ["tracker.md", "tracker.log"]) renameSync(join(dir, f), join(dest, f));
    out.push(dest);
  } else update(store, catchAll, by, () => [{ op: "close", topic, kept }]);
  out.push(moveToTrash(dir), ...kept);
  return out.join("\n");
}

export function cmdPromote(store: Store, id: string, owner: string | undefined, by: string): string {
  const a = findArtifact(store, id);
  if (a.fields.life === "living") throw new Fail(`${id} is already living`, `maestro refresh ${id} "<what changed>"`);
  Object.assign(a.fields, { life: "living", status: "open", owner: owner ?? ownerName(), refreshed: today() });
  writeArtifact(a);
  log(store, a.topic, by, { op: "artifact.promote", id });
  return a.file;
}

export function cmdRefresh(store: Store, id: string, text: string | undefined, by: string): string {
  if (!text) throw new Fail("refresh needs what changed", `maestro refresh ${id} "<what changed>"`, 2);
  const a: Artifact = findArtifact(store, id);
  if (a.fields.life !== "living") throw new Fail(`${id} is ephemeral; refresh is for living artifacts`, `maestro promote ${id}, then maestro refresh ${id} "${text}"`);
  a.fields.refreshed = today();
  writeArtifact(a);
  log(store, a.topic, by, { op: "refresh", id, text });
  return a.file;
}
