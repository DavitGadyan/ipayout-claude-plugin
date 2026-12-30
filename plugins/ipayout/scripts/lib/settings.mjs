// Effective settings = neutral team policy (config.json) + plugin options (organization). No credentials.
// Plugin options that were never saved arrive empty or as a literal "${user_config.x}" — both mean "unset".
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

/**
 * The organization option as people type it: "contoso", but also "https://dev.azure.com/contoso/Payments",
 * "dev.azure.com/contoso", "contoso.visualstudio.com" or with slashes. Returns {org, raw, corrected, problem}: the
 * plain name when it can be read without guessing; `problem` otherwise (org null). Azure DevOps organization names
 * are letters, digits and hyphens (no hyphen at either end), at most 50 characters. The value also reaches a
 * Windows command line (lib/../ado-mcp.mjs), so nothing else gets through.
 */
export function normalizeOrg(value) {
  const raw = clean(value);
  if (!raw) return { org: null, raw: "", corrected: false, problem: null };
  let v = raw.replace(/^["']|["']$/g, "").trim();
  const url = v.match(/^(?:https?:\/\/)?(?:[\w-]+@)?dev\.azure\.com\/([^/?#\s]+)/i) || v.match(/^(?:https?:\/\/)?([^./?#\s]+)\.visualstudio\.com(?:[/?#:]|$)/i);
  if (url) v = decodeURIComponentSafe(url[1]);
  v = v.replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,48}[A-Za-z0-9])?$/.test(v)) return { org: null, raw, corrected: false, problem: "not an organization name" };
  return { org: v, raw, corrected: v !== raw, problem: null };
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

/**
 * The organization Claude saved for this user (factory org_set, after the user named it) — used only while the
 * plugin option is empty, so an option set by the user or the company always wins. Lives in the protected records
 * folder (Claude cannot write there with its file tools).
 */
export const savedOrgPath = (dataDir) => join(dataDir, "org.json");
export function readSavedOrg(dataDir) {
  try { return normalizeOrg(JSON.parse(readFileSync(savedOrgPath(dataDir), "utf8")).org).org; } catch { return null; }
}
export function writeSavedOrg(dataDir, org) {
  const v = normalizeOrg(org);
  if (!v.org) throw new Error(`"${String(org).slice(0, 80)}" is not an organization name`);
  mkdirSync(dataDir, { recursive: true });
  const tmp = `${savedOrgPath(dataDir)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ org: v.org, at: new Date().toISOString() }, null, 2));
  renameSync(tmp, savedOrgPath(dataDir));
  return v.org;
}

export function loadSettings(env = process.env) {
  const config = loadConfig();
  const opt = (name) => clean(env[`IPAYOUT_${name}`]) || clean(env[`CLAUDE_PLUGIN_OPTION_${name}`]);
  const dataDir = clean(env.IPAYOUT_DATA_DIR) || join(homedir(), ".ipayout");
  // the plugin option first; EVAL_IPAYOUT_ADO_ORG: `claude plugin eval` runs pass settings only as EVAL_* variables
  // (evals/README.md); last the organization the user named to Claude (org_set) while the option was empty
  // (an option that is not an organization name gives way to it too: the user named the right one to Claude)
  const fromOption = normalizeOrg(opt("ADO_ORG") || clean(env.EVAL_IPAYOUT_ADO_ORG));
  const saved = fromOption.org ? null : readSavedOrg(dataDir);
  const orgOption = fromOption.org ? { ...fromOption, source: "option" }
    : saved ? { ...normalizeOrg(saved), source: "saved", ...(fromOption.problem ? { ignored: fromOption.raw } : {}) }
      : { ...fromOption, source: null };
  return {
    config,
    org: orgOption.org,
    orgOption,
    // the project that holds the tickets (its board), and the columns Claude moves a ticket to — plugin options;
    // empty = the user picks the project in /ipayout:start and the board decides (asked once when not obvious)
    board: { project: opt("BOARD_PROJECT") || null, workColumn: opt("BOARD_WORK_COLUMN") || null, prColumn: opt("BOARD_PR_COLUMN") || null },
    // the work mode (ask | deduce, auto approvals) is read at each use from lib/mode.mjs: /ipayout:mode can change it
    workspaceRoot: workspaceRoot(env, config, orgOption.org || "default"),
    dataDir,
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

// ---------------------------------------------------------------- the ticket board's columns
const boardKey = (org, project) => `${String(org || "").toLowerCase()}|${String(project || "").toLowerCase()}`;
const prefsFile = (dataDir) => join(dataDir, "prefs", "board.json");

/** The user's own choice of the PR column for a board project (asked once in /ipayout:start; factory board_choice_set). */
export function readBoardChoice(dataDir, org, project) {
  try { return JSON.parse(readFileSync(prefsFile(dataDir), "utf8"))[boardKey(org, project)] || null; } catch { return null; }
}
export function writeBoardChoice(dataDir, org, project, choice) {
  let all = {};
  try { all = JSON.parse(readFileSync(prefsFile(dataDir), "utf8")) || {}; } catch { all = {}; }
  all[boardKey(org, project)] = { ...choice, at: new Date().toISOString() };
  mkdirSync(join(dataDir, "prefs"), { recursive: true });
  const tmp = `${prefsFile(dataDir)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
  renameSync(tmp, prefsFile(dataDir));
  return all[boardKey(org, project)];
}

/**
 * The policy the board targets are computed with: config.json + the plugin options (board_work_column,
 * board_pr_column) + the user's stored choice for this board project. `reviewExplicit` = the PR column was named by
 * an option or the user, so a board without it is reported instead of guessed.
 */
export function boardPolicy(settings, project) {
  const config = settings.config || {};
  const choice = settings.dataDir ? readBoardChoice(settings.dataDir, settings.org, project) : null;
  const review = settings.board?.prColumn || choice?.review || null;
  const active = settings.board?.workColumn || choice?.active || null;
  return {
    ...config,
    board: { ...(config.board || {}), columns: { ...(config.board?.columns || {}), ...(active ? { active } : {}), ...(review ? { review, reviewExplicit: true } : {}) } },
  };
}
