import { describe, expect, test } from "bun:test";
import { ago, cards, counts, pillState, progress, workRows } from "./model";
import { ASTRA, FIXTURE, FIXTURE_NOW, MAESTRO } from "./fixture";

describe("workRows", () => {
  test("orders parents before children, marks gated parents and checkpointed items", () => {
    const rows = workRows(MAESTRO);
    expect(rows.map((r) => r.work.id)).toEqual(["w15", "w21"]);
    expect(rows[0]).toMatchObject({ status: "gated", depth: 0 });
    expect(rows[1]).toMatchObject({ status: "resume", depth: 1 });
  });

  test("an open item with no gate and no checkpoint stays open", () => {
    expect(workRows(ASTRA).map((r) => r.status)).toEqual(["resume", "open"]);
  });
});

describe("cards", () => {
  test("one card per waiting decision and gated item, with a copyable command", () => {
    const list = cards(FIXTURE, FIXTURE_NOW);
    expect(list.map((c) => c.variant)).toEqual(["decision", "gated", "decision"]);
    expect(list.map((c) => c.command)).toEqual([
      "maestro decision lock d10",
      "maestro work list --parent w15",
      "maestro decision lock d4",
    ]);
    expect(list.map((c) => c.sub)).toEqual(["waiting", "policy-breakdown", "waiting · w3"]);
  });

  test("a waiting decision older than 24h is hot", () => {
    const later = new Date(FIXTURE_NOW.getTime() + 25 * 3600000);
    expect(cards([MAESTRO], later)[0]?.hot).toBe(true);
    expect(cards([MAESTRO], FIXTURE_NOW)[0]?.hot).toBe(false);
    expect(cards([ASTRA], FIXTURE_NOW)[0]?.hot).toBe(true);
  });
});

describe("pill", () => {
  test("counts aggregate across repos and owner cards win the state", () => {
    const c = counts(FIXTURE, cards(FIXTURE, FIXTURE_NOW));
    expect(c).toEqual({ open: 4, ready: 1, resume: 2, owner: 3 });
    expect(pillState(c)).toBe("owner");
    expect(pillState({ open: 1, ready: 0, resume: 1, owner: 0 })).toBe("working");
    expect(pillState({ open: 1, ready: 1, resume: 0, owner: 0 })).toBe("idle");
  });

  test("ready is an open item with no gate and no checkpoint", () => {
    expect(counts([ASTRA], []).ready).toBe(1);
    expect(counts([MAESTRO], []).ready).toBe(0);
  });

  test("progress counts done work the list no longer carries", () => {
    expect(progress(MAESTRO)).toEqual({ done: 5, total: 7, pct: 71 });
  });
});

test("ago rounds to minutes, hours, days", () => {
  const now = new Date("2026-08-25T12:00:00Z");
  expect(ago("2026-08-25T11:54:00Z", now)).toBe("6m");
  expect(ago("2026-08-25T09:00:00Z", now)).toBe("3h");
  expect(ago("2026-08-22T12:00:00Z", now)).toBe("3d");
  expect(ago(null, now)).toBe("");
});
