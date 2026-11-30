import { join } from "node:path";
import { CliError, type CliResult } from "../../kernel/cli.ts";
import type { PluginContext } from "../../kernel/loader.ts";
import type { DecisionRecord, DecisionService } from "../decision.ts";
import { forwardToHub, hubStore, isHubStore } from "../hub.ts";
import type { WorkService } from "../work.ts";
import { gradeLabel } from "../work/records.ts";
import { namedFiles } from "./plan.ts";
import {
  folderFiles,
  getTopic,
  headline,
  isFolder,
  linkedWorkIds,
  readFolderFile,
  requireSlug,
  topicRoot,
} from "./records.ts";

interface HubDecision {
  id: string;
  state: string | null;
  text: string | null;
  unreadable?: string;
}

async function hubDecisionsIn(context: PluginContext, spec: string | null): Promise<HubDecision[]> {
  const ids = [...new Set([...(spec ?? "").matchAll(/\bhub:(d\d+)\b/g)].map((match) => match[1] as string))];
  if (ids.length === 0) return [];
  if (isHubStore(context.store.path)) {
    const decisions = context.decision as DecisionService | undefined;
    return ids.map((id) => {
      const found = decisions?.get(id);
      return { id, state: found?.state ?? null, text: found?.text ?? null };
    });
  }
  let unreadable: string | null = null;
  try {
    hubStore();
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    unreadable = error.message;
  }
  const resolved: HubDecision[] = [];
  for (const id of ids) {
    if (unreadable !== null) {
      resolved.push({ id, state: null, text: null, unreadable });
      continue;
    }
    try {
      const { decision } = await forwardToHub<{ decision: DecisionRecord }>("decision show", [id], { MAESTRO_READ_ONLY: "1" });
      resolved.push({ id, state: decision.state, text: decision.text });
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      resolved.push(error.code === "NOT_FOUND"
        ? { id, state: null, text: null }
        : { id, state: null, text: null, unreadable: error.message });
    }
  }
  return resolved;
}

function hubLine(decision: HubDecision): string {
  if (decision.unreadable !== undefined) return `hub:${decision.id} not readable: ${decision.unreadable}`;
  if (decision.state === null) return `hub:${decision.id} not found in the Hub store`;
  return `hub:${decision.id} [${decision.state}] ${decision.text}`;
}

export function registerTopicShow(context: PluginContext): void {
  context.effect(() =>
    context.cli.register(
      "topic show",
      async (invocation): Promise<CliResult> => {
        const slug = requireSlug(invocation);
        const topic = getTopic(context, slug);
        const directory = topic?.directory ?? join(topicRoot(), slug);
        if (!topic && !isFolder(directory)) {
          throw new CliError("NOT_FOUND", `topic not found: ${slug}; run: maestro topic list`, {
            command: "maestro topic list",
            slug,
          });
        }
        const texts: Array<[string, string | null]> = topic?.state === "closed"
          ? [
              ["SPEC.md", topic.specSnapshot],
              ["NOTES.md", topic.notesSnapshot],
              ["VERIFY.md", topic.verifySnapshot],
              ["DECISIONS.md", topic.decisionsSnapshot ?? readFolderFile(directory, "DECISIONS.md")],
            ]
          : namedFiles.map((name) => [name, readFolderFile(directory, name)]);
        const shown = texts.filter((entry): entry is [string, string] => entry[1] !== null);
        const files = folderFiles(directory).filter((name) => !shown.some(([shownName]) => shownName === name));
        const workIds = linkedWorkIds(context, slug);
        const work = context.work as WorkService;
        const workLines = workIds
          .map((workId) => work.get(workId))
          .filter((record) => record !== null)
          .map((record) => `${record.id} [${gradeLabel(record)}] ${record.title}`);
        const decisions = ((context.decision as DecisionService | undefined)?.list() ?? [])
          .filter((decision) => decision.workId !== null && workIds.includes(decision.workId))
          .map(({ id, state, text }) => ({ id, state, text }));
        const hubDecisions = await hubDecisionsIn(context, texts[0]?.[1] ?? null);
        const decisionLines = [
          ...decisions.map((decision) => `${decision.id} [${decision.state}] ${decision.text}`),
          ...hubDecisions.map(hubLine),
        ];
        const state = topic?.state ?? "folder";
        return {
          data: { slug, state, directory, topic, files, workIds, decisions, hubDecisions },
          text: [
            headline(slug, state, directory),
            ...shown.map(([name, text]) => `--- ${name}\n${text.trimEnd()}`),
            files.length > 0 ? `--- files\n${files.join("\n")}` : null,
            workLines.length > 0 ? `--- work\n${workLines.join("\n")}` : null,
            decisionLines.length > 0 ? `--- decisions\n${decisionLines.join("\n")}` : null,
          ]
            .filter((line): line is string => line !== null)
            .join("\n"),
        };
      },
      {
        description: "Show one topic: SPEC.md, VERIFY.md and DECISIONS.md, its other files, linked work and decisions.",
        mutates: false,
        positionals: [{ name: "slug", required: true }],
      },
    ),
  );
}
