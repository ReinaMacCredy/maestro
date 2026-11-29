import type { Database } from "bun:sqlite";
import { CliError, requiredPosition, type CliInvocation, type CliResult } from "../kernel/cli.ts";
import type { BuiltInPlugin, PluginContext } from "../kernel/loader.ts";
import { resolveHub, samePath } from "./home.ts";
import { forwardToHub, hubNeedsUpdate, hubStore } from "./hub.ts";

interface SearchRow {
  surface: string;
  entity_id: string;
  text: string;
}

interface SearchSummary {
  id: string;
  kind: string;
  source: "native";
  state: string;
  title: string;
}

interface SearchHit {
  key: string;
  snippets: string[];
  summary: SearchSummary;
}

interface WorkSummary {
  id: string;
  state: string;
  title: string;
}

interface DecisionSummary {
  id: string;
  state: string;
  text: string;
}

const searchResultLimit = 5;
const SEARCH_INDEX_VERSION = 1;

export function oneLine(value: string, maxBytes: number): string {
  const compact = value.replaceAll(/\s+/g, " ").trim();
  if (Buffer.byteLength(compact) <= maxBytes) return compact;
  let kept = "";
  let bytes = Buffer.byteLength("…");
  for (const char of compact) {
    bytes += Buffer.byteLength(char);
    if (bytes > maxBytes) break;
    kept += char;
  }
  return `${kept.trimEnd()}…`;
}

function resultLimit(invocation: CliInvocation): number {
  const value = invocation.options.limit;
  if (value === undefined) return searchResultLimit;
  if (
    typeof value !== "string" ||
    !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  ) {
    throw new CliError("INVALID_OPTION", `--limit must be a positive integer: ${String(value)}`);
  }
  return Number(value);
}

function workHit(context: PluginContext, id: string, snippet: string): SearchHit | null {
  const work = context.store.database
    .query<WorkSummary, [string]>("SELECT id, state, title FROM work WHERE id = ?")
    .get(id);
  return work
    ? {
        key: `native:work:${work.id}`,
        snippets: snippet ? [snippet] : [],
        summary: {
          id: work.id,
          kind: "work",
          source: "native",
          state: work.state,
          title: work.title,
        },
      }
    : null;
}

function decisionHit(context: PluginContext, id: string, snippet: string): SearchHit | null {
  const decision = context.store.database
    .query<DecisionSummary, [string]>("SELECT id, state, text FROM decisions WHERE id = ?")
    .get(id);
  return decision
    ? {
        key: `native:decision:${decision.id}`,
        snippets: snippet ? [snippet] : [],
        summary: {
          id: decision.id,
          kind: "decision",
          source: "native",
          state: decision.state,
          title: decision.text,
        },
      }
    : null;
}

function memoryHit(context: PluginContext, id: string, snippet: string): SearchHit | null {
  const fact = context.store.database
    .query<{ id: string; slug: string; state: string; description: string }, [string]>(
      "SELECT id, slug, state, description FROM memory WHERE id = ? AND state = 'active'",
    )
    .get(id);
  return fact
    ? {
        key: `native:memory:${fact.id}`,
        snippets: snippet ? [snippet] : [],
        summary: {
          id: fact.id,
          kind: "memory",
          source: "native",
          state: fact.state,
          title: `${fact.slug}: ${fact.description}`,
        },
      }
    : null;
}

function nativeHit(context: PluginContext, match: SearchRow): SearchHit | null {
  if (match.surface === "work") return workHit(context, match.entity_id, match.text);
  if (match.surface === "decision") return decisionHit(context, match.entity_id, match.text);
  if (match.surface === "memory") return memoryHit(context, match.entity_id, match.text);
  if (match.surface === "note") {
    const owner = context.store.database
      .query<{ work_id: string }, [number]>("SELECT work_id FROM work_notes WHERE id = ?")
      .get(Number(match.entity_id));
    return owner ? workHit(context, owner.work_id, match.text) : null;
  }
  return null;
}

function mergeHit(hits: Map<string, SearchHit>, incoming: SearchHit): void {
  const existing = hits.get(incoming.key);
  if (!existing) {
    hits.set(incoming.key, incoming);
    return;
  }
  for (const snippet of incoming.snippets) {
    if (!existing.snippets.includes(snippet)) existing.snippets.push(snippet);
  }
}

