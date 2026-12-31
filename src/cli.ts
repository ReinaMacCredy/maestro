import { parseArgs } from "node:util";
import { Fail, INSTALL_LINE, ownerName, realCwd, resolveStore, topicAt, topicSlug, who, type Store } from "./store.ts";
import { cmdNew } from "./new.ts";
import { cmdCheck, cmdItem, cmdRule } from "./items.ts";
import { cmdClose, cmdDone, cmdPromote, cmdRefresh } from "./end.ts";
import { cmdQueue, cmdSearch, cmdShow, cmdSweep } from "./read.ts";
import { cmdOpen, cmdPack, cmdSeal, cmdUnpack } from "./pack.ts";
import { cmdKey } from "./seal.ts";
import { cmdOverview } from "./overview.ts";

export const help = (owner = ownerName()) => `maestro: project knowledge, verification and optional work tracking.

  kinds: tracker, ref (living); brief, report, decision, prototype,
         investigation (ephemeral unless --living)
  ephemeral: waiting until its reader has acted, then ended with done.
  living: has an owner and a refreshed date; tracker and ref always are.
An artifact whose reader is ${owner} is ended only on ${owner}'s word.

Store: .maestro/ of the main checkout (worktrees share it); outside a
repository, or with --home, ~/maestro. Topics live in <store>/topic/<slug>/;
scratch/ in a topic is never read. Ended artifacts go to the Trash.

Commands:
  maestro project [domain] [--trusted <commit>] [--platform <name>] [--json | --html]
  maestro record <domain> <kind> <id> --stdin [--save]
  maestro impact --domain <slug> --from <ref> --to <ref> [--json]
  maestro why <text> [--at <ref> | --topic <slug>] [--json | --html | --draft]
  maestro verify <text> [--platform <name>] [--require <id> --policy <blob> --stdin]
  maestro new <kind> "<title>" --topic <slug> [--for <n>] [--living]
      [--reader <who>] [--owner <who>] [--dir] [--from <path>]
                          create an artifact; prints its path
  maestro new tracker "<title>" --topic <slug> [--goal "<text>"]...
  maestro item add "<title>" [--owner <who>] --topic <slug>
  maestro item note <n> "<text>" --topic <slug>
  maestro item state <n> <open|doing|waiting|done|dropped>
      [--statement "<text>"] [--ask "<question>"] [--answer "<text>"]
      --topic <slug>
                          done needs a passing check at HEAD, or --statement;
                          --answer notes the reply to a waiting item's ask
  maestro rule "<text>" --topic <slug>
  maestro check <n> "<command>" --topic <slug>
                          run at checkout root with Bash pipefail if available
  maestro done <id> (--keep <file>... | --nothing) [--said "<their words>"]
                          --said is required when the reader is ${owner}
  maestro done <topic> --close (--keep <file>... | --nothing)
  maestro promote <id> [--owner <who>]
  maestro refresh <id> "<what changed>"
  maestro queue [--reader <who>]      what waits on ${owner} (or <who>)
  maestro overview        queue, initiatives, references and storage across stores
  maestro show [<id>|<topic>] [--all]    live work by default
  maestro show <topic> <n> | maestro show <topic> --log
  maestro search "<words>" [--limit <n>]
  maestro sweep [<topic>] [--all] [--limit <n>]    largest first, moves nothing
  maestro pack <topic> [--item <n>]... [--artifact <id>]... [--to <name>]...
      [--branch] [--plain]
                          items carried to a machine without the store; --to
                          encrypts them for that machine (.md.enc); --branch
                          commits them to .maestro-pack/, with --to or --plain
  maestro unpack <file> | maestro unpack --branch [<ref>]
                          apply the Return block of a pack that came back
  maestro key [add <name> <public key> | new <name>]   keys and recipients
  maestro open <file.md.enc> | maestro seal <file.open.md>
                          read a sealed pack; encrypt it back for its sender
  maestro guide [--remove] [--apply]  |  maestro uninstall [--apply]
  maestro migrate [--apply] [--all] [--since YYYY-MM-DD]
                          preview a move from SQLite to files. --apply moves
                          old hooks, skills and runtime to the Trash.

Store commands accept --home and --by <who>. Inside a topic, omit --topic.`;

