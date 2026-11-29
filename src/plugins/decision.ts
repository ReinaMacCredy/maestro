import { CliError, requiredPosition, type CliInvocation, type CliResult } from "../kernel/cli.ts";
import type { BuiltInPlugin, PluginContext } from "../kernel/loader.ts";
import { forwardToHub, hubId, isHubStore } from "./hub.ts";
import { retired } from "./retired.ts";
import type { WorkService } from "./work.ts";

const states = ["waiting", "locked", "superseded", "withdrawn"] as const;
type DecisionState = (typeof states)[number];
const needsOwnerReply = "a drafted decision always waits on the owner; drop --needs-owner";

export interface DecisionRecord {
  id: string;
  text: string;
  rationale: string | null;
  dissent: string | null;
  state: DecisionState;
  withdrawnAt: string | null;
  withdrawReason: string | null;
  parentId: string | null;
  workId: string | null;
  supersedesId: string | null;
  supersededById: string | null;
  createdAt: string;
  updatedAt: string;
}

interface DecisionRow {
  id: string;
  text: string;
  rationale: string | null;
  dissent: string | null;
  state: DecisionState;
  parent_id: string | null;
  work_id: string | null;
  supersedes_id: string | null;
  superseded_by_id: string | null;
  withdrawn_at: string | null;
  withdraw_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface DecisionService {
  get(id: string): DecisionRecord | null;
  list(): DecisionRecord[];
  lockedForWork(workId: string, limit: number): { decisions: DecisionRecord[]; total: number };
}

function fromRow(row: DecisionRow): DecisionRecord {
  return {
    id: row.id,
    text: row.text,
    rationale: row.rationale,
    dissent: row.dissent,
    state: row.state,
    withdrawnAt: row.withdrawn_at,
    withdrawReason: row.withdraw_reason,
    parentId: row.parent_id,
    workId: row.work_id,
    supersedesId: row.supersedes_id,
    supersededById: row.superseded_by_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getDecision(context: PluginContext, id: string): DecisionRecord | null {
  const row = context.store.database
    .query<DecisionRow, [string]>("SELECT * FROM decisions WHERE id = ?")
    .get(id);
  return row ? fromRow(row) : null;
}

function requireDecision(context: PluginContext, id: string): DecisionRecord {
  const decision = getDecision(context, id);
  if (!decision) throw new CliError("NOT_FOUND", `decision not found: ${id}`, { id });
  return decision;
}

function requireSupersessionTarget(context: PluginContext, id: string): DecisionRecord {
  const decision = requireDecision(context, id);
  if (decision.state === "withdrawn") {
    throw new CliError("INVALID_STATE", `${id} is withdrawn`);
  }
  if (decision.state !== "locked") {
    throw new CliError("INVALID_STATE", `${id} must be locked before superseding`);
  }
  return decision;
}

function option(invocation: CliInvocation, name: string): string | null {
  const value = invocation.options[name];
  return typeof value === "string" ? value : null;
}

// A ruling can run to a thousand characters; in a pane that is a wall (d823).
// Wrapping is a terminal courtesy only: piped output stays one line per field
// so rg and head keep finding whole phrases.
function wrap(line: string, width: number | null): string {
  if (width === null || line.length <= width) return line;
  const lines: string[] = [];
  let current = "";
  for (const word of line.split(" ")) {
    const indent = lines.length === 0 ? "" : "  ";
    if (current && `${indent}${current} ${word}`.length > width) {
      lines.push(`${indent}${current}`);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  lines.push(`${lines.length === 0 ? "" : "  "}${current}`);
  return lines.join("\n");
}

function format(decision: DecisionRecord): string {
  return formatDecision(decision, null);
}

export function formatDecision(decision: DecisionRecord, width: number | null): string {
  return [
    wrap(`${decision.id} [${decision.state}] ${decision.text}`, width),
    decision.rationale ? wrap(`rationale: ${decision.rationale}`, width) : null,
    decision.dissent ? wrap(`dissent: ${decision.dissent}`, width) : null,
    decision.withdrawReason ? wrap(`withdraw reason: ${decision.withdrawReason}`, width) : null,
    decision.parentId ? `parent: ${decision.parentId}` : null,
    decision.workId ? `work: ${decision.workId}` : null,
    decision.supersedesId ? `supersedes: ${decision.supersedesId}` : null,
    decision.supersededById ? `superseded by: ${decision.supersededById}` : null,
  ]
    .filter((value): value is string => value !== null)
    .join("\n");
}

export const decisionPlugin: BuiltInPlugin = {
  name: "decision",
  inject: ["work"],
  apply(context) {
    context.store.migrate(`
      CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('waiting', 'locked', 'superseded', 'withdrawn')),
        parent_id TEXT REFERENCES decisions(id),
        work_id TEXT REFERENCES work(id),
        supersedes_id TEXT REFERENCES decisions(id),
        superseded_by_id TEXT REFERENCES decisions(id),
        rationale TEXT,
        dissent TEXT,
        withdrawn_at TEXT,
        withdraw_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const service: DecisionService = {
      get: (id) => getDecision(context, id),
      list: () =>
        context.store.database
          .query<DecisionRow, []>(
            "SELECT * FROM decisions ORDER BY CAST(SUBSTR(id, 2) AS INTEGER)",
          )
          .all()
          .map(fromRow),
      lockedForWork: (workId, limit) => {
        const rows = context.store.database
          .query<DecisionRow, [string]>(
            `SELECT * FROM decisions
             WHERE work_id = ? AND state = 'locked'
             ORDER BY CAST(SUBSTR(id, 2) AS INTEGER) DESC`,
          )
          .all(workId);
        return { decisions: rows.slice(0, limit).map(fromRow), total: rows.length };
      },
    };
    context.effect(() => context.provide("decision", service));

    const insertDraft = (invocation: CliInvocation): DecisionRecord => {
      const text = requiredPosition(invocation, 0, "decision text");
      // A one-positional invocation naming an existing decision reads as an
      // edit that forgot its replacement text, and the create path cannot
      // tell it from a decision whose text is literally that id. It minted
      // one titled d727 beside the decision it meant to edit (w562).
      const named = getDecision(context, text);
      if (named) {
        const retire = named.state === "waiting"
          ? `maestro decision withdraw ${named.id} --reason "<why>" to drop it`
          : `maestro decision draft "<text>" --supersedes ${named.id} to retire it`;
        throw new CliError(
          "MISSING_ARGUMENT",
          `${named.id} already exists, so this reads as an edit with no replacement text; run: maestro decision draft ${named.id} "<replacement text>" to edit its text, maestro decision draft ${named.id} --rationale "<why>" to edit a field alone, or ${retire}`,
          { field: "replacement text", id: named.id, state: named.state },
        );
      }
      const rationale = option(invocation, "rationale");
      const dissent = option(invocation, "dissent");
      const parentId = option(invocation, "parent");
      const workId = option(invocation, "work");
      const supersedesId = option(invocation, "supersedes");
      if (parentId) requireDecision(context, parentId);
      if (workId) {
        const work = context.work as WorkService;
        if (!work.get(workId)) throw new CliError("NOT_FOUND", `work not found: ${workId}`);
      }
      if (supersedesId) {
        requireSupersessionTarget(context, supersedesId);
      }
      const now = new Date().toISOString();
      const id = context.store.nextCountedId("d", ["decisions"]);
      context.store.database
        .query(
          `INSERT INTO decisions
            (id, text, rationale, dissent, state, parent_id, work_id, supersedes_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          text,
          rationale,
          dissent,
          parentId,
          workId,
          supersedesId,
          now,
          now,
        );
      context.log.append({
        type: "decision.draft",
        entityType: "decision",
        entityId: id,
        payload: {
          text,
          parentId,
          workId,
          supersedesId,
        },
      });
      return service.get(id) as DecisionRecord;
    };

    const lockDraft = (id: string, suppliedDissent: string | null): DecisionRecord => {
      const decision = requireDecision(context, id);
      if (decision.state !== "waiting") {
        throw new CliError("INVALID_STATE", `${id} is ${decision.state}`);
      }
      const updatedAt = new Date().toISOString();
      if (decision.supersedesId) {
        const predecessor = requireDecision(context, decision.supersedesId);
        if (predecessor.state !== "locked") {
          throw new CliError(
            "SUPERSESSION_CONFLICT",
            `${id} cannot supersede ${predecessor.id}; ${predecessor.id} is already superseded by ${predecessor.supersededById ?? "another decision"}`,
            {
              id,
              predecessorId: predecessor.id,
              supersededById: predecessor.supersededById,
            },
          );
        }
        const superseded = context.store.database
          .query(
            `UPDATE decisions
             SET state = 'superseded', superseded_by_id = ?, updated_at = ?
             WHERE id = ? AND state = 'locked' AND superseded_by_id IS NULL`,
          )
          .run(id, updatedAt, predecessor.id);
        if (superseded.changes === 0) {
          const current = requireDecision(context, predecessor.id);
          throw new CliError(
            "SUPERSESSION_CONFLICT",
            `${id} cannot supersede ${predecessor.id}; ${predecessor.id} is already superseded by ${current.supersededById ?? "another decision"}`,
            {
              id,
              predecessorId: predecessor.id,
              supersededById: current.supersededById,
            },
          );
        }
        context.log.append({
          type: "decision.supersede",
          entityType: "decision",
          entityId: id,
          payload: { supersedesId: predecessor.id },
        });
      }
      const locked = context.store.database
        .query(
          "UPDATE decisions SET state = 'locked', dissent = ?, updated_at = ? WHERE id = ? AND state = 'waiting'",
        )
        .run(
          suppliedDissent ?? decision.dissent,
          updatedAt,
          id,
        );
      if (locked.changes === 0) {
        const current = requireDecision(context, id);
        throw new CliError("INVALID_STATE", `${id} is ${current.state}`);
      }
      context.log.append({
        type: "decision.lock",
        entityType: "decision",
        entityId: id,
      });
      return service.get(id) as DecisionRecord;
    };

    context.effect(() =>
      context.cli.register("decision add", (invocation): CliResult => {
        if (invocation.options["needs-owner"] !== undefined) throw retired("decision add --needs-owner", needsOwnerReply);
        const added = context.store.database
          .transaction(() => lockDraft(insertDraft(invocation).id, null))
          .immediate();
        return { data: { decision: added }, text: format(added) };
      }, {
        description: "Record a decision and lock it in one step.",
        flags: {
          "--rationale": { description: "Record why this decision was made.", value: true },
          "--dissent": { description: "Record the dissenting view.", value: true },
          "--parent": { description: "Attach this decision beneath a parent decision.", value: true },
          "--work": { description: "Link this decision to a work item.", value: true },
          "--supersedes": { description: "Supersede a locked decision with this one.", value: true },
          "--needs-owner": { hidden: true },
        },
        positionals: [{ name: "text", required: true }],
      }),
    );

    context.effect(() =>
      context.cli.register(
        "decision draft",
        (invocation): CliResult => {
          if (invocation.options["needs-owner"] !== undefined) throw retired("decision draft --needs-owner", needsOwnerReply);
          const first = requiredPosition(invocation, 0, "decision text");
          const second = invocation.positionals[1];
          const suppliedDissent = option(invocation, "dissent");
          const suppliedRationale = option(invocation, "rationale");
          // One positional naming an existing decision plus an edit field is an
          // edit that keeps the text; the same shape with no field is the
          // forgotten-replacement case below (w562, w587).
          const fieldEdit = second === undefined &&
            (suppliedRationale !== null || suppliedDissent !== null) &&
            getDecision(context, first) !== null;
          if (second !== undefined || fieldEdit) {
            // The edit UPDATE sets text, rationale and dissent;
            // these three were parsed and dropped in silence, so a supersession
            // could be typed, accepted and lost (w562).
            const links = ["supersedes", "parent", "work"].filter((name) =>
              option(invocation, name) !== null
            );
            if (links.length > 0) {
              const named = links.map((name) => `--${name}`).join(", ");
              throw new CliError(
                "INVALID_ARGUMENT",
                `${named} ${links.length === 1 ? "belongs" : "belong"} to a new draft, not to an edit of ${first}; an edit changes text, rationale and dissent only. Withdraw ${first} and draft the replacement with its links, or edit the text alone`,
                { id: first, options: links },
              );
            }
            const edit = context.store.database.transaction(() => {
              const existing = getDecision(context, first);
              if (!existing) {
                if (second === undefined) {
                  throw new CliError("NOT_FOUND", `decision not found: ${first}`, { id: first });
                }
                throw new CliError("UNKNOWN_ARGUMENT", `unknown argument: ${second}`, {
                  argument: second,
                });
              }
              const text = second === undefined
                ? existing.text
                : requiredPosition(invocation, 1, "replacement text");
              if (existing.state === "withdrawn") {
                throw new CliError("INVALID_STATE", `${existing.id} is withdrawn`, {
                  id: existing.id,
                  state: existing.state,
                });
              }
              if (existing.state !== "waiting") {
                throw new CliError(
                  "LOCKED_DECISION",
                  `${existing.id} is ${existing.state}; create a draft with --supersedes instead`,
                  { id: existing.id, state: existing.state },
                );
              }
              const rationale = suppliedRationale ?? existing.rationale;
              const dissent = suppliedDissent ?? existing.dissent;
              const updatedAt = new Date().toISOString();
              const updated = context.store.database
                .query(
                  `UPDATE decisions
                   SET text = ?, rationale = ?, dissent = ?, updated_at = ?
                   WHERE id = ? AND state = 'waiting'
                   RETURNING id`,
                )
                .get(
                  text,
                  rationale,
                  dissent,
                  updatedAt,
                  existing.id,
                ) as { id: string } | null;
              if (updated?.id !== existing.id) {
                throw new CliError(
                  "INVALID_STATE",
                  `${existing.id} changed while the edit was pending`,
                  { id: existing.id },
                );
              }
              context.log.append({
                type: "decision.draft",
                entityType: "decision",
                entityId: existing.id,
                payload: {
                  text,
                  edit: true,
                },
              });
              return {
                decision: service.get(existing.id) as DecisionRecord,
                previous: existing.text,
              };
            });
            const updated = edit.immediate();
            return {
              data: { decision: updated.decision, previous: updated.previous },
              text: `${format(updated.decision)}\nprevious: ${updated.previous}`,
            };
          }

          const created = context.store.database
            .transaction(() => insertDraft(invocation))
            .immediate();
          return { data: { decision: created }, text: format(created) };
        },
        {
          description: "Create or edit a decision that waits on the owner; the usual decision is recorded and locked in one step by decision add.",
          flags: {
            "--rationale": { description: "Record why this decision was made.", value: true },
            "--dissent": { description: "Record the dissenting view.", value: true },
            "--needs-owner": { hidden: true },
            "--parent": { description: "Attach this decision beneath a parent decision.", value: true },
            "--work": { description: "Link this decision to a work item.", value: true },
            "--supersedes": { description: "Supersede a locked decision with this one.", value: true },
          },
          positionals: [
            { name: "text-or-id", required: true },
            { name: "replacement", required: false },
          ],
          rootDescription: "Record durable decisions and their lifecycle.",
        },
      ),
    );

    context.effect(() =>
      context.cli.register("decision withdraw", (invocation): CliResult => {
        const id = requiredPosition(invocation, 0, "decision id");
        const reason = option(invocation, "reason");
        if (!reason?.trim()) {
          throw new CliError(
            "MISSING_ARGUMENT",
            `decision withdraw requires --reason <text>; run: maestro decision withdraw ${id} --reason "<why>"`,
            { command: `maestro decision withdraw ${id} --reason "<why>"`, id },
          );
        }
        const withdraw = context.store.database.transaction(() => {
          const decision = requireDecision(context, id);
          if (decision.state !== "waiting") {
            if (decision.state === "locked") {
              const command = `maestro decision add "<replacement>" --supersedes ${id}`;
              throw new CliError(
                "INVALID_STATE",
                `${id} is locked; locked decisions are retired with: ${command}`,
                { command, id, state: decision.state },
              );
            }
            if (decision.state === "superseded") {
              const successor = decision.supersededById;
              const command = `maestro decision show ${successor ?? id}`;
              throw new CliError(
                "INVALID_STATE",
                successor
                  ? `${id} is superseded by ${successor}; inspect the successor with: ${command}`
                  : `${id} is superseded; inspect it with: ${command}`,
                {
                  command,
                  id,
                  state: decision.state,
                  ...(successor ? { supersededById: successor } : {}),
                },
              );
            }
            throw new CliError("INVALID_STATE", `${id} is ${decision.state}`, {
              id,
              state: decision.state,
            });
          }
          const withdrawnAt = new Date().toISOString();
          context.store.database
            .query(
              `UPDATE decisions
               SET state = 'withdrawn', withdrawn_at = ?, withdraw_reason = ?, updated_at = ?
               WHERE id = ? AND state = 'waiting'`,
            )
            .run(withdrawnAt, reason, withdrawnAt, id);
          context.log.append({
            type: "decision.withdraw",
            entityType: "decision",
            entityId: id,
            payload: { reason },
          });
          return service.get(id) as DecisionRecord;
        });
        const withdrawn = withdraw.immediate();
        return { data: { decision: withdrawn }, text: format(withdrawn) };
      }, {
        description: "Withdraw a waiting decision that will not be locked.",
        flags: {
          "--reason": { description: "Record why the decision was withdrawn.", value: true },
        },
        positionals: [{ name: "id", required: true }],
      }),
    );

    context.effect(() =>
      context.cli.register("decision lock", (invocation): CliResult => {
        const id = requiredPosition(invocation, 0, "decision id");
        const suppliedDissent = option(invocation, "dissent");
        const locked = context.store.database
          .transaction(() => lockDraft(id, suppliedDissent))
          .immediate();
        return { data: { decision: locked }, text: format(locked) };
      }, {
        description: "Lock a waiting decision against further edits.",
        flags: {
          "--dissent": { description: "Record the dissenting view.", value: true },
        },
        positionals: [{ name: "id", required: true }],
      }),
    );

    context.effect(() =>
      context.cli.register("decision show", async (invocation): Promise<CliResult> => {
        const named = requiredPosition(invocation, 0, "decision id");
        const width = invocation.options.wide === true || !process.stdout.isTTY
          ? null
          : process.stdout.columns || 80;
        const hub = hubId(named);
        if (hub !== null && !isHubStore(context.store.path)) {
          const data = await forwardToHub<{ decision: DecisionRecord }>("decision show", [hub], { MAESTRO_READ_ONLY: "1" });
          return { data, text: formatDecision(data.decision, width) };
        }
        const decision = requireDecision(context, hub ?? named);
        return { data: { decision }, text: formatDecision(decision, width) };
      }, {
        description: "Show one decision and its links; long fields wrap for a terminal.",
        flags: { "--wide": { description: "Print every field on one raw line even in a terminal." } },
        mutates: false,
        positionals: [{ name: "id", required: true }],
      }),
    );

    context.effect(() =>
      context.cli.register(
        "decision list",
        (invocation): CliResult => {
          const workId = option(invocation, "work");
          const database = context.store.database;
          if (workId && !database.query("SELECT 1 FROM work WHERE id = ?").get(workId)) {
            throw new CliError("NOT_FOUND", `work not found: ${workId}; run: maestro work list`, {
              command: "maestro work list",
              id: workId,
            });
          }
          const state = option(invocation, "state");
          if (state !== null && !states.includes(state as DecisionState)) {
            throw new CliError("INVALID_VALUE", "--state takes waiting, locked, superseded or withdrawn", { state });
          }
          const total = database.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM decisions")
            .get()?.count ?? 0;
          const order = "ORDER BY CAST(SUBSTR(id, 2) AS INTEGER)";
          const filters = [
            ...(workId ? [{ sql: "work_id = ?", value: workId }] : []),
            ...(state ? [{ sql: "state = ?", value: state }] : []),
          ];
          const windowed = filters.length === 0 && invocation.options.all !== true;
          const rows = windowed
            ? database
                .query<DecisionRow, []>(
                  "SELECT * FROM decisions ORDER BY updated_at DESC, CAST(SUBSTR(id, 2) AS INTEGER) DESC LIMIT 20",
                )
                .all()
            : database
                .query<DecisionRow, string[]>(
                  `SELECT * FROM decisions ${filters.length > 0 ? `WHERE ${filters.map((filter) => filter.sql).join(" AND ")}` : ""} ${order}`,
                )
                .all(...filters.map((filter) => filter.value));
          const decisions = rows.map(fromRow);
          const lines = decisions.map((decision) =>
            `${decision.id} [${decision.state}] ${decision.text}` +
            (decision.withdrawReason ? ` | withdraw reason: ${decision.withdrawReason}` : "")
          );
          if (windowed && total > decisions.length) {
            lines.push(`showing ${decisions.length} of ${total}; maestro decision list --all`);
          }
          return { data: { decisions, total }, text: lines.join("\n") };
        },
        {
          description: "List the 20 most recently updated decisions, newest first, with the total.",
          flags: {
            "--all": { description: "List every decision in id order." },
            "--work": { description: "List the decisions linked to one work ID.", value: true },
            "--state": { description: "List every decision in one state (waiting, locked, superseded or withdrawn) in id order.", value: true },
          },
          mutates: false,
        },
      ),
    );
  },
};