function formatSummary(summary: Record<string, unknown>): string {
  const text = (key: string, limit: number) => oneLine(String(summary[key] ?? ""), limit);
  return `${text("id", 120)} (${text("kind", 40)}, ${text("state", 40)}): ${text("title", 120)} — ${text("title", 200)}`;
}

function formatHit(hit: SearchHit): string {
  const id = oneLine(hit.summary.id, 120);
  const kind = oneLine(hit.summary.kind, 40);
  const state = oneLine(hit.summary.state, 40);
  const title = oneLine(hit.summary.title, 120);
  const snippet = oneLine(hit.snippets.join(" | ") || hit.summary.title, 200);
  return `${id} (${kind}, ${state}): ${title} — ${snippet}`;
}

interface HubSearch {
  detail: string | null;
  directory: string;
  matches: Array<Record<string, unknown>>;
  status: "absent" | "error" | "ok" | "self";
}

// The Hub store is read through its own CLI, never opened here: the child
// keeps a store this binary cannot read honest, and --local on the child stops
// the recursion.
async function searchHub(context: PluginContext, term: string, limit: number): Promise<HubSearch> {
  const hub = resolveHub();
  const directory = hub.directory;
  try {
    hubStore();
  } catch (error) {
    if (hubNeedsUpdate(error)) return { detail: "its store has not been rebuilt; run maestro update", directory, matches: [], status: "error" };
    return { detail: null, directory, matches: [], status: "absent" };
  }
  if (samePath(context.store.path, hub.storePath)) return { detail: null, directory, matches: [], status: "self" };
  try {
    const data = await forwardToHub<{ matches?: Array<Record<string, unknown>> }>(
      "search",
      [term, "--local", "--limit", String(limit)],
      { MAESTRO_READ_ONLY: "1" },
    );
    return { detail: null, directory, matches: data.matches ?? [], status: "ok" };
  } catch (error) {
    if (!(error instanceof CliError)) return { detail: "unparseable output", directory, matches: [], status: "error" };
    const detail = error.message.includes("stale search index")
      ? "its search index is behind the runtime; run maestro update, or any writing command inside the Hub"
      : typeof error.details.exitCode === "number" ? `exit ${error.details.exitCode}` : error.code;
    return { detail, directory, matches: [], status: "error" };
  }
}

export function fillSearchIndex(database: Database): void {
  database.run("DELETE FROM search_index WHERE surface IN ('work', 'note', 'decision')");
  database.run(`
    INSERT INTO search_index(surface, entity_id, text)
    SELECT 'work', id, title || ' ' || COALESCE(acceptance, '') || ' ' || COALESCE(proof, '') FROM work
  `);
  database.run(
    "INSERT INTO search_index(surface, entity_id, text) SELECT 'note', CAST(id AS TEXT), text FROM work_notes",
  );
  database.run(
    "INSERT INTO search_index(surface, entity_id, text) SELECT 'decision', id, text FROM decisions",
  );
}