const AFTER_SWAP = `This is a different maestro now: it keeps plain files instead of a database.
The commands work, decision and topic are gone, and so are hooks, skills and recipes.
Your old stores are untouched.
See what moving them would do:  maestro migrate --all
Move them:                      maestro migrate --all --apply
Later updates come from running the install line again:
  ${INSTALL_LINE}`;

type Opt = { type: "string" | "boolean"; multiple?: boolean };
const S: Opt = { type: "string" };
const B: Opt = { type: "boolean" };
const COMMON = { home: B, by: S, help: B };
const PROJECT = { at: S, topic: S, platform: S, json: B, html: B, trusted: S };
const OPTIONS: Record<string, Record<string, Opt>> = {
  project: { ...PROJECT, share: S },
  record: { stdin: B, save: B },
  impact: { domain: S, from: S, to: S, platform: S, json: B },
  why: { ...PROJECT, draft: B },
  verify: { ...PROJECT, require: S, policy: S, stdin: B },
  new: { topic: S, for: S, living: B, reader: S, owner: S, dir: B, from: S, goal: { type: "string", multiple: true } },
  item: { topic: S, owner: S, statement: S, ask: S, answer: S },
  rule: { topic: S },
  check: { topic: S },
  done: { keep: { type: "string", multiple: true }, nothing: B, close: B, said: S },
  promote: { owner: S },
  refresh: {},
  queue: { reader: S },
  overview: {},
  show: { log: B, all: B },
  search: { limit: S },
  sweep: { all: B, limit: S },
  pack: { item: { type: "string", multiple: true }, artifact: { type: "string", multiple: true }, branch: B, to: { type: "string", multiple: true }, plain: B },
  key: {},
  open: {},
  seal: {},
  unpack: { branch: B },
  guide: { apply: B, remove: B },
  uninstall: { apply: B },
  migrate: { apply: B, all: B, since: S },
};

