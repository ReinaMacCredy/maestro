import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { git } from "./domain.ts";
import { plain } from "./records.ts";
import { stamp } from "./store.ts";

type Passage = { path: string; line: number; at: string; context: string; text: string };
const PER_FILE = 4;
const SHOWN = 20;
const LENGTH = 600;

function fromLog(path: string, raw: string): Passage[] {
  const titles = new Map<unknown, string>();
  let topic = "";
  return raw.split("\n").flatMap((row, i) => {
    let op;
    try {
      op = JSON.parse(row);
    } catch {
      return [];
    }
    if (typeof op?.t !== "string") return [];
    if (op.op === "open") topic = String(op.title);
    if (op.op === "item.add") titles.set(op.n, String(op.title));
    const said = [op.title, op.text, ...(Array.isArray(op.goals) ? op.goals : []), op.ask, op.answer, op.statement, op.said];
    const text = said.filter((s) => typeof s === "string").join(" · ");
    return text ? [{ path, line: i + 1, at: op.t, context: [topic, titles.get(op.n)].filter(Boolean).join(" > "), text }] : [];
  });
}

function fromPage(path: string, raw: string, changed: string): Passage[] {
  const found: Passage[] = [];
  const headings: string[] = [];
  let block: Passage | undefined;
  for (const [i, line] of raw.split(/\r?\n/).entries()) {
    const heading = /^(#{1,6})\s+(.+)/.exec(line);
    if (heading) {
      headings.length = heading[1]!.length - 1;
      headings.push(heading[2]!);
    }
    if (heading || !line.trim() || /^\s*([-*+|]|\d+\.)/.test(line)) block = undefined;
    if (heading || !line.trim()) continue;
    if (block) block.text += "\n" + line;
    else found.push((block = { path, line: i + 1, at: "", context: headings.filter(Boolean).join(" > "), text: line }));
  }
  // a page can name a future deadline, so a date past its last edit does not date the passage
  const dated = (s: string) => (s.match(/20\d\d-\d\d-\d\d/g) ?? []).filter((d) => d <= changed).sort().at(-1);
  for (const p of found) p.at = dated(p.text) ?? dated(p.context) ?? changed;
  return found;
}

/** Passages closest to query in the main checkout's topics, open and closed. Pages named as decisions come first, then trackers, then the newest. */
export function localNotes(root: string, query: string, limits: string[]) {
  const owner = dirname(resolve(root, git(root, ["rev-parse", "--git-common-dir"]).trimEnd()));
  const isFile = /\/[^/\s]+\.\w+$/.test(query);
  const words = [...new Set((isFile ? basename(query) : query).toLowerCase().split(/[\s,;?!"()]+/).filter(Boolean))];
  let matches: Passage[] = [];
  let most = Math.max(1, Math.ceil(words.length / 2));
  let unreadable = 0;
  let files = 0;
  const entries = (path: string) => {
    const dir = join(owner, path);
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith(".") && e.name !== "scratch");
  };
  const read = (dir: string, deeper: number) => {
    const list = entries(dir);
    const logged = list.some((e) => e.name === "tracker.log");
    for (const e of list) {
      const path = dir + "/" + e.name;
      if (e.isDirectory() && deeper) read(path, deeper - 1);
      if (!e.isFile() || !(e.name === "tracker.log" || (e.name.endsWith(".md") && !(logged && e.name === "tracker.md")))) continue;
      try {
        files++;
        const raw = plain(owner, path, 16_000_000);
        const all = path.endsWith(".log") ? fromLog(path, raw) : fromPage(path, raw, stamp(lstatSync(join(owner, path)).mtime).slice(0, 10));
        for (const p of all) {
          const text = p.text.toLowerCase();
          const near = (dir + " " + p.context + " " + text).toLowerCase();
          const n = words.some((w) => text.includes(w)) ? words.filter((w) => near.includes(w)).length : 0;
          if (n > most) matches = [];
          if (n >= most) matches.push(p);
          most = Math.max(most, n);
        }
      } catch {
        unreadable++;
      }
    }
  };
  read(".maestro/topic", 2);
  read(".maestro/old", 2);
  if (unreadable) limits.push(unreadable + " local files could not be read safely.");
  const kept = (p: Passage) => (/decision/i.test(basename(p.path)) ? 2 : Number(/tracker/i.test(basename(p.path))));
  matches.sort((a, b) => kept(b) - kept(a) || b.at.localeCompare(a.at));
  const perFile = new Map<string, number>();
  const shown = matches
    .filter((p) => {
      const n = (perFile.get(p.path) ?? 0) + 1;
      perFile.set(p.path, n);
      return n <= PER_FILE;
    })
    .slice(0, SHOWN);
  if (shown.length && most < words.length)
    limits.push("No local note has every word. These are the closest, with " + most + " of " + words.length + " words.");
  else if (files && matches.length === shown.length) limits.push("Local notes match only when every word is present. Try fewer words, or the language they were written in.");
  if (shown.length) limits.push("Local notes from " + owner + " are outside Git. A newer one may replace an older one. Check who decided.");
  if (matches.length > shown.length)
    limits.push(matches.length - shown.length + ' more local passages match. Add words, or run maestro search "' + query + '".');
  return shown.map((p) => {
    const at = Math.max(0, Math.min(...words.map((w) => p.text.toLowerCase().indexOf(w)).filter((n) => n >= 0)) - LENGTH / 3);
    const text = (at ? "…" : "") + p.text.slice(at, at + LENGTH) + (p.text.length > at + LENGTH ? "…" : "");
    return { kind: "local" as const, path: p.path, line: p.line, excerpt: p.at.slice(0, 10) + (p.context ? " · " + p.context : "") + "\n" + text };
  });
}
