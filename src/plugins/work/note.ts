import {
  CliError,
  stringOption,
  requiredPosition,
  type CliInvocation,
  type CliResult,
} from "../../kernel/cli.ts";
import { existsSync, readFileSync } from "node:fs";
import type { PluginContext } from "../../kernel/loader.ts";
import { retired } from "../retired.ts";
import { requireWork, type NoteType } from "./records.ts";

const retiredPrefix = /^\s*(checkpoint|failed|grant|authority|authorization):/i;

function typedForm(id: string, prefix: string): string {
  if (prefix === "checkpoint") return `maestro work note ${id} --state "<text>" --next "<text>" [--avoid "<text>"]`;
  if (prefix === "failed") return `maestro work note ${id} --failed "<text>"`;
  return `maestro work note ${id} --authority "<text>"`;
}

export function registerWorkNote(context: PluginContext): void {
  context.effect(() =>
    context.cli.register("work note", async (invocation): Promise<CliResult> => {
      // A long body travels as a file so it never meets the shell's quoting or
      // its command guards; both paths below read the body as positional 1.
      const file = invocation.options.file;
      if (typeof file === "string") {
        if (invocation.positionals[1] !== undefined) {
          throw new CliError("INVALID_OPTION", "--file replaces the note text; give one or the other");
        }
        if (!existsSync(file)) throw new CliError("NOT_FOUND", `note file not found: ${file}`, { file });
        invocation.positionals[1] = readFileSync(file, "utf8").trimEnd();
      }
      return noteWork(invocation);
    }, {
      description: "Append a note to a work item: plain text, a checkpoint, a failed attempt or an authority.",
      flags: {
        "--file": {
          description: "Read the note body from this file instead of the text argument.",
          value: true,
        },
        "--state": { description: "Record a checkpoint: where the work stands (needs --next).", value: true },
        "--next": { description: "Record a checkpoint: the next step (needs --state).", value: true },
        "--avoid": { description: "Record a checkpoint: what not to repeat (with --state and --next).", value: true },
        "--failed": { description: "Record an attempt that did not work and why.", value: true },
        "--authority": { description: "Record what the owner allows on this item; it becomes the item's authority.", value: true },
      },
      positionals: [
        { name: "id", required: true },
        { name: "text", required: false },
      ],
    }),
  );

  function noteWork(invocation: CliInvocation): CliResult {
    const id = requiredPosition(invocation, 0, "work id");
    const state = stringOption(invocation, "state");
    const next = stringOption(invocation, "next");
    const avoid = stringOption(invocation, "avoid");
    const failed = stringOption(invocation, "failed");
    const authority = stringOption(invocation, "authority");
    const forms = [
      invocation.positionals[1] !== undefined,
      state !== undefined || next !== undefined || avoid !== undefined,
      failed !== undefined,
      authority !== undefined,
    ].filter(Boolean).length;
    if (forms > 1) {
      throw new CliError(
        "INVALID_OPTION",
        "work note takes one form per call: a text, --state with --next, --failed or --authority",
      );
    }
    let type: NoteType = "plain";
    let text: string;
    if (state !== undefined || next !== undefined || avoid !== undefined) {
      if (state === undefined || next === undefined) {
        const command = `maestro work note ${id} --state "<text>" --next "<text>"`;
        throw new CliError("MISSING_ARGUMENT", `a checkpoint needs both --state and --next; run: ${command}`, { command });
      }
      type = "checkpoint";
      text = [`state: ${state}`, `next: ${next}`, ...(avoid === undefined ? [] : [`avoid: ${avoid}`])].join("\n");
    } else if (failed !== undefined) {
      type = "failed";
      text = failed;
    } else if (authority !== undefined) {
      type = "authority";
      text = authority;
    } else {
      text = requiredPosition(invocation, 1, "note text");
      const prefix = retiredPrefix.exec(text)?.[1]?.toLowerCase();
      if (prefix !== undefined) {
        throw retired(`a "${prefix}:" note`, `record it with ${typedForm(id, prefix)}`);
      }
    }
    requireWork(context, id);
    const createdAt = new Date().toISOString();
    context.store.database.transaction(() => {
      context.store.database
        .query("INSERT INTO work_notes (work_id, type, text, created_at) VALUES (?, ?, ?, ?)")
        .run(id, type, text, createdAt);
      if (type === "checkpoint") {
        context.store.database
          .query(
            `UPDATE work SET checkpoint_state = ?, checkpoint_next = ?, checkpoint_avoid = ?, checkpoint_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(state ?? null, next ?? null, avoid ?? null, createdAt, createdAt, id);
      }
      if (type === "authority") {
        context.store.database
          .query("UPDATE work SET authority = ?, updated_at = ? WHERE id = ?")
          .run(text, createdAt, id);
      }
      context.log.append({
        type: "work.note",
        entityType: "work",
        entityId: id,
        payload: { type, text },
      });
    }).immediate();
    const shown = type === "plain" ? `note: ${text}` : `${type}: ${type === "checkpoint" ? text.replaceAll("\n", "; ") : text}`;
    return { data: { id, type, text }, text: `${id} ${shown}` };
  }
}
