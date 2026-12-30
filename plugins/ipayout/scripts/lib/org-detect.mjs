// Where the user's Azure DevOps organization can be found on this computer, so Claude can OFFER it when the plugin
// option is empty (the user still picks or types it; org_set saves only what the user chose). Read-only file reads, no
// git or network: the git remotes of the open folder and the folders in it, the Azure CLI's default organization, and
// what ipayout itself used before. No dependencies.
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeOrg } from "./settings.mjs";

/** The organization of an Azure Repos remote URL (https, ssh, old visualstudio.com forms), or null. */
export function orgFromRemote(url) {
  const u = String(url || "").trim();
  const m = u.match(/^(?:https?:\/\/)?(?:[^@/\s]+@)?dev\.azure\.com\/([^/\s]+)\//i)
    || u.match(/^(?:ssh:\/\/)?[^@/\s]+@ssh\.dev\.azure\.com(?::v3|\/v3)\/([^/\s]+)\//i)
    || u.match(/^(?:ssh:\/\/)?[^@/\s]+@vs-ssh\.visualstudio\.com(?::v3|\/v3)\/([^/\s]+)\//i)
    || u.match(/^(?:https?:\/\/)?(?:[^@/\s]+@)?([^./\s@]+)\.visualstudio\.com\//i);
  return m ? normalizeOrg(m[1]).org : null;
}

/** Remote URLs in a git config file's text. */
export const remoteUrls = (text) => [...String(text || "").matchAll(/^\s*url\s*=\s*(\S+)\s*$/gim)].map((m) => m[1]);

/**
 * Organizations found on this computer: [{org, from}] — at most `max`, the open folder first. `dirs`: the open folder
 * (and the run workspace root); each is checked and so are the folders directly inside it (repositories cloned side
 * by side). Never throws.
 */
export function findOrgCandidates({ dirs = [], dataDir = null, home = homedir(), max = 4, read = (f) => readFileSync(f, "utf8"), list = (d) => readdirSync(d, { withFileTypes: true }) } = {}) {
  const found = new Map();
  const add = (org, from) => { if (org && !found.has(org.toLowerCase())) found.set(org.toLowerCase(), { org, from }); };
  const tryRead = (f) => { try { return read(f); } catch { return null; } };
  for (const dir of dirs.filter(Boolean)) {
    const repos = [dir];
    try { for (const e of list(dir).slice(0, 200)) if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") repos.push(join(dir, e.name)); } catch { /* not a folder */ }
    for (const r of repos) {
      const text = tryRead(join(r, ".git", "config"));
      for (const url of remoteUrls(text)) add(orgFromRemote(url), r === dir ? "the git remote of the open folder" : `the git remote of ${r.split(/[\\/]/).pop()}`);
    }
  }
  // Azure CLI (az devops configure --defaults organization=…)
  const az = tryRead(join(home, ".azure", "azuredevops", "config"));
  const azOrg = az?.match(/^\s*organization\s*=\s*(\S+)/im)?.[1];
  if (azOrg) add(normalizeOrg(azOrg).org, "the Azure CLI's default organization");
  // what ipayout used before on this computer: its repository index (index/<org>.json)
  if (dataDir) {
    try {
      for (const e of list(join(dataDir, "index"))) {
        const m = e.name.match(/^([a-z0-9-]+)\.json$/i);
        if (m) add(normalizeOrg(m[1]).org, "ipayout's earlier sessions");
      }
    } catch { /* never used */ }
  }
  return [...found.values()].slice(0, max);
}
