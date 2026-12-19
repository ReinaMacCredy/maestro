import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, isAbsolute, resolve } from "node:path";
import { Fail, KINDS, ensureTopic, formatHeader, newId, ownerName, parseHeader, slug, storeForTopic, titleOf, today, type Fields, type Store } from "./store.ts";
import { hasTracker, replay, readLog, update } from "./tracker.ts";

const DEFAULT_READER: Record<string, string> = { report: "owner", decision: "owner", prototype: "owner", brief: "agent", investigation: "agent", tracker: "all", ref: "all" };

export type NewArgs = {
  kind: string;
  title: string;
  topic: string;
  for?: string;
  living?: boolean;
  reader?: string;
  owner?: string;
  dir?: boolean;
  from?: string;
  goal?: string[];
};

export function inside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
}

export function artifactName(id: string, title: string, kind: string): string {
  return `${id}-${slug(title, 40) || kind}`;
}

/** Turns an existing file or folder into an artifact in topicDir: .md and .txt get the header, anything else moves into a folder artifact. */
export function adopt(src: string, topicDir: string, fields: Fields, title: string): string {
  const name = artifactName(fields.id!, title, fields.kind!);
  const header = formatHeader(fields);
  const isText = lstatSync(src).isFile() && [".md", ".txt"].includes(extname(src).toLowerCase());
  const existing = isText ? src : join(src, "index.md");
  if (existsSync(existing) && parseHeader(readFileSync(existing, "utf8")))
    throw new Fail(`${src} already has a maestro header`, `maestro show ${parseHeader(readFileSync(existing, "utf8"))!.fields.id}`);
  if (isText) {
    const text = readFileSync(src, "utf8");
    const dest = join(topicDir, name + ".md");
    renameSync(src, dest);
    writeFileSync(dest, header + (titleOf(text) === title ? "" : `# ${title}\n\n`) + text);
    return dest;
  }
  const folder = join(topicDir, name);
  mkdirSync(folder);
  renameSync(src, join(folder, basename(src)));
  writeFileSync(join(folder, "index.md"), header + `# ${title}\n`);
  return join(folder, "index.md");
}

export function newFields(id: string, kind: string, topic: string, n: number | undefined, living: boolean, reader?: string, owner?: string): Fields {
  return {
    id,
    kind,
    life: living ? "living" : "ephemeral",
    reader: reader ?? (DEFAULT_READER[kind] === "owner" ? ownerName() : DEFAULT_READER[kind]!),
    serves: n === undefined ? topic : `${topic}#${n}`,
    status: living ? "open" : "waiting",
    created: today(),
    ...(living ? { owner: owner ?? ownerName(), refreshed: today() } : {}),
  };
}

export function cmdNew(base: Store, a: NewArgs, by: string, cwd: string): string {
  if (!(KINDS as readonly string[]).includes(a.kind))
    throw new Fail(`unknown kind ${a.kind}`, `maestro new <${KINDS.join("|")}> "<title>" --topic <slug>`, 2);
  const store = storeForTopic(base, a.topic);
  if (a.kind === "tracker") {
    if (a.for || a.from || a.dir) throw new Fail("a tracker takes only --goal and --owner", `maestro new tracker "${a.title}" --topic ${a.topic} --goal "<text>"`, 2);
    const id = newId(store);
    update(store, a.topic, by, (s) => {
      if (s) throw new Fail(`topic ${a.topic} already has a tracker`, `maestro show ${a.topic}`);
      return [{ op: "open", id, title: a.title, goals: a.goal ?? [], owner: a.owner ?? ownerName() }];
    }, true);
    return join(store.dir, "topic", a.topic, "tracker.md");
  }
  const living = a.living || a.kind === "ref";
  if (a.owner && !living) throw new Fail("--owner applies to living artifacts", `maestro new ${a.kind} "${a.title}" --topic ${a.topic} --living --owner ${a.owner}`, 2);
  let n: number | undefined;
  if (a.for !== undefined) {
    n = Number(a.for);
    const state = hasTracker(store, a.topic) ? replay(a.topic, readLog(join(store.dir, "topic", a.topic))) : null;
    if (!state) throw new Fail(`--for needs a tracker in topic ${a.topic}`, `maestro new tracker "<title>" --topic ${a.topic}`);
    if (!state.items.has(n)) throw new Fail(`topic ${a.topic} has no item ${a.for}`, `maestro show ${a.topic}`);
  }
  let src: string | undefined;
  if (a.from) {
    src = resolve(cwd, a.from);
    if (!existsSync(src)) throw new Fail(`${src} does not exist`, `give --from a file or folder inside ${join(store.dir, "topic", a.topic)}`);
    src = realpathSync(src);
    const tdir = join(store.dir, "topic", a.topic);
    if (["tracker.log", "tracker.md", "scratch"].includes(basename(src)) && existsSync(tdir) && dirname(src) === realpathSync(tdir))
      throw new Fail(`${basename(src)} belongs to topic ${a.topic} and cannot become an artifact`, `maestro show ${a.topic}`);
    if (!existsSync(tdir) || !inside(src, realpathSync(tdir)))
      throw new Fail(`${src} is not inside topic ${a.topic}`, `move it into ${join(store.dir, "topic", a.topic)} first, then maestro new ${a.kind} "${a.title}" --topic ${a.topic} --from <path>`);
  }

  const id = newId(store);
  const fields = newFields(id, a.kind, a.topic, n, living, a.reader, a.owner);
  const dir = ensureTopic(store, a.topic);
  let path: string;
  if (src) path = adopt(src, dir, fields, a.title);
  else if (a.dir || a.kind === "prototype") {
    const folder = join(dir, artifactName(id, a.title, a.kind));
    mkdirSync(folder);
    path = join(folder, "index.md");
    writeFileSync(path, formatHeader(fields) + `# ${a.title}\n`);
  } else {
    path = join(dir, artifactName(id, a.title, a.kind) + ".md");
    writeFileSync(path, formatHeader(fields) + `# ${a.title}\n`);
  }
  if (hasTracker(store, a.topic)) update(store, a.topic, by, () => [{ op: "artifact.new", id, kind: a.kind, title: a.title, for: n ?? null }]);
  return path;
}
