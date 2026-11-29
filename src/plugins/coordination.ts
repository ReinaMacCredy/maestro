import { resolve } from "node:path";
import { CliError, type CliResult } from "../kernel/cli.ts";
import type { Disposer } from "../kernel/events.ts";
import type { BuiltInPlugin } from "../kernel/loader.ts";
import type { DecisionService } from "./decision.ts";
import { oneLine } from "./observability.ts";
import { latestCheckpoints, type WorkService } from "./work.ts";
import { driftAdvisory } from "./lifecycle.ts";
import { isRoom } from "./room.ts";

type BriefContributor = (event: string) => string | Promise<string>;

interface BriefEntry {
  contributor: BriefContributor;
  events?: string[];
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

const briefItems = 3;

export const coordinationPlugin: BuiltInPlugin = {
  name: "coordination",
  inject: ["work"],
  apply(context) {
    const brief = new BriefService();
    const work = context.work as WorkService;
    context.effect(() => context.provide("brief", brief));

    context.effect(() =>
      brief.register(
        () =>
          [
            'maestro: track work with maestro work add "<title>"; read or resume it with maestro work show <id>; close it with maestro work done <id> --check "<command>" or --proof "<text>"; maestro work list shows what is open',
            "  files made while discussing or researching go in the folder maestro topic path <slug> prints",
            "  SPEC.md and VERIFY.md for high-risk scope, coordinated writers or the user's ask: maestro topic open <slug> --work <workId>",
            "  a finding is a note or a report, never a new work item; rules: ~/maestro/WORKFLOW.md",
          ].join("\n"),
        { events: ["SessionStart"] },
      ),
    );
    context.effect(() =>
      brief.register(
        () => {
          const open = work.list().filter((item) => item.state === "open").map((item) => item.id);
          const checkpoints = [...latestCheckpoints(context.store.database, open)];
          if (checkpoints.length === 0) return "";
          const rest = checkpoints.length - briefItems;
          return [
            ...checkpoints.slice(0, briefItems).map(([id, checkpoint]) => `${id} next: ${checkpoint.next || "none recorded"}`),
            ...(rest > 0 ? [`+${rest} more open work items with a checkpoint; maestro work list`] : []),
          ].join("\n");
        },
        { events: ["SessionStart"] },
      ),
    );
    context.effect(() =>
      brief.register(
        () => {
          const decisions = context.decision as DecisionService | undefined;
          const waiting = decisions?.list().filter((decision) => decision.state === "waiting") ?? [];
          const rest = waiting.length - briefItems;
          return [
            ...waiting.slice(0, briefItems).map((decision) => `${decision.id} waits on the owner: ${oneLine(decision.text, 120)}`),
            ...(rest > 0 ? [`+${rest} more decisions wait on the owner; maestro decision list --state waiting`] : []),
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
      context.cli.register(
        "hook record",
        async (invocation): Promise<CliResult> => {
          const event = invocation.options.event;
          if (typeof event !== "string") {
            throw new CliError("MISSING_ARGUMENT", "missing hook event");
          }
          // d875: a repo installed before d875 keeps firing PreToolUse on Agent|Task until its next install.
          if (event === "PreToolUse") return { data: {}, text: "" };
          context.log.append({ type: "hook.record", payload: { event } });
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
