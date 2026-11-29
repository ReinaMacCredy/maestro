// Read model over maestro CLI JSON envelopes (work list, decision list).
// Pure functions only; the app never mutates the store.

export type WorkState = "open" | "done" | "cancelled";

export interface Checkpoint {
  state: string | null;
  next: string | null;
  avoid: string | null;
  at: string;
}

export interface Work {
  id: string;
  title: string;
  state: WorkState;
  parentId: string | null;
  proofKind: "check" | "text" | "text-after-failed-check" | null;
  authority: string | null;
  checkpoint: Checkpoint | null;
  updatedAt: string;
  gate: Gate | null;
}

export interface Gate {
  origin: string;
  reason: string;
  command: string | null;
}

export interface WorkCounts {
  open: number;
  done: number;
  cancelled: number;
}

export interface Decision {
  id: string;
  text: string;
  rationale: string | null;
  state: "waiting" | "locked" | "superseded" | "withdrawn";
  workId: string | null;
  updatedAt: string;
}

export interface RepoSnapshot {
  repo: string;
  path: string;
  at: string;
  works: Work[];
  counts: WorkCounts;
  decisions: Decision[];
  error?: string;
}

export type RowStatus = WorkState | "gated" | "resume";

export interface WorkRow {
  work: Work;
  status: RowStatus;
  depth: number;
}

export type CardVariant = "decision" | "gated";

export interface Card {
  key: string;
  variant: CardVariant;
  repo: string;
  title: string;
  sub: string;
  body: string;
  command: string;
  at: string | null;
  hot: boolean;
}

export const DECISION_HOT_HOURS = 24;

export function ago(iso: string | null, now: Date): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
}

function status(work: Work): RowStatus {
  if (work.state !== "open") return work.state;
  return work.gate ? "gated" : work.checkpoint ? "resume" : "open";
}

/** Depth-first tree order (parents before children), preserving list order. */
export function workRows(repo: RepoSnapshot): WorkRow[] {
  const byParent = new Map<string | null, Work[]>();
  const ids = new Set(repo.works.map((w) => w.id));
  for (const w of repo.works) {
    const parent = w.parentId && ids.has(w.parentId) ? w.parentId : null;
    const list = byParent.get(parent) ?? [];
    list.push(w);
    byParent.set(parent, list);
  }
  const rows: WorkRow[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const work of byParent.get(parent) ?? []) {
      rows.push({ work, status: status(work), depth });
      visit(work.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

export function progress(repo: RepoSnapshot): { done: number; total: number; pct: number } {
  const { open, done, cancelled } = repo.counts;
  const total = open + done + cancelled;
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

export function cards(repos: RepoSnapshot[], now: Date): Card[] {
  const out: Card[] = [];
  for (const r of repos) {
    for (const d of r.decisions) {
      const hours = (now.getTime() - new Date(d.updatedAt).getTime()) / 3600000;
      out.push({
        key: `${r.repo}:decision:${d.id}`,
        variant: "decision",
        repo: r.repo,
        title: `${d.id} chờ lock`,
        sub: d.workId ? `waiting · ${d.workId}` : "waiting",
        body: d.rationale ? `${d.text}\n${d.rationale}` : d.text,
        command: `maestro decision lock ${d.id}`,
        at: d.updatedAt,
        hot: hours >= DECISION_HOT_HOURS,
      });
    }
    for (const w of r.works) {
      if (!w.gate) continue;
      out.push({
        key: `${r.repo}:gated:${w.id}`,
        variant: "gated",
        repo: r.repo,
        title: `${w.id} bị gate`,
        sub: w.gate.origin,
        body: w.gate.reason,
        command: w.gate.command || "maestro work list",
        at: null,
        hot: false,
      });
    }
  }
  return out;
}

export interface Counts {
  open: number;
  ready: number;
  resume: number;
  owner: number;
}

export function counts(repos: RepoSnapshot[], cardList: Card[]): Counts {
  const rows = repos.flatMap((r) => r.works.map(status));
  return {
    open: repos.reduce((n, r) => n + r.counts.open, 0),
    ready: rows.filter((s) => s === "open").length,
    resume: rows.filter((s) => s === "resume").length,
    owner: cardList.length,
  };
}

export type PillState = "idle" | "working" | "owner";

export function pillState(c: Counts): PillState {
  return c.owner ? "owner" : c.resume ? "working" : "idle";
}
