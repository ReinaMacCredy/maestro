import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { Panel } from "./components/Panel";
import { Pill } from "./components/Pill";
import { FIXTURE, FIXTURE_NOW } from "./fixture";
import { cards, counts, pillState } from "./model";

const cardList = cards(FIXTURE, FIXTURE_NOW);
const c = counts(FIXTURE, cardList);

describe("Panel", () => {
  const html = renderToString(
    <Panel repos={FIXTURE} cards={cardList} counts={c} now={FIXTURE_NOW} collapsed={new Set(["synara"])} onToggleRepo={() => {}} />,
  );

  test("renders every card with its command and a copy button, no approve actions", () => {
    expect(html).toContain('data-variant="decision"');
    expect(html).toContain('data-variant="gated"');
    expect(html).toContain("maestro decision lock d10");
    expect(html).toContain("maestro decision lock d4");
    expect((html.match(/class="copy"/g) ?? []).length).toBe(3);
    expect(html).not.toMatch(/Approve|Reject|Chấp nhận|Từ chối/);
  });

  test("renders one task-list per repo with tree rows, a gated marker and the checkpoint next step", () => {
    expect((html.match(/class="todo"/g) ?? []).length).toBe(3);
    expect(html).toContain('class="todoItem gated "');
    expect(html).toContain('class="todoItem resume child"');
    expect(html).toContain('<span class="todoNext">wire the Codex hook and rerun install</span>');
    expect((html.match(/class="todoNext"/g) ?? []).length).toBe(3);
    expect(html).toContain("Không có work đang theo dõi.");
    expect(html).toContain('aria-expanded="false" aria-label="Toggle synara"');
  });

  test("shows all-clear when nothing needs the human", () => {
    const quiet = renderToString(
      <Panel repos={[]} cards={[]} counts={{ open: 0, ready: 0, resume: 0, owner: 0 }} now={FIXTURE_NOW} collapsed={new Set()} configPath="/tmp/cfg.json" onToggleRepo={() => {}} />,
    );
    expect(quiet).toContain("Không có gì chờ bạn.");
    expect(quiet).toContain("Thêm đường dẫn repo vào &quot;repos&quot; trong /tmp/cfg.json");
  });
});

describe("Pill", () => {
  test("shows counts and hides the bang when nothing waits on the owner", () => {
    const hot = renderToString(<Pill counts={c} state={pillState(c)} pinned={false} expanded={false} onClick={() => {}} />);
    expect(hot).toContain('data-state="owner"');
    expect(hot).toContain("4</span> open");
    expect(hot).toContain("3</span> !");
    const calm = renderToString(<Pill counts={{ open: 2, ready: 1, resume: 1, owner: 0 }} state="working" pinned={true} expanded={true} onClick={() => {}} />);
    expect(calm).not.toContain("!");
    expect(calm).toContain('class="pin"');
  });
});

test("no auto-approve survives from the aicss source", async () => {
  const glob = new Bun.Glob("src/**/*.{ts,tsx,css}");
  for await (const file of glob.scan(".")) {
    if (file.includes(".test.")) continue;
    expect(await Bun.file(file).text()).not.toMatch(/AUTO_APPROVE|autoApprove/);
  }
});
