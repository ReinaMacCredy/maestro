import { expect, test } from "bun:test";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostEnvironment, idFrom, prepareInstallFixture, runCli, withFixture } from "./helpers.ts";

test("91 an empty work list points at work add", async () => {
  await withFixture(async (fixture) => {
    const empty = await runCli(fixture, ["work", "list"]);
    expect(empty.exitCode).toBe(0);
    expect(empty.stdout).toContain("no tracked work");
    expect(empty.stdout).toContain('maestro work add "<title>"');
  });
});

test("92 gate envelope carries origin without a duplicated reason", async () => {
  await withFixture(async (fixture) => {
    const gated = idFrom(await runCli(fixture, ["work", "add", "gated root"]));
    const blocked = await runCli(fixture, ["work", "done", gated]);
    expect(blocked.exitCode).not.toBe(0);
    const gateError = (JSON.parse(blocked.stderr) as { error: Record<string, unknown> }).error;
    expect(gateError.code).toBe("GATE_BLOCKED");
    expect(gateError.origin).toBe("policy-proof");
    expect(typeof gateError.message).toBe("string");
    expect("reason" in gateError).toBe(false);
    expect("command" in gateError).toBe(false);
  });
});


test("93 breakdown structure is visible: show lists children, list indents them and gates the parent", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(await runCli(fixture, ["work", "add", "parent feature"]));
    const child = idFrom(
      await runCli(fixture, ["work", "add", "child task", "--parent", parent]),
    );

    const show = await runCli(fixture, ["work", "show", parent]);
    expect(show.exitCode).toBe(0);
    expect(show.stdout).toContain(`children:\n  ${child} [open] child task`);

    const list = await runCli(fixture, ["work", "list"]);
    expect(list.exitCode).toBe(0);
    expect(list.stdout).toContain(`${parent} [open] parent feature`);
    expect(list.stdout).toContain(`\n  ${child} [open] child task`);

    const listed = await runCli(fixture, ["work", "list", "--json"]);
    const works = (JSON.parse(listed.stdout).data as {
      works: Array<{ gate: { origin: string } | null; id: string }>;
    }).works;
    expect(works.filter((work) => work.gate === null).map((work) => work.id)).toEqual([child]);
    expect(works.filter((work) => work.gate !== null).map((work) => work.id)).toEqual([parent]);
    expect(works.find((work) => work.id === parent)?.gate?.origin).toBe("policy-breakdown");
  });
});

test("94 a parent with open children cannot complete", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(await runCli(fixture, ["work", "add", "parent feature"]));
    const child = idFrom(
      await runCli(fixture, ["work", "add", "child task", "--parent", parent]),
    );

    const done = await runCli(fixture, ["work", "done", parent, "--proof", "done"]);
    expect(done.exitCode).not.toBe(0);
    const doneError = (JSON.parse(done.stderr) as { error: Record<string, unknown> }).error;
    expect(doneError.code).toBe("GATE_BLOCKED");
    expect(doneError.origin).toBe("policy-breakdown");
    expect(String(doneError.message)).toContain(child);
    expect(String(doneError.message)).toContain(`maestro work show ${child}`);

    expect(
      (await runCli(fixture, ["work", "done", child, "--proof", "child done"])).exitCode,
    ).toBe(0);
    expect((await runCli(fixture, ["work", "done", parent, "--proof", "done"])).exitCode).toBe(0);
  });
});


test("96 [lint] public docs name the stderr JSON failure envelope", async () => {
  const root = join(import.meta.dir, "..");
  const readme = await readFile(join(root, "README.md"), "utf8");
  const troubleshooting = await readFile(
    join(root, "site", "src", "content", "docs", "troubleshooting.md"),
    "utf8",
  );
  for (const text of [readme, troubleshooting]) {
    expect(text).toContain("JSON error envelope");
    expect(text).toContain("stderr");
  }
});