export async function main(argv: string[]): Promise<number> {
  const out = (text: string) => text && process.stdout.write(text + "\n");
  try {
    const args = [...argv];
    const lead: string[] = [];
    while (args[0] === "--home" || args[0] === "--by") lead.push(...args.splice(0, args[0] === "--by" ? 2 : 1));
    const [cmd, ...rest0] = args;
    const rest = [...rest0, ...lead];
    if ((cmd === "help" || cmd === "--help" || cmd === "-h") && rest0.length) throw new Fail("help takes no arguments", "maestro help", 2);
    if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") return out(help()), 0;
    // hooks an old install left call `maestro hook record` on every prompt until migrate removes them, and a hook exit 2 blocks the prompt
    if (cmd === "hook") return 0;
    // an old install's `maestro update` swaps this code into its runtime, runs `update --after-swap` and shows its stdout only on exit 0
    if (cmd === "update") {
      if (rest0.length === 1 && rest0[0] === "--after-swap") return out(AFTER_SWAP), 0;
      throw new Fail("maestro does not update itself", `run the install line again: ${INSTALL_LINE}`, 2);
    }
    const spec = OPTIONS[cmd];
    if (!spec) throw new Fail(`unknown command "${cmd}"`, "maestro help", 2);
    let parsed;
    try {
      parsed = parseArgs({ args: rest, options: { ...spec, ...COMMON }, allowPositionals: true, strict: true });
    } catch (e) {
      throw new Fail((e as Error).message.split(". ")[0]!, `maestro help`, 2);
    }
    const v = parsed.values as Record<string, string | boolean | string[] | undefined>;
    const p = parsed.positionals;
    if (v.help) return out(help()), 0;
    if (cmd === "guide" || cmd === "uninstall") {
      if (p.length || v.home || v.by !== undefined) throw new Fail("unexpected argument", `maestro ${cmd} [--apply]`, 2);
      const { lifecycle } = await import("./lifecycle.ts");
      return lifecycle(cmd, !!v.remove, !!v.apply, out);
    }
    const atMost = (n: number, usage: string) => {
      if (p.length > n) throw new Fail("too many arguments", `maestro ${usage}`, 2);
    };
    switch (cmd) {
      case "item":
        if (p[0] === "add") atMost(2, 'item add "<title>" --topic <slug>');
        if (p[0] === "note") atMost(3, 'item note <n> "<text>" --topic <slug>');
        if (p[0] === "state") atMost(3, 'item state <n> <state> --topic <slug>');
        break;
      case "rule": atMost(1, 'rule "<text>" --topic <slug>'); break;
      case "check": atMost(2, 'check <n> "<command>" --topic <slug>'); break;
      case "done": if (!v.keep) atMost(1, v.close ? "done <topic> --close --nothing" : "done <id> --nothing"); break;
      case "promote": atMost(1, "promote <id>"); break;
      case "refresh": atMost(2, 'refresh <id> "<what changed>"'); break;
      case "queue": atMost(0, "queue [--reader <who>]"); break;
      case "overview": atMost(0, "overview"); break;
      case "show":
        atMost(p[1] && /^[1-9]\d*$/.test(p[1]) && !/^a\d{6}-/.test(p[0]!) ? 2 : 1, "show <topic> [<n>]");
        if ((v.log && (!p.length || v.all)) || (p[1] && (v.all || v.log))) throw new Fail("choose one show view", "maestro show <topic> [<n>|--log|--all]", 2);
        break;
      case "sweep": atMost(1, "sweep [<topic>]"); break;
    }
    const cwd = realCwd();
    if (["project","impact","record","why","verify"].includes(cmd)) {
      try {
        const { projectReview } = await import("./project.ts");
        const result = await projectReview(cwd, cmd, p, v);
        out(result.text);
        return result.exit;
      } catch (error) {
        const failure = error instanceof Fail ? error : new Fail("project source unavailable", "check the selected files and permissions");
        if (!v.json) throw failure;
        out(JSON.stringify({ error: failure.code === 2 ? "invalid_usage" : "read_failed", message: failure.what, fix: failure.fix }));
        return failure.code;
      }
    }
    const store: Store = resolveStore(cwd, !!v.home);
    const by = who(v.by as string | undefined);
    const str = (k: string) => v[k] as string | undefined;
    const topic = (example: string) => {
      const raw = str("topic") ?? topicAt(store, cwd);
      if (!raw) throw new Fail(`${cmd} needs --topic`, `${example} --topic <slug>`, 2);
      return topicSlug(raw);
    };
    switch (cmd) {
      case "new": {
        const [kind, title] = p;
        if (!kind || !title || p.length > 2) throw new Fail("new takes a kind and a quoted title", `maestro new report "<title>" --topic <slug>`, 2);
        out(cmdNew(store, { kind, title, topic: topic(`maestro new ${kind} "${title}"`), for: str("for"), living: !!v.living, reader: str("reader"), owner: str("owner"), dir: !!v.dir, from: str("from"), goal: v.goal as string[] | undefined }, by, cwd));
        return 0;
      }
      case "item":
        out(cmdItem(store, topic(`maestro item ${p.join(" ")}`), p[0], p.slice(1), { owner: str("owner"), statement: str("statement"), ask: str("ask"), answer: str("answer") }, by));
        return 0;
      case "rule":
        out(cmdRule(store, topic(`maestro rule "${p[0] ?? "<text>"}"`), p[0], by));
        return 0;
      case "check":
        return await cmdCheck(store, topic(`maestro check ${p[0] ?? "<n>"} "${p[1] ?? "<command>"}"`), p[0], p[1], by, cwd);
      case "done": {
        const target = p[0];
        if (!target) throw new Fail("done needs an id, or a topic with --close", "maestro done <id> --nothing", 2);
        const keep = [...((v.keep as string[] | undefined) ?? []), ...(v.keep ? p.slice(1) : [])];
        if (keep.length && v.nothing) throw new Fail("--keep and --nothing exclude each other", `maestro done ${target} --keep <file>... or --nothing`, 2);
        if (v.close) out(cmdClose(store, topicSlug(target), keep, !!v.nothing, by, cwd));
        else if (!/^a\d{6}-/.test(target)) throw new Fail(`${target} is not an artifact id`, `maestro done ${target} --close --nothing ends the topic`, 2);
        else out(cmdDone(store, target, keep, !!v.nothing, by, cwd, str("said")));
        return 0;
      }
      case "promote":
        if (!p[0]) throw new Fail("promote needs an id", "maestro promote <id>", 2);
        out(cmdPromote(store, p[0], str("owner"), by));
        return 0;
      case "refresh":
        if (!p[0]) throw new Fail("refresh needs an id", 'maestro refresh <id> "<what changed>"', 2);
        out(cmdRefresh(store, p[0], p[1], by));
        return 0;
      case "queue":
        out(cmdQueue(store, str("reader") ?? ownerName()));
        return 0;
      case "overview":
        out(cmdOverview(store));
        return 0;
      case "show":
        out(cmdShow(store, p[0] && !/^a\d{6}-/.test(p[0]) ? topicSlug(p[0]) : p[0], p[1] ? Number(p[1]) : v.log ? "log" : v.all ? "all" : "short"));
        return 0;
      case "search": {
        const limit = Number(str("limit") ?? 20);
        if (!p.length || !Number.isInteger(limit) || limit < 1) throw new Fail("search needs words", 'maestro search "<words>" [--limit <n>]', 2);
        out(cmdSearch(store, p.join(" "), limit));
        return 0;
      }
      case "sweep": {
        const limit = Number(str("limit") ?? (v.all ? 5 : 20));
        if (!Number.isInteger(limit) || limit < 1) throw new Fail("sweep needs a positive limit", "maestro sweep [<topic>] --limit <n>", 2);
        out(cmdSweep(store, p[0] ? topicSlug(p[0]) : undefined, !!v.all, limit));
        return 0;
      }
      case "pack": {
        const raw = p[0] ?? topicAt(store, cwd);
        if (!raw || p.length > 1) throw new Fail("pack takes one topic", "maestro pack <topic> [--item <n>]... [--artifact <id>]... [--to <name>]... [--branch] [--plain]", 2);
        const list = (k: string) => (v[k] as string[] | undefined) ?? [];
        out(cmdPack(store, topicSlug(raw), { items: list("item"), artifacts: list("artifact"), branch: !!v.branch, to: list("to"), plain: !!v.plain }, by, cwd));
        return 0;
      }
      case "key":
        out(cmdKey(p));
        return 0;
      case "open":
      case "seal":
        if (p.length !== 1) throw new Fail(`${cmd} takes one file`, cmd === "open" ? "maestro open <file.md.enc>" : "maestro seal <file.open.md>", 2);
        out(cmd === "open" ? cmdOpen(p[0]!, cwd) : cmdSeal(p[0]!, cwd));
        return 0;
      case "migrate": {
        if (p.length) throw new Fail("migrate takes no directory", "run maestro migrate inside the repository, with --home for ~/maestro, or with --all", 2);
        // loaded here so that no other command loads bun:sqlite
        const { cmdMigrate } = await import("./migrate.ts");
        return cmdMigrate(store, { apply: !!v.apply, all: !!v.all, since: str("since") }, by, out);
      }
      case "unpack":
        if (p.length > 1) throw new Fail("unpack takes one pack file, or one ref with --branch", "maestro unpack <file> or maestro unpack --branch [<ref>]", 2);
        out(cmdUnpack(store, v.branch ? undefined : p[0], v.branch ? (p[0] ?? "HEAD") : undefined, by, cwd));
        return 0;
    }
    return 0;
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    process.stderr.write(`maestro: ${e.what}; ${e.fix}\n`);
    return e.code;
  }
}
