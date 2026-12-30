// Save a plugin option the user chose through Claude Code's own command (`claude plugin configure <id>
// --values-stdin`, Claude Code 2.1.285+), so Plugins → ipayout → Configure shows it too. Best effort: the desktop app
// has no `claude` command on PATH, and older versions lack `configure` — then the factory's saved copy
// (~/.ipayout/org.json, lib/settings.mjs) is what counts. The value goes through stdin as JSON, never through a
// command line.
import { spawnSync } from "node:child_process";
import { PLUGIN_ROOT } from "./settings.mjs";

/** "ipayout@<marketplace>" from where Claude Code installed the plugin (…/plugins/cache/<marketplace>/<name>/<version>), else null. */
export function pluginId(root = PLUGIN_ROOT) {
  const parts = String(root).split(/[\\/]+/).filter(Boolean);
  const i = parts.lastIndexOf("cache");
  if (i < 1 || parts[i - 1] !== "plugins" || parts.length < i + 4) return null;
  const [marketplace, name] = [parts[i + 1], parts[i + 2]];
  return /^[\w.-]+$/.test(marketplace) && /^[\w.-]+$/.test(name) ? `${name}@${marketplace}` : null;
}

/** {saved: true} or {saved: false, why}. `values`: {option: "single-line string"}. */
export function saveOptions(values, { id = pluginId(), platform = process.platform, run = spawnSync } = {}) {
  if (!id) return { saved: false, why: "the plugin is not installed from a marketplace (development copy)" };
  for (const v of Object.values(values)) if (/[\r\n]/.test(String(v))) return { saved: false, why: "values must be single-line" };
  const r = run("claude", ["plugin", "configure", id, "--values-stdin"], {
    input: JSON.stringify(values), encoding: "utf8", timeout: 30_000, windowsHide: true,
    shell: platform === "win32", // claude.cmd / claude.exe; the arguments are fixed and checked above
  });
  if (r.error) return { saved: false, why: /ENOENT|not recognized/i.test(String(r.error.message)) ? "the claude command is not on this computer's PATH (desktop app)" : String(r.error.message).slice(0, 200) };
  if (r.status !== 0) return { saved: false, why: String(r.stderr || r.stdout || `exit code ${r.status}`).trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 200) };
  return { saved: true };
}
