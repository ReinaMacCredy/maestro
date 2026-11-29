import { builtInPlugins } from "../plugins/index.ts";
import { Cli, CliError, type CliOptions } from "./cli.ts";
import { Events } from "./events.ts";
import { Loader } from "./loader.ts";
import type { BuiltInPlugin } from "./loader.ts";
import { EventLog } from "./log.ts";
import { resolveStoreLocation, Store } from "./store.ts";

export interface RunOptions {
  allowBuiltIn?: (plugin: BuiltInPlugin) => boolean;
  cli?: CliOptions;
  readOnly?: boolean;
  staleStoreInMemory?: boolean;
  storeInMemory?: boolean;
  tolerateConfig?: boolean;
}

export async function run(args: string[], options: RunOptions = {}): Promise<number> {
  const repo = process.cwd();
  const home = process.env.HOME ?? repo;
  const storeLocation = options.storeInMemory
    ? { path: ":memory:", root: repo }
    : resolveStoreLocation(repo);
  let store: Store;
  try {
    store = new Store(storeLocation.path, { readonly: options.readOnly });
  } catch (error) {
    if (!options.staleStoreInMemory || !(error instanceof CliError) || error.code !== "STORE_NEEDS_UPDATE") throw error;
    store = new Store(":memory:");
  }
  const cli = new Cli(options.cli);
  const events = new Events();
  const log = new EventLog(store);
  const plugins = options.allowBuiltIn ? builtInPlugins.filter(options.allowBuiltIn) : builtInPlugins;
  const loader = new Loader(repo, home, plugins, {
    cli,
    events,
    log,
    store,
  }, options.tolerateConfig ? (message) => process.stderr.write(`warning: ${message}; plugins run with their defaults\n`) : undefined);

  try {
    await loader.loadAll();
    return await cli.dispatch(args);
  } finally {
    await loader.unloadAll();
    store.close();
  }
}
