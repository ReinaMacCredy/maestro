import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { allStores, home, ownerName, scanTopic, sizeOf, stamp, topicDir, topics, writeAtomic, type Store } from "./store.ts";
import { readLog, replay } from "./tracker.ts";
import { queueEntries, type QueueEntry } from "./read.ts";

type Bytes = { files: number; bytes: number };

export type Overview = {
  computed: string;
  stores: number;
  queue: {
    type: string;
    title: string;
    store: string;
    topic: string;
    item?: number;
    id?: string;
    since: string;
    path: string;
    attachments?: Bytes;
    askedBy?: string;
    exit?: number;
    commit?: string | null;
    dirty?: boolean | null;
    tail?: string[];
    command: string;
  }[];
  initiatives: { topic: string; title: string; store: string; path: string; items: { done: number; doing: number; waiting: number; open: number }; changed: string }[];
  references: { id: string; title: string; store: string; topic: string; owner: string; refreshed: string; path: string }[];
  storage: { scratch: { topics: number; bytes: number }; unregistered: { topics: number; bytes: number }; artifacts: { count: number; bytes: number }; total: number };
};

const SLOT = '<script id="overview-data" type="application/json">null</script>';

/** Quoted for the shells of the machine the page is made on: sh, or cmd.exe and PowerShell, which share only double quotes. */
function quote(s: string): string {
  if (process.platform === "win32") return /^[\w@+=:,.\\/-]+$/.test(s) ? s : `"${s}"`;
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * A command that works pasted from any directory: a repository store is found from its checkout, the home store by --home.
 * An answer row ends in --answer "" so the reply is typed between the quotes; sent empty, the command is refused.
 */
function command(e: QueueEntry): string {
  const home = e.store.owner ? "" : " --home";
  const args =
    e.artifact ? `done ${e.artifact.id} --nothing${home} --said ${quote("read on the overview page")}`
    : e.type === "answer" ? `item state ${e.item} ${e.resume} --topic ${e.topic}${home} --answer ""`
    : `show ${e.topic}${home}`;
  return `${e.store.owner ? `cd ${quote(e.store.owner)} && ` : ""}maestro ${args}`;
}

function queueRow(e: QueueEntry): Overview["queue"][number] {
  const a = e.artifact;
  let attachments: Bytes | undefined;
  if (a?.folder) {
    const all = sizeOf(a.root);
    const index = sizeOf(a.file);
    attachments = { files: all.files - index.files, bytes: all.bytes - index.bytes };
  }
  const c = e.check;
  return {
    type: e.type,
    title: e.title,
    store: e.store.name,
    topic: e.topic,
    ...(e.item !== undefined ? { item: e.item } : {}),
    ...(a ? { id: a.id } : {}),
    since: e.since,
    path: e.path,
    ...(attachments ? { attachments } : {}),
    ...(e.askedBy ? { askedBy: e.askedBy } : {}),
    ...(c ? { exit: c.exit, commit: c.commit, dirty: c.dirty, tail: c.tail } : {}),
    command: command(e),
  };
}

export function overviewData(current: Store): Overview {
  const stores = allStores(current);
  const data: Overview = {
    computed: stamp(),
    stores: stores.length,
    queue: queueEntries(stores, ownerName()).map(queueRow),
    initiatives: [],
    references: [],
    storage: { scratch: { topics: 0, bytes: 0 }, unregistered: { topics: 0, bytes: 0 }, artifacts: { count: 0, bytes: 0 }, total: 0 },
  };
  const st = data.storage;
  for (const store of stores)
    for (const topic of topics(store)) {
      const dir = topicDir(store, topic);
      const s = replay(topic, readLog(dir));
      if (s) {
        const items = { done: 0, doing: 0, waiting: 0, open: 0 };
        for (const it of s.items.values()) if (it.state in items) items[it.state as keyof typeof items]++;
        data.initiatives.push({ topic, title: s.title, store: store.name, path: join(dir, "tracker.md"), items, changed: s.updated });
      }
      const scan = scanTopic(store, topic);
      for (const a of scan.artifacts) {
        st.artifacts.count++;
        st.artifacts.bytes += sizeOf(a.root).bytes;
        if (a.fields.life === "living" && a.fields.kind !== "tracker" && a.fields.status !== "ended")
          data.references.push({ id: a.id, title: a.title, store: store.name, topic, owner: a.fields.owner ?? "", refreshed: a.fields.refreshed ?? "", path: a.file });
      }
      if (scan.unregistered.length) {
        st.unregistered.topics++;
        for (const name of scan.unregistered) st.unregistered.bytes += sizeOf(join(dir, name)).bytes;
      }
      if (existsSync(join(dir, "scratch"))) {
        st.scratch.topics++;
        st.scratch.bytes += sizeOf(join(dir, "scratch")).bytes;
      }
    }
  st.total = st.scratch.bytes + st.unregistered.bytes + st.artifacts.bytes;
  data.references.sort((a, b) => a.refreshed.localeCompare(b.refreshed));
  return data;
}

/** Fills the committed page with the data; every < is escaped so no title or tail can close the script element. */
export function renderOverview(data: Overview): string {
  const template = readFileSync(join(import.meta.dir, "overview.html"), "utf8");
  if (template.split(SLOT).length !== 2) throw new Error("src/overview.html has no single data slot; rebuild it in ui/");
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return template.replace(SLOT, () => SLOT.replace("null", () => json));
}

function openInBrowser(path: string): void {
  const cmd = process.platform === "darwin" ? ["open", path] : process.platform === "win32" ? ["explorer", path] : ["xdg-open", path];
  try {
    Bun.spawn(cmd, { stdio: ["ignore", "ignore", "ignore"] }).unref();
  } catch {
    // no opener on this machine; the printed path is enough
  }
}

export function cmdOverview(current: Store): string {
  const dir = join(home(), "maestro");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "overview.html");
  writeAtomic(path, renderOverview(overviewData(current)));
  if (process.stdout.isTTY) openInBrowser(path);
  return path;
}
