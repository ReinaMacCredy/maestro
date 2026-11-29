import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { CliError, stringOptions, type CliResult } from "../kernel/cli.ts";
import type { BuiltInPlugin, PluginContext } from "../kernel/loader.ts";
import type { DecisionService } from "./decision.ts";
import { checkPlan, namedFiles, specTemplate, verifyCount, verifyTemplate } from "./topic/plan.ts";
import {
  allTopics,
  closeTopic,
  ensureTopicRoot,
  getTopic,
  headline,
  isFolder,
  linkedWorkIds,
  openTopicsForWork,
  readFolderFile,
  requireSlug,
  topicRoot,
  type TopicRecord,
} from "./topic/records.ts";
import { registerTopicShow } from "./topic/show.ts";
import type { WorkRecord, WorkService } from "./work.ts";

export interface TopicSummary {
  slug: string;
  directory: string;
  files: string[];
  verifyRows: number;
  verifyFilled: number;
}

export interface TopicService {
  openForWork(workId: string): TopicSummary[];
}

async function countFiles(directory: string): Promise<number> {
  let count = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) count += await countFiles(join(directory, entry.name));
    else count += 1;
  }
  return count;
}

interface TopicListing {
  slug: string;
  directory: string;
  fileCount: number | null;
  modifiedAt: string | null;
  state: TopicRecord["state"] | null;
  workIds: string[];
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function registerTopicPath(context: PluginContext): void {
  context.effect(() =>
    context.cli.register(
      "topic path",
      (invocation): CliResult => {
        const slug = requireSlug(invocation);
        const root = topicRoot();
        ensureTopicRoot(root);
        const directory = join(root, slug);
        mkdirSync(directory, { recursive: true });
        return { data: { slug, directory }, text: directory };
      },
      {
        description: "Create the folder for a topic and print its absolute path.",
        mutates: true,
        positionals: [{ name: "slug", required: true }],
        rootDescription:
          "Keep what agents produce while discussing a topic (demos, reports, notes, captures) in .maestro/topic, out of git.",
      },
    ),
  );
}

function registerTopicOpen(context: PluginContext): void {
  context.effect(() =>
    context.cli.register(
      "topic open",
      (invocation): CliResult => {
        const slug = requireSlug(invocation);
        if (getTopic(context, slug)) {
          const command = `maestro topic show ${slug}`;
          throw new CliError("DUPLICATE", `topic already exists: ${slug}; read it: ${command}`, { command, slug });
        }
        const workIds = [...new Set(stringOptions(invocation, "work"))];
        const work = context.work as WorkService;
        for (const workId of workIds) {
          if (!work.get(workId)) throw new CliError("NOT_FOUND", `work not found: ${workId}`);
        }
        const root = topicRoot();
        ensureTopicRoot(root);
        const directory = join(root, slug);
        mkdirSync(directory, { recursive: true });
        const written: string[] = [];
        for (const [name, template] of [["SPEC.md", specTemplate(slug)], ["VERIFY.md", verifyTemplate(slug)]] as const) {
          const path = join(directory, name);
          if (existsSync(path)) continue;
          writeFileSync(path, template);
          written.push(path);
        }
        const now = new Date().toISOString();
        context.store.database.transaction(() => {
          context.store.database
            .query("INSERT INTO topics (slug, created_at, updated_at) VALUES (?, ?, ?)")
            .run(slug, now, now);
          const link = context.store.database.query("INSERT INTO topic_work (slug, work_id) VALUES (?, ?)");
          for (const workId of workIds) link.run(slug, workId);
          context.log.append({ type: "topic.open", entityType: "topic", entityId: slug, payload: { directory, workIds } });
        }).immediate();
        return {
          data: { topic: getTopic(context, slug), workIds, written },
          text: [
            headline(slug, "open", directory),
            ...written.map((path) => `wrote: ${path}`),
            ...(workIds.length > 0 ? [`work: ${workIds.join(", ")}`] : []),
          ].join("\n"),
        };
      },
      {
        description: "Scaffold SPEC.md and VERIFY.md in the topic folder, never over a file, and record the topic as open.",
        flags: { "--work": { description: "Link a work item to this topic.", value: true, multiple: true } },
        positionals: [{ name: "slug", required: true }],
      },
    ),
  );
}

function registerTopicCheck(context: PluginContext): void {
  context.effect(() =>
    context.cli.register(
      "topic check",
      (invocation): CliResult => {
        const slug = requireSlug(invocation);
        const topic = getTopic(context, slug);
        const directory = topic?.directory ?? join(topicRoot(), slug);
        if (!topic && !isFolder(directory)) {
          throw new CliError("NOT_FOUND", `topic not found: ${slug}; run: maestro topic list`, { command: "maestro topic list", slug });
        }
        const [spec, verify] = topic?.state === "closed"
          ? [topic.specSnapshot, topic.verifySnapshot]
          : [readFolderFile(directory, "SPEC.md"), readFolderFile(directory, "VERIFY.md")];
        const final = invocation.options.final === true;
        const { problems, rows, units } = checkPlan(spec ?? "", verify ?? "", join(directory, "VERIFY.md"), final);
        if (problems.length > 0) throw new CliError("TOPIC_CHECK_PROBLEMS", problems.join("\n"), { final, problems, slug });
        return {
          data: { final, problems, rows, slug, units },
          text: `topic check ${slug}${final ? " --final" : ""}: OK (${plural(units, "unit")}, ${plural(rows, "VERIFY row")})`,
        };
      },
      {
        description: "Check that every SPEC unit has a VERIFY row; --final also requires a result in every row.",
        flags: { "--final": { description: "Also require every VERIFY row's last cell, its result, to be filled." } },
        mutates: false,
        positionals: [{ name: "slug", required: true }],
      },
    ),
  );
}

function registerTopicClose(context: PluginContext): void {
  context.effect(() =>
    context.cli.register(
      "topic close",
      async (invocation): Promise<CliResult> => {
        const slug = requireSlug(invocation);
        const topic = getTopic(context, slug);
        if (!topic) {
          const command = `maestro topic open ${slug}`;
          throw new CliError("NOT_FOUND", `topic not open: ${slug}; open it with: ${command}`, { command, slug });
        }
        if (topic.state === "closed") throw new CliError("INVALID_STATE", `${slug} is closed`, { slug });
        const gate = await context.events.waterfall<{ slug: string }, { blocked: boolean; origin?: string; reason?: string }>(
          "topic.close",
          { slug },
          async () => ({ blocked: false }),
        );
        if (gate.blocked) {
          throw new CliError("GATE_BLOCKED", gate.reason ?? "topic.close gate blocked", { origin: gate.origin ?? "unknown" });
        }
        const closed = closeTopic(context, topic);
        const workIds = linkedWorkIds(context, slug);
        const linked = ((context.decision as DecisionService | undefined)?.list() ?? [])
          .some((decision) => decision.workId !== null && workIds.includes(decision.workId));
        return {
          data: { topic: closed.topic, snapshot: closed.snapshot },
          text: [
            headline(slug, "closed", topic.directory),
            `snapshot: ${closed.snapshot.join(", ") || "none"}`,
            ...(linked
              ? []
              : ['hint: no decisions link this topic\'s work; record them via maestro decision add "<text>" --rationale "<why>" --work <id>']),
          ].join("\n"),
        };
      },
      {
        description: "Snapshot SPEC.md, VERIFY.md, NOTES.md and DECISIONS.md into the store and close the topic; the folder stays.",
        positionals: [{ name: "slug", required: true }],
      },
    ),
  );
}

function registerTopicList(context: PluginContext): void {
  context.effect(() =>
    context.cli.register(
      "topic list",
      async (invocation): Promise<CliResult> => {
        const root = topicRoot();
        const records = new Map(allTopics(context).map((topic) => [topic.slug, topic]));
        const slugs = new Set(records.keys());
        if (existsSync(root)) {
          for (const entry of await readdir(root, { withFileTypes: true })) if (entry.isDirectory()) slugs.add(entry.name);
        }
        const topics: TopicListing[] = [];
        for (const slug of [...slugs].sort((left, right) => left.localeCompare(right))) {
          const record: TopicRecord | undefined = records.get(slug);
          if (invocation.options.open === true && record?.state !== "open") continue;
          const directory = join(root, slug);
          const present = isFolder(directory);
          topics.push({
            slug,
            directory,
            fileCount: present ? await countFiles(directory) : null,
            modifiedAt: present ? (await stat(directory)).mtime.toISOString() : null,
            state: record?.state ?? null,
            workIds: record ? linkedWorkIds(context, slug) : [],
          });
        }
        const line = (topic: TopicListing) =>
          `${topic.slug}  ${topic.fileCount === null ? "no folder" : plural(topic.fileCount, "file")}` +
          (topic.state ? ` [${topic.state}]` : "") +
          (topic.workIds.length > 0 ? ` work: ${topic.workIds.join(", ")}` : "");
        const empty = invocation.options.open === true
          ? 'no open topics; run: maestro topic open "<slug>"'
          : 'no topics; run: maestro topic path "<slug>"';
        return { data: { topics }, text: topics.length > 0 ? topics.map(line).join("\n") : empty };
      },
      {
        description: "List topics under .maestro/topic with their file counts, and the state and work of each recorded topic.",
        flags: { "--open": { description: "List only open topics that have a record." } },
        mutates: false,
      },
    ),
  );
}

function summary(topic: TopicRecord): TopicSummary {
  const files = namedFiles.filter((name) => readFolderFile(topic.directory, name) !== null);
  const { filled, rows } = verifyCount(readFolderFile(topic.directory, "VERIFY.md") ?? "");
  return { slug: topic.slug, directory: topic.directory, files, verifyRows: rows, verifyFilled: filled };
}

export const topicPlugin: BuiltInPlugin = {
  name: "topic",
  inject: ["work"],
  apply(context) {
    context.store.migrate(`
      CREATE TABLE IF NOT EXISTS topics (
        slug TEXT PRIMARY KEY,
        spec_snapshot TEXT,
        notes_snapshot TEXT,
        verify_snapshot TEXT,
        decisions_snapshot TEXT,
        closed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS topic_work (
        slug TEXT NOT NULL REFERENCES topics(slug),
        work_id TEXT NOT NULL REFERENCES work(id),
        PRIMARY KEY (slug, work_id)
      );
    `);
    const service: TopicService = {
      openForWork: (workId) => openTopicsForWork(context, workId).map(summary),
    };
    context.effect(() => context.provide("topic", service));

    registerTopicPath(context);
    registerTopicOpen(context);
    registerTopicCheck(context);
    registerTopicShow(context);
    registerTopicClose(context);
    registerTopicList(context);

    context.effect(() =>
      context.events.on<WorkRecord, string | undefined>("work.completed", (work) => {
        const closing = context.store.database
          .query<{ slug: string }, [string]>(
            `SELECT topics.slug FROM topics JOIN topic_work link ON link.slug = topics.slug
             WHERE link.work_id = ? AND topics.closed_at IS NULL AND NOT EXISTS (
               SELECT 1 FROM topic_work other JOIN work ON work.id = other.work_id
               WHERE other.slug = topics.slug AND work.state = 'open')
             ORDER BY topics.slug`,
          )
          .all(work.id);
        const lines = closing.map(({ slug }) => {
          const topic = getTopic(context, slug) as TopicRecord;
          const { filled, rows } = verifyCount(readFolderFile(topic.directory, "VERIFY.md") ?? "");
          const unfilled = rows - filled;
          closeTopic(context, topic, { unfilled, workId: work.id });
          return `topic ${slug} closed${unfilled > 0 ? `; ${unfilled} VERIFY row${unfilled === 1 ? " has" : "s have"} no result` : ""}`;
        });
        return lines.length > 0 ? lines.join("\n") : undefined;
      })
    );
  },
};
