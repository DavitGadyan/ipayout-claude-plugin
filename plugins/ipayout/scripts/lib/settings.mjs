// Effective settings = neutral team policy (config.json) + plugin options (organization). No credentials.
// Plugin options that were never saved arrive empty or as a literal "${user_config.x}" — both mean "unset".
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const clean = (v) => {
  const s = (v ?? "").toString().trim();
  return s.startsWith("${") ? "" : s;
};

export function loadConfig() {
  return JSON.parse(readFileSync(join(PLUGIN_ROOT, "config.json"), "utf8"));
}

export function loadSettings(env = process.env) {
  const config = loadConfig();
  const opt = (name) => clean(env[`IPAYOUT_${name}`]) || clean(env[`CLAUDE_PLUGIN_OPTION_${name}`]);
  return {
    config,
    org: opt("ADO_ORG") || null,
    approvalMode: (opt("APPROVAL_MODE") || "ask").toLowerCase() === "auto" ? "auto" : "ask",
    workspaceRoot: workspaceRoot(env, config, opt("ADO_ORG") || "default"),
    dataDir: clean(env.IPAYOUT_DATA_DIR) || join(homedir(), ".ipayout"),
  };
}

/**
 * Folder where target repositories are cloned and run worktrees live. Never the plugin/marketplace repository:
 * Claude Desktop's folder is used when it is a normal workspace, otherwise config.workspace_root.
 */
function workspaceRoot(env, config, org) {
  const explicit = clean(env.IPAYOUT_WORKSPACE);
  if (explicit) return explicit;
  const project = clean(env.CLAUDE_PROJECT_DIR);
  const isPluginRepo = (dir) => existsSync(join(dir, ".claude-plugin", "marketplace.json")) || existsSync(join(dir, "plugins", "ipayout", ".claude-plugin"));
  if (project && !isPluginRepo(project)) return project;
  return String(config.workspace_root || "~/ipayout-work/{org}").replace(/^~(?=\/|$)/, homedir()).replace("{org}", org);
}

/** Settings with secrets removed — safe to show or log. */
export function publicSettings(s) {
  const { config, ...rest } = s;
  return { ...rest, policy: config };
}