test("97 [lint] maestro-work points at the close rule, which names the text evidence form", async () => {
  const skill = await Bun.file(join(import.meta.dir, "..", "src", "plugins", "skills", "maestro-work", "SKILL.md")).text();
  const workflow = await Bun.file(join(import.meta.dir, "..", "src", "plugins", "resources", "WORKFLOW.md")).text();
  expect(skill).toContain("(~/maestro/WORKFLOW.md#completion-and-delivery)");
  expect(workflow).toContain("## Completion and delivery");
  expect(workflow.replaceAll(/\s+/g, " ")).toContain("A `--proof` close after a failed check is stamped as text after a failed check.");
});



test("100 completing already-done work fails INVALID_STATE, not a lease dead-end", async () => {
  await withFixture(async (fixture) => {
    const item = idFrom(
      await runCli(fixture, ["work", "add", "one shot"]),
    );
    expect((await runCli(fixture, ["work", "done", item, "--proof", "done"])).exitCode).toBe(0);

    const again = await runCli(fixture, ["work", "done", item, "--proof", "again"]);
    expect(again.exitCode).not.toBe(0);
    const error = (JSON.parse(again.stderr) as { error: Record<string, unknown> }).error;
    expect(error.code).toBe("INVALID_STATE");
    expect(String(error.message)).toContain("already done");
    expect(String(error.message)).not.toContain("work start");
  });
});

test("101 NOT_FOUND names the listing command", async () => {
  await withFixture(async (fixture) => {
    const missing = await runCli(fixture, ["work", "show", "w99"]);
    expect(missing.exitCode).not.toBe(0);
    const error = (JSON.parse(missing.stderr) as { error: Record<string, unknown> }).error;
    expect(error.code).toBe("NOT_FOUND");
    expect(String(error.message)).toContain("run: maestro work list");
    expect(error.command).toBe("maestro work list");
  });
});

test("102 UNKNOWN_FLAG names the help command for its verb", async () => {
  await withFixture(async (fixture) => {
    const bogus = await runCli(fixture, ["work", "list", "--bogus"]);
    expect(bogus.exitCode).not.toBe(0);
    const error = (JSON.parse(bogus.stderr) as { error: Record<string, unknown> }).error;
    expect(error.code).toBe("UNKNOWN_FLAG");
    expect(String(error.message)).toContain("run: maestro help work");
    expect(error.command).toBe("maestro help work");
  });
});

// d855 rule 6: a mistyped --seat-token=<value> echoed the value in the
// unknown-flag error, so the error redacts everything after the first =.
// The parser stops at the first unknown flag, so each flag gets its own run;
// the value is pinned absent from the message, the flag field and both streams.
test("102b UNKNOWN_FLAG redacts a value glued to the flag with = in the message and the flag field on stdout and stderr", async () => {
  await withFixture(async (fixture) => {
    for (const [flag, value] of [["--seat-token=", "abc123secret"], ["--foo=", "bar"]] as const) {
      const glued = await runCli(fixture, ["install", `${flag}${value}`]);
      expect({ flag, exitCode: glued.exitCode }).toEqual({ flag, exitCode: 2 });
      const error = (JSON.parse(glued.stderr) as { error: Record<string, unknown> }).error;
      expect({ flag, code: error.code }).toEqual({ flag, code: "UNKNOWN_FLAG" });
      expect(String(error.message)).toContain(flag);
      expect(String(error.message)).not.toContain(value);
      expect(error.flag).toBe(flag);
      expect(String(error.flag)).not.toContain(value);
      expect(glued.stdout).not.toContain(value);
      expect(glued.stderr).not.toContain(value);
    }
  });
});

