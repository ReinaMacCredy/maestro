import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CliError, type CliInvocation } from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import { resolveStoreLocation } from "../../kernel/store.ts";

const slugPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface TopicRecord {
  slug: string;
  state: "open" | "closed";
  directory: string;
  closedAt: string | null;
  specSnapshot: string | null;
  notesSnapshot: string | null;
  verifySnapshot: string | null;
  decisionsSnapshot: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TopicRow {
  slug: string;
  spec_snapshot: string | null;
  notes_snapshot: string | null;
  verify_snapshot: string | null;
  decisions_snapshot: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export function isSlug(slug: string): boolean {
  return slugPattern.test(slug);
}

export function requireSlug(invocation: CliInvocation): string {
  const slug = invocation.positionals[0]?.trim() ?? "";
  if (!isSlug(slug)) {
    throw new CliError(
      "INVALID_TOPIC_SLUG",
      `topic slug must be one path segment of letters, digits, '.', '_' or '-': ${slug}`,
    );
  }
  return slug;
}

export function topicRoot(): string {
  return join(resolveStoreLocation(process.cwd()).root, ".maestro", "topic");
}

// The folder ignores itself so a repo that never ran maestro install still
// keeps topic files out of git.
export function ensureTopicRoot(root: string): void {
  mkdirSync(root, { recursive: true });
  const ignore = join(root, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n");
}

export function isFolder(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

export function folderFiles(directory: string): string[] {
  if (!isFolder(directory)) return [];
  const found: string[] = [];
  const walk = (path: string, prefix: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(path, entry.name), `${prefix}${entry.name}/`);
      else found.push(`${prefix}${entry.name}`);
    }
  };
  walk(directory, "");
  return found.sort();
}

export function readFolderFile(directory: string, name: string): string | null {
  const path = join(directory, name);
  return existsSync(path) && statSync(path).isFile() ? readFileSync(path, "utf8") : null;
}

function fromRow(row: TopicRow): TopicRecord {
  return {
    slug: row.slug,
    state: row.closed_at === null ? "open" : "closed",
    directory: join(topicRoot(), row.slug),
    closedAt: row.closed_at,
    specSnapshot: row.spec_snapshot,
    notesSnapshot: row.notes_snapshot,
    verifySnapshot: row.verify_snapshot,
    decisionsSnapshot: row.decisions_snapshot,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getTopic(context: PluginContext, slug: string): TopicRecord | null {
  const row = context.store.database.query<TopicRow, [string]>("SELECT * FROM topics WHERE slug = ?").get(slug);
  return row ? fromRow(row) : null;
}

export function allTopics(context: PluginContext): TopicRecord[] {
  return context.store.database.query<TopicRow, []>("SELECT * FROM topics ORDER BY slug").all().map(fromRow);
}

export function openTopicsForWork(context: PluginContext, workId: string): TopicRecord[] {
  return context.store.database
    .query<TopicRow, [string]>(
      `SELECT topics.* FROM topics JOIN topic_work link ON link.slug = topics.slug
       WHERE link.work_id = ? AND topics.closed_at IS NULL ORDER BY topics.slug`,
    )
    .all(workId)
    .map(fromRow);
}

export function linkedWorkIds(context: PluginContext, slug: string): string[] {
  return context.store.database
    .query<{ work_id: string }, [string]>("SELECT work_id FROM topic_work WHERE slug = ? ORDER BY work_id")
    .all(slug)
    .map((row) => row.work_id);
}

export function headline(slug: string, state: string, directory: string): string {
  return `${slug} [${state}] ${directory}`;
}

export function closeTopic(
  context: PluginContext,
  topic: TopicRecord,
  payload: Record<string, unknown> = {},
): { snapshot: string[]; topic: TopicRecord; verify: string | null } {
  const [spec, verify, notes, decisions] = ["SPEC.md", "VERIFY.md", "NOTES.md", "DECISIONS.md"].map((name) =>
    readFolderFile(topic.directory, name)
  );
  const now = new Date().toISOString();
  context.store.database
    .query(
      "UPDATE topics SET spec_snapshot = ?, notes_snapshot = ?, verify_snapshot = ?, decisions_snapshot = ?, closed_at = ?, updated_at = ? WHERE slug = ?",
    )
    .run(spec ?? null, notes ?? null, verify ?? null, decisions ?? null, now, now, topic.slug);
  context.log.append({
    type: "topic.close",
    entityType: "topic",
    entityId: topic.slug,
    payload: { directory: topic.directory, ...payload },
  });
  const snapshot = [
    ...(spec != null ? ["SPEC.md"] : []),
    ...(verify != null ? ["VERIFY.md"] : []),
    ...(notes != null ? ["NOTES.md"] : []),
    ...(decisions != null ? ["DECISIONS.md"] : []),
  ];
  return { snapshot, topic: getTopic(context, topic.slug) as TopicRecord, verify: verify ?? null };
}
