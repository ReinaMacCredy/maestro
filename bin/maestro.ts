#!/usr/bin/env bun

import { failureEnvelope } from "../src/kernel/cli.ts";
import { run } from "../src/kernel/index.ts";
import { observerMode } from "../src/plugins/observer-mode.ts";

const args = process.argv.slice(2);
// A reader that stops early (head, rg -m1, a narrow pane) closes the pipe; the
// output already reached it, so the write that failed is not an error of ours.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
if (args[0] === "--version" || args[0] === "-v") args[0] = "version";
const observer = observerMode();
const withoutStore = ["doctor", "uninstall", "update"].includes(args[0] ?? "");
try {
  process.exitCode = await run(args, {
    allowBuiltIn: (plugin) => observer.allowBuiltIn(plugin.name),
    cli: observer.cli,
    readOnly: observer.enabled,
    // doctor diagnoses the store, update swaps the runtime under it, uninstall must not create one; none of them may be stopped by a broken config.
    storeInMemory: withoutStore,
    // version and help read no record, so a store that waits for maestro update does not stop them.
    staleStoreInMemory: args.length === 0 || ["version", "help"].includes(args[0] ?? "") || args.includes("--help"),
    tolerateConfig: withoutStore,
  });
} catch (error) {
  const failure = failureEnvelope(error);
  if (failure.error.code === "STORE_NEEDS_UPDATE" && args[0] === "hook") {
    // A harness hook must not fail the session it runs in; the session start carries the fix, the other events stay silent.
    if (args[args.indexOf("--event") + 1] === "SessionStart") process.stdout.write(`maestro: ${failure.error.message}\n`);
    process.exitCode = 0;
  } else {
    process.stderr.write(`${JSON.stringify(failure)}\n`);
    process.exitCode = 1;
  }
}
