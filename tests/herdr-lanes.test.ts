import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { runCli, withFixture } from "./helpers.ts";


test("330 [lint] session liveness keeps a closed runtime dependency boundary", async () => {
  // AST dependency lint: proves sessions.ts has no runtime imports, not that dynamic driver invocation is absent.
  const sessions = await readFile(join(import.meta.dir, "..", "src", "kernel", "sessions.ts"), "utf8");
  const imports = new Bun.Transpiler({ loader: "ts" }).scanImports(sessions);
  expect(imports.map((dependency) => dependency.path)).toEqual([]);
});