export const observabilityPlugin: BuiltInPlugin = {
  name: "observability",
  inject: ["work", "decision"],
  apply(context) {
    context.store.migrate(`
      CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
        surface UNINDEXED,
        entity_id UNINDEXED,
        text
      );
      CREATE TABLE IF NOT EXISTS search_index_state (
        version INTEGER NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS search_work_insert
      AFTER INSERT ON work BEGIN
        INSERT INTO search_index(surface, entity_id, text)
        VALUES ('work', new.id, new.title || ' ' || COALESCE(new.acceptance, '') || ' ' || COALESCE(new.proof, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS search_work_update
      AFTER UPDATE OF title, acceptance, proof ON work BEGIN
        DELETE FROM search_index WHERE surface = 'work' AND entity_id = old.id;
        INSERT INTO search_index(surface, entity_id, text)
        VALUES ('work', new.id, new.title || ' ' || COALESCE(new.acceptance, '') || ' ' || COALESCE(new.proof, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS search_note_insert
      AFTER INSERT ON work_notes BEGIN
        INSERT INTO search_index(surface, entity_id, text) VALUES ('note', CAST(new.id AS TEXT), new.text);
      END;
      CREATE TRIGGER IF NOT EXISTS search_decision_insert
      AFTER INSERT ON decisions BEGIN
        INSERT INTO search_index(surface, entity_id, text) VALUES ('decision', new.id, new.text);
      END;
      CREATE TRIGGER IF NOT EXISTS search_decision_update
      AFTER UPDATE OF text ON decisions BEGIN
        DELETE FROM search_index WHERE surface = 'decision' AND entity_id = old.id;
        INSERT INTO search_index(surface, entity_id, text) VALUES ('decision', new.id, new.text);
      END;
    `);
    const currentVersion = () =>
      context.store.database
        .query<{ version: number }, []>("SELECT version FROM search_index_state LIMIT 1")
        .get()?.version;
    if (!context.store.readOnly && currentVersion() !== SEARCH_INDEX_VERSION) {
      context.store.database.exec("BEGIN IMMEDIATE");
      try {
        if (currentVersion() !== SEARCH_INDEX_VERSION) {
          fillSearchIndex(context.store.database);
          context.store.database.run("DELETE FROM search_index_state");
          context.store.database
            .query("INSERT INTO search_index_state(version) VALUES (?)")
            .run(SEARCH_INDEX_VERSION);
        }
        context.store.database.exec("COMMIT");
      } catch (error) {
        context.store.database.exec("ROLLBACK");
        throw error;
      }
    }

    context.effect(() =>
      context.cli.register(
        "search",
        async (invocation): Promise<CliResult> => {
          if (
            context.store.readOnly &&
            !context.store.ephemeral &&
            currentVersion() !== SEARCH_INDEX_VERSION
          ) {
            throw new CliError(
              "READ_ONLY",
              "MAESTRO_READ_ONLY=1 cannot refresh a stale search index; run search without MAESTRO_READ_ONLY once, then retry",
              { command: "maestro search" },
            );
          }
          const term = requiredPosition(invocation, 0, "search term");
          const limit = resultLimit(invocation);
          const query = `"${term.replaceAll('"', '""')}"`;
          const matches = context.store.database
            .query<SearchRow, [string]>(
              `SELECT surface, entity_id, text
                 FROM search_index
                WHERE search_index MATCH ?
                ORDER BY rowid`,
            )
            .all(query);
          const hits = new Map<string, SearchHit>();
          for (const match of matches) {
            const hit = nativeHit(context, match);
            if (hit) mergeHit(hits, hit);
          }
          // One list, project hits first, then the Hub's; --limit bounds the
          // whole list. JSON summaries stay dense (test 59): no snippet, one
          // store label.
          const combined: Array<{ line: string; summary: Record<string, unknown> }> = [...hits.values()].map((hit) => ({
            line: formatHit(hit),
            summary: { ...hit.summary, store: "project" },
          }));
          let hubCut = false;
          if (invocation.options.local !== true) {
            const hub = await searchHub(context, term, limit + 1);
            if (hub.status === "error") {
              throw new CliError(
                "HUB_UNAVAILABLE",
                `the Hub at ${hub.directory} could not be searched (${hub.detail}); pass --local to search this store only`,
                { detail: hub.detail, hub: hub.directory },
              );
            }
            hubCut = hub.matches.length > limit;
            for (const match of hub.matches) {
              const labelled = { ...match, store: "hub" };
              combined.push({ line: `[hub] ${formatSummary(labelled)}`, summary: labelled });
            }
          }
          const bounded = combined.slice(0, limit);
          const lines = bounded.map((entry) => entry.line);
          const more = combined.length - limit;
          if (more > 0) lines.push(`${hubCut ? "at least " : ""}${more} more; raise --limit to see them`);
          return {
            data: { matches: bounded.map((entry) => entry.summary) },
            text: lines.join("\n"),
          };
        },
        {
          description: "Search work (title, acceptance, proof), work notes, decisions and active memory, here and in the Hub.",
          flags: {
            "--limit": { description: "Set the maximum number of results.", value: true },
            "--local": { description: "Search this store only; skip the Hub." },
          },
          mutates: false,
          positionals: [{ name: "query", required: true }],
        },
      ),
    );
  },
};
