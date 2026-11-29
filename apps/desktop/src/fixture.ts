import type { Checkpoint, RepoSnapshot, Work } from "./model";

// Store snapshot from 2026-08-25 (maestro) plus one synthetic repo carrying an
// old waiting decision so every card variant renders. Used by tests and by
// `vite dev` outside Tauri.
export const FIXTURE_NOW = new Date("2026-08-25T11:40:00Z");

const w = (id: string, title: string, parentId: string | null, extra: Partial<Work> = {}): Work => ({
  id,
  title,
  state: "open",
  parentId,
  proofKind: null,
  authority: null,
  checkpoint: null,
  updatedAt: "2026-08-25T11:37:13.571Z",
  gate: null,
  ...extra,
});

const checkpoint = (state: string, next: string): Checkpoint => ({ state, next, avoid: null, at: "2026-08-25T11:30:00Z" });

export const MAESTRO: RepoSnapshot = {
  repo: "maestro",
  path: "/Users/reinamaccredy/Code/maestro",
  at: "2026-08-25T11:39:59Z",
  works: [
    w("w15", "SLP doctrine adoption: envelope/handback, evidence layers, supervisor", null, {
      gate: {
        origin: "policy-breakdown",
        reason: "w15 has open children: w21; finish them first: maestro work list --parent w15",
        command: "maestro work list --parent w15",
      },
      checkpoint: checkpoint("split into D-items", "finish w21, then close the parent"),
    }),
    w("w21", "D3 PostToolUse delivery: install wires the event for both harnesses", "w15", {
      checkpoint: checkpoint("Claude hook wired", "wire the Codex hook and rerun install"),
    }),
  ],
  counts: { open: 2, done: 5, cancelled: 0 },
  decisions: [
    {
      id: "d10",
      text: "desktop shell: Tauri v2, macOS + Windows, pill anchored bottom-center of work_area",
      rationale: "Windows in scope drops the Swift shell; Electron rejected on ~150MB idle for a pill.",
      state: "waiting",
      workId: null,
      updatedAt: "2026-08-25T11:31:00Z",
    },
  ],
};

export const ASTRA: RepoSnapshot = {
  repo: "astra",
  path: "/Users/reinamaccredy/Code/astra",
  at: "2026-08-25T11:39:59Z",
  works: [
    w("w3", "plugin-engine: hot-reload SLP plugins without restart", null, {
      checkpoint: checkpoint("loader swaps modules", "keep plugin state across a reload"),
    }),
    w("w4", "web-debug recipe: capture console + network in one bundle", null),
  ],
  counts: { open: 2, done: 0, cancelled: 0 },
  decisions: [
    {
      id: "d4",
      text: "plugin reload keeps state in the host, not the plugin",
      rationale: null,
      state: "waiting",
      workId: "w3",
      updatedAt: "2026-08-23T09:00:00Z",
    },
  ],
};

export const SYNARA: RepoSnapshot = {
  repo: "synara",
  path: "/Users/reinamaccredy/Code/synara",
  at: "2026-08-25T11:39:59Z",
  works: [],
  counts: { open: 0, done: 0, cancelled: 0 },
  decisions: [],
};

export const FIXTURE: RepoSnapshot[] = [MAESTRO, ASTRA, SYNARA];
