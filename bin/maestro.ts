#!/usr/bin/env bun
import { main } from "../src/cli.ts";

// exitCode, not process.exit(): exiting at once cuts stdout short when it is a pipe
process.exitCode = await main(process.argv.slice(2));
