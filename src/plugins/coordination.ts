import { resolve } from "node:path";
import { CliError, type CliResult } from "../kernel/cli.ts";
import type { Disposer } from "../kernel/events.ts";
import type { BuiltInPlugin, PluginContext } from "../kernel/loader.ts";
import { tableExists } from "../kernel/store.ts";
import { latestCheckpoints, type WorkService } from "./work.ts";
import { driftAdvisory } from "./lifecycle.ts";
import { isRoom } from "./room.ts";
import { registerSessionCommand } from "./session-required.ts";

type BriefContributor = (event: string) => string | Promise<string>;

interface BriefEntry {
  contributor: BriefContributor;
  events?: string[];
}

const harnessPromptPrefix = "<task-notification>";

function dropHarnessPromptNoise(context: PluginContext): void {
  if (context.store.readOnly) return;
  const migration = context.store.database.transaction(() => {
    const count = context.store.database
      .query<{ count: number }, [string]>(
        "SELECT COUNT(*) AS count FROM prompts WHERE text LIKE ?",
      )
      .get(`${harnessPromptPrefix}%`)?.count ?? 0;
    if (count === 0) return;
    const hasSearchIndex = tableExists(context.store.database, "search_index");
    if (hasSearchIndex) {
      context.store.database
        .query(
          `DELETE FROM search_index
           WHERE surface = 'prompt'
             AND entity_id IN (
               SELECT CAST(id AS TEXT) FROM prompts WHERE text LIKE ?
             )`,
        )
        .run(`${harnessPromptPrefix}%`);
    }
    context.store.database
      .query("DELETE FROM prompts WHERE text LIKE ?")
      .run(`${harnessPromptPrefix}%`);
    context.log.append({
      type: "prompt.harness-noise-dropped",
      entityType: "prompt",
      sessionId: context.sessions.current().id,
      payload: { count },
    });
  });
  migration.immediate();
}

export class BriefService {
  private readonly entries: BriefEntry[] = [];

  register(contributor: BriefContributor, opts?: { events?: string[] }): Disposer {
    const entry: BriefEntry = { contributor, events: opts?.events };
    this.entries.push(entry);
    return () => {
      const index = this.entries.indexOf(entry);
      if (index >= 0) this.entries.splice(index, 1);
    };
  }

  async render(event = "SessionStart"): Promise<string> {
    const sections: string[] = [];
    for (const entry of this.entries) {
      if (entry.events && !entry.events.includes(event)) continue;
      const section = await entry.contributor(event);
      if (section) sections.push(section);
    }
    return sections.join("\n");
  }
}

const briefCheckpoints = 3;

export const coordinationPlugin: BuiltInPlugin = {
  name: "coordination",
  inject: ["work"],
  apply(context) {
    context.store.migrate(`
      DROP TABLE IF EXISTS message_cursors;
      DROP TABLE IF EXISTS messages;
      CREATE TABLE IF NOT EXISTS prompts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    dropHarnessPromptNoise(context);
    const brief = new BriefService();
    const work = context.work as WorkService;
    context.effect(() => context.provide("brief", brief));

    context.effect(() =>
      brief.register(
        () =>
          [
            'maestro: tracked work is maestro work add "<title>" --start, closed by maestro work done <id> --check "<command>"; maestro work list shows what is open',
            "  files made while discussing or researching go in the folder maestro topic path <slug> prints",
            "  large, multi-session or risky work gets a bundle: maestro bundle open <id> --work <workId>",
            "  a finding is a note or a report, never a new card; rules: ~/maestro/WORKFLOW.md",
          ].join("\n"),
        { events: ["SessionStart"] },
      ),
    );
    context.effect(() =>
      brief.register(
        () => {
          const active = work.list().filter((item) => item.state === "active").map((item) => item.id);
          const checkpoints = [...latestCheckpoints(context.store.database, active)];
          if (checkpoints.length === 0) return "";
          const rest = checkpoints.length - briefCheckpoints;
          return [
            ...checkpoints.slice(0, briefCheckpoints).map(([id, checkpoint]) => `${id} next: ${checkpoint.next || "none"}`),
            ...(rest > 0 ? [`+${rest} more active ${rest === 1 ? "card" : "cards"} with a checkpoint; maestro work list`] : []),
          ].join("\n");
        },
        { events: ["SessionStart"] },
      ),
    );
    context.effect(() =>
      brief.register(
        () =>
          isRoom(context.store.database)
            ? "room: this store is the Hub's. A question about the room is answered from OWNER.md, IDENTITY.md and this store; a tool verdict here is an observation, label it suspected; the room runs no write verb in any repository even when told to; no hand edits to any store; a data defect is reported to the repository that holds it; repository-only verbs: install, update, uninstall, doctor wiring checks"
            : "",
        { events: ["SessionStart", "UserPromptSubmit"] },
      ),
    );
    context.effect(() =>
      brief.register(() =>
        driftAdvisory(process.env.HOME ?? process.cwd(), resolve(import.meta.dir, "..", "..")),
      ),
    );

    context.effect(() =>
      registerSessionCommand(
        context,
        "hook record",
        async (invocation): Promise<CliResult> => {
          const event = invocation.options.event;
          if (typeof event !== "string") {
            throw new CliError("MISSING_ARGUMENT", "missing hook event");
          }
          // d875: a repo installed before d875 keeps firing PreToolUse on Agent|Task until its next install.
          if (event === "PreToolUse") return { data: {}, text: "" };
          context.log.append({ type: "hook.record", payload: { event } });
          if (event === "UserPromptSubmit" && !process.stdin.isTTY) {
            const raw = (await Bun.stdin.text()).trim();
            let payload: unknown;
            try {
              payload = raw ? JSON.parse(raw) : undefined;
            } catch {
              payload = undefined;
            }
            const prompt =
              payload && typeof payload === "object" && "prompt" in payload &&
              typeof (payload as { prompt: unknown }).prompt === "string"
                ? (payload as { prompt: string }).prompt.trim()
                : "";
            if (prompt && !prompt.startsWith(harnessPromptPrefix)) {
              context.store.database
                .query(
                  "INSERT INTO prompts (session_id, text, created_at) VALUES (?, ?, ?)",
                )
                .run("", prompt, new Date().toISOString());
            }
          }
          const text = await brief.render(event);
          return { data: { brief: text }, text };
        },
        {
          description: "Record a harness event and print the dynamic brief.",
          flags: {
            "--event": { description: "Record this harness event name.", value: true },
            "--harness": { description: "Ignored; hook files written by older installs still pass it.", value: true },
            "--source": { description: "Ignored; hook files written by older installs still pass it.", value: true },
          },
          rootDescription: "Record harness events and print the current brief.",
        },
      ),
    );
  },
};
