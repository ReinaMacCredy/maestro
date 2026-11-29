import type { BuiltInPlugin } from "../kernel/loader.ts";
import { briefPlugin } from "./brief.ts";
import { bundlePlugin } from "./bundle.ts";
import { coordinationPlugin } from "./coordination.ts";
import { decisionPlugin } from "./decision.ts";
import { installPlugin } from "./install.ts";
import { lifecyclePlugin } from "./lifecycle.ts";
import { mcpPlugin } from "./mcp.ts";
import { observabilityPlugin } from "./observability.ts";
import { pluginManagerPlugin } from "./plugin-manager.ts";
import { policyAutoPrPlugin } from "./policy-auto-pr.ts";
import { policyBreakdownPlugin } from "./policy-breakdown.ts";
import { policyCardBudgetPlugin } from "./policy-card-budget.ts";
import { policyProofPlugin } from "./policy-proof.ts";
import { recipePlugin } from "./recipe.ts";
import { retiredPlugin } from "./retired.ts";
import { versionPlugin } from "./version.ts";
import { workPlugin } from "./work.ts";
import { topicPlugin } from "./topic.ts";
import { memoryPlugin } from "./memory.ts";

export const builtInPlugins: readonly BuiltInPlugin[] = [
  pluginManagerPlugin,
  briefPlugin,
  workPlugin,
  decisionPlugin,
  coordinationPlugin,
  policyProofPlugin,
  policyBreakdownPlugin,
  policyCardBudgetPlugin,
  policyAutoPrPlugin,
  recipePlugin,
  observabilityPlugin,
  topicPlugin,
  memoryPlugin,
  bundlePlugin,
  mcpPlugin,
  versionPlugin,
  installPlugin,
  lifecyclePlugin,
  retiredPlugin,
];