// SEC-7 (d855): --seat-token takes no value, so `maestro install --seat-token
// <token>` made the token a positional and UNKNOWN_ARGUMENT echoed it.
test("102c UNKNOWN_ARGUMENT never echoes a positional that follows a valueless flag, naming the flag instead", async () => {
  await withFixture(async (fixture) => {
    const spaced = await runCli(fixture, ["decision", "list", "--all", "sk-ant-oat01-SEC7-fixture"]);
    expect(spaced.exitCode).toBe(2);
    const error = (JSON.parse(spaced.stderr) as { error: Record<string, unknown> }).error;
    expect(error.code).toBe("UNKNOWN_ARGUMENT");
    expect(String(error.message)).toContain("--all");
    expect(String(error.message)).toContain("takes no value");
    expect(error.after).toBe("--all");
    expect("argument" in error).toBe(false);
    expect(spaced.stdout).not.toContain("SEC7");
    expect(spaced.stderr).not.toContain("SEC7");

    const plain = await runCli(fixture, ["install", "stray"]);
    expect(plain.exitCode).toBe(2);
    const plainError = (JSON.parse(plain.stderr) as { error: Record<string, unknown> }).error;
    expect(plainError.code).toBe("UNKNOWN_ARGUMENT");
    expect(plainError.argument).toBe("stray");
  });
});

test("103 plugin list states what each policy requires", async () => {
  await withFixture(async (fixture) => {
    const list = await runCli(fixture, ["plugin", "list", "--json"]);
    expect(list.exitCode).toBe(0);
    const plugins = (JSON.parse(list.stdout) as {
      data: { plugins: Array<{ name: string; requires?: string }> };
    }).data.plugins;
    const requiresFor = (name: string) =>
      plugins.find((plugin) => plugin.name === name)?.requires ?? "";
    expect(requiresFor("policy-proof")).toContain("--check");
    expect(requiresFor("policy-proof")).toContain("--proof");
    expect(requiresFor("policy-breakdown")).toContain("every open child holds its parent");

    const text = await runCli(fixture, ["plugin", "list"]);
    expect(text.stdout).toContain("every open child holds its parent");
    expect(text.stdout).toContain("--check");
  });
});

test("107 install reports harness wiring and names the legacy managed block only when it removed one", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    const installed = await runCli(fixture, ["install", "--hooks"], { PATH: path });
    expect(installed.exitCode).toBe(0);
    expect(installed.stdout).toContain(".claude/hooks/");
    expect(installed.stdout).toContain(".codex/hooks/");
    expect(installed.stdout).not.toContain("managed block");
    expect(await Bun.file(join(fixture.repo, "AGENTS.md")).exists()).toBe(false);
    expect(await Bun.file(join(fixture.repo, "CLAUDE.md")).exists()).toBe(false);

    await writeFile(join(fixture.repo, "AGENTS.md"), "owner text\n\n<!-- maestro:begin -->\nold mirror\n<!-- maestro:end -->\n");
    const again = await runCli(fixture, ["install", "--hooks"], { PATH: path });
    expect(again.exitCode).toBe(0);
    expect(again.stdout).toContain("\nremoved the legacy maestro managed block from AGENTS.md\n");
    expect(again.stdout).not.toContain("CLAUDE.md");
    expect(await readFile(join(fixture.repo, "AGENTS.md"), "utf8")).toBe("owner text\n");
  });
});

