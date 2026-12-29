// Effective settings = neutral team policy (config.json) + plugin options (organization). No credentials.
// Plugin options that were never saved arrive empty or as a literal "${user_config.x}" — both mean "unset".
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
    // the work mode (ask | deduce, auto approvals) is read at each use from lib/mode.mjs: /ipayout:mode can change it
    workspaceRoot: workspaceRoot(env, config, opt("ADO_ORG") || "default"),
    dataDir: clean(env.IPAYOUT_DATA_DIR) || join(homedir(), ".ipayout"),
  };
}

const expandHome = (p, org) => String(p).replace(/^~(?=[\\/]|$)/, homedir()).replace("{org}", org);

/**
 * Folder where run workspaces live. Never the plugin/marketplace repository: Claude Desktop's folder is used when it
 * is a normal workspace, otherwise config.workspace_root.
 */
function workspaceRoot(env, config, org) {
  const explicit = clean(env.IPAYOUT_WORKSPACE);
  if (explicit) return explicit;
  const project = clean(env.CLAUDE_PROJECT_DIR);
  const isPluginRepo = (dir) => existsSync(join(dir, ".claude-plugin", "marketplace.json")) || existsSync(join(dir, "plugins", "ipayout", ".claude-plugin"));
  if (project && !isPluginRepo(project)) return project;
  return expandHome(config.workspace_root || "~/ipayout-work/{org}", org);
}

/** Longest `.ipayout` folder used on Windows; deeper session folders move the workspaces to config.workspace_root. */
export const WIN_MAX_SCRATCH_ROOT = 100;

/**
 * Where run workspaces (`<root>/w/<run id>`) are created. Windows limits paths to 260 characters for git, build
 * tools and a program's working folder, and Claude's session folders can be deep, so on Windows a long location is
 * replaced by the short config.workspace_root (default %USERPROFILE%\ipayout-work\<org>).
 */
export function scratchRoot(s, { win = process.platform === "win32" } = {}) {
  const preferred = join(resolve(s.workspaceRoot), ".ipayout");
  if (!win || preferred.length <= WIN_MAX_SCRATCH_ROOT) return preferred;
  return join(resolve(expandHome(s.config?.workspace_root || "~/ipayout-work/{org}", s.org || "default")), ".ipayout");
}

/** Settings with secrets removed — safe to show or log. */
export function publicSettings(s) {
  const { config, ...rest } = s;
  return { ...rest, policy: config };
}