test("108 help documents the gates work list shows", async () => {
  await withFixture(async (fixture) => {
    const help = await runCli(fixture, ["help", "work"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("List open work with the gate that holds each parent");
  });
});

test("109 any session cancels open work another session added", async () => {
  await withFixture(async (fixture) => {
    const current = {
      MAESTRO_SESSION_ID: "current-session",
      MAESTRO_SESSION_PID: String(process.pid),
    };
    const peer = {
      MAESTRO_SESSION_ID: "other-session",
      MAESTRO_SESSION_PID: String(process.pid),
    };
    const open = idFrom(
      await runCli(fixture, ["work", "add", "abandoned attempt"], current),
    );
    const abandoned = await runCli(
      fixture,
      ["work", "cancel", open, "--reason", "approach is invalid"],
      peer,
    );
    expect(abandoned.exitCode).toBe(0);
    const shown = await runCli(fixture, ["work", "show", open], current);
    expect(shown.stdout).toContain(`[cancelled] abandoned attempt`);
    expect(shown.stdout).toContain("cancel reason: approach is invalid");
  });
});


test("110 terminal parents refuse new children and point at top-level work", async () => {
  await withFixture(async (fixture) => {
    const done = idFrom(await runCli(fixture, ["work", "add", "finished parent"]));
    expect((await runCli(fixture, ["work", "done", done, "--proof", "finished"])).exitCode).toBe(0);

    const cancelled = idFrom(
      await runCli(fixture, ["work", "add", "cancelled parent"]),
    );
    expect(
      (await runCli(fixture, ["work", "cancel", cancelled, "--reason", "obsolete"])).exitCode,
    ).toBe(0);

    for (const [parent, state] of [[done, "done"], [cancelled, "cancelled"]] as const) {
      const child = await runCli(fixture, [
        "work",
        "add",
        `child of ${state}`,
        "--parent",
        parent,
      ]);
      expect(child.exitCode).not.toBe(0);
      const error = (JSON.parse(child.stderr) as { error: { code: string; message: string } }).error;
      expect(error.code).toBe("INVALID_STATE");
      expect(error.message).toContain(state);
      expect(error.message).toContain("top-level work");
    }

    const list = await runCli(fixture, ["work", "list"]);
    expect(list.stdout).not.toContain("child of done");
    expect(list.stdout).not.toContain("child of cancelled");
  });
});

test("111 work show renders recorded notes", async () => {
  await withFixture(async (fixture) => {
    const id = idFrom(await runCli(fixture, ["work", "add", "learning loop"]));
    expect((await runCli(fixture, ["work", "note", id, "first correction"])).exitCode).toBe(0);
    expect((await runCli(fixture, ["work", "note", id, "second correction"])).exitCode).toBe(0);

    const shown = await runCli(fixture, ["work", "show", id]);
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain("note: first correction");
    expect(shown.stdout).toContain("note: second correction");
  });
});

test("112 help documents --json on every command, read and write alike", async () => {
  await withFixture(async (fixture) => {
    const supported = [
      ["decision", "lock"],
      ["search"],
      ["work", "list"],
      ["work", "show"],
      ["decision", "list"],
      ["recipe", "list"],
      ["plugin", "list"],
    ];
    for (const command of supported) {
      const help = await runCli(fixture, ["help", ...command]);
      expect(help.exitCode).toBe(0);
      expect(help.stdout).toContain("--json");
    }
  });
});

test("114 decision help shows draft usage and an edit persists the revised title", async () => {
  await withFixture(async (fixture) => {
    const help = await runCli(fixture, ["help", "decision"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("usage: maestro decision draft <text-or-id> [replacement]");

    const created = await runCli(fixture, ["decision", "draft", "initial direction"]);
    expect(created.exitCode).toBe(0);
    const id = created.stdout.match(/\bd\d+\b/)?.[0] ?? "";
    const edited = await runCli(fixture, ["decision", "draft", id, "revised direction"]);
    expect(edited.exitCode).toBe(0);
    expect(edited.stdout).toContain("revised direction");
    expect(edited.stdout).toContain("previous: initial direction");
    const listed = await runCli(fixture, ["decision", "list", "--json"]);
    expect(listed.exitCode).toBe(0);
    const decisions = (JSON.parse(listed.stdout) as {
      data: { decisions: Array<{ id: string; text: string }> };
    }).data.decisions;
    expect(decisions.find((decision) => decision.id === id)?.text).toBe("revised direction");
  });
});

test("116 repository install from the installed runtime avoids machine-global writes", async () => {
  await withFixture(async (fixture) => {
    const { path, shim } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);

    const runtimeRoot = join(fixture.home, ".maestro", "runtime");
    const runtimeCli = join(runtimeRoot, "bin", "maestro.ts");
    const stamp = join(runtimeRoot, ".maestro-install.json");
    const secondRepo = join(fixture.root, "second-repo");
    await mkdir(secondRepo, { recursive: true });
    const stampBefore = await readFile(stamp, "utf8");
    const shimBefore = await readFile(shim, "utf8");

    await chmod(stamp, 0o444);
    await chmod(shim, 0o444);
    try {
      const child = Bun.spawn([process.execPath, runtimeCli, "install", "--hooks"], {
        cwd: secondRepo,
        env: {
          ...hostEnvironment(),
          HOME: fixture.home,
          PATH: path,
          MAESTRO_SESSION_ID: "installed-runtime-test",
          MAESTRO_SESSION_PID: String(process.pid),
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);

      expect(exitCode).toBe(0);
      expect(stderr).toBe("");
      expect(stdout).toContain("maestro installed for");
      expect(await readFile(stamp, "utf8")).toBe(stampBefore);
      expect(await readFile(shim, "utf8")).toBe(shimBefore);
      expect(await Bun.file(join(secondRepo, "AGENTS.md")).exists()).toBe(false);
      expect(await Bun.file(join(secondRepo, "CLAUDE.md")).exists()).toBe(false);
      expect(await Bun.file(join(secondRepo, ".claude", "hooks", "maestro-record.ts")).exists())
        .toBe(true);
    } finally {
      if (await Bun.file(stamp).exists()) await chmod(stamp, 0o644);
      if (await Bun.file(shim).exists()) await chmod(shim, 0o755);
    }
  });
});

test("117 work list tells a closed ledger and open work apart from an empty one", async () => {
  await withFixture(async (fixture) => {
    const done = idFrom(await runCli(fixture, ["work", "add", "finished"]));
    expect((await runCli(fixture, ["work", "done", done, "--proof", "finished"])).exitCode).toBe(0);

    const doneOnly = await runCli(fixture, ["work", "list"]);
    expect(doneOnly.exitCode).toBe(0);
    expect(doneOnly.stdout).toBe("1 done (1 by text) not shown; maestro work list --all\n");

    const cancelled = idFrom(
      await runCli(fixture, ["work", "add", "abandoned"]),
    );
    expect(
      (await runCli(fixture, ["work", "cancel", cancelled, "--reason", "obsolete"])).exitCode,
    ).toBe(0);
    const mixedTerminal = await runCli(fixture, ["work", "list"]);
    expect(mixedTerminal.stdout).toBe("1 done (1 by text), 1 cancelled not shown; maestro work list --all\n");

    const open = idFrom(
      await runCli(fixture, ["work", "add", "an open card"]),
    );
    const listed = await runCli(fixture, ["work", "list"]);
    expect(listed.stdout).toContain(`${open} [open] an open card`);
    expect(listed.stdout).not.toContain("work add");
  });
});

test("120 policy-breakdown exposes structured child blockers and one recovery command", async () => {
  await withFixture(async (fixture) => {
    const parent = idFrom(
      await runCli(fixture, ["work", "add", "parent feature"]),
    );
    const child = idFrom(
      await runCli(fixture, ["work", "add", "open child", "--parent", parent]),
    );

    const listed = await runCli(fixture, ["work", "list", "--json"]);
    expect(listed.exitCode).toBe(0);
    const parentGate = (JSON.parse(listed.stdout) as {
      data: {
        works: Array<{ gate: { command: string | null; origin: string } | null; id: string }>;
      };
    }).data.works.find((work) => work.id === parent)?.gate;
    expect(parentGate?.origin).toBe("policy-breakdown");
    expect(parentGate?.command).toBe(`maestro work show ${child}`);

    const blocked = await runCli(fixture, ["work", "done", parent, "--proof", "done"]);
    expect(blocked.exitCode).not.toBe(0);
    const error = (JSON.parse(blocked.stderr) as {
      error: {
        blockers: Array<{ id: string; state: string }>;
        code: string;
        command: string;
        origin: string;
      };
    }).error;
    expect(error.code).toBe("GATE_BLOCKED");
    expect(error.origin).toBe("policy-breakdown");
    expect(error.blockers).toEqual([{ id: child, state: "open" }]);
    expect(error.command).toBe(`maestro work show ${child}`);
  });
});
