// What ipayout needs on this computer, checked the same way by the SessionStart hook, the factory (`status`,
// `setup_install`) and the `ado` launcher, each problem with a plain-language fix. No company values.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { explain, guide, platformGuide } from "./guidance.mjs";

export { explain, platformGuide }; // the messages live in lib/guidance.mjs (one catalogue)

export const ADO_MCP_PACKAGE = "@azure-devops/mcp";
export const ADO_MCP_VERSION = "2.11.1";
export const ADO_MCP_DOMAINS = ["core", "work", "work-items", "repositories", "pipelines"];
export const MIN_NODE_MAJOR = 20;

const PLATFORM = process.platform;

const GUIDE = platformGuide();
export const RESTART = GUIDE.restart;
export const INSTALL = GUIDE.install;

/** npx exactly as the `ado` launcher starts it (the 5.6.3 method that signs in on Windows and macOS):
 *  npx.cmd through the shell on Windows, npx elsewhere. */
export function npxCommand() {
  return PLATFORM === "win32" ? { cmd: "npx.cmd", pre: [], shell: true } : { cmd: "npx", pre: [], shell: false };
}

export const adoServerArgs = (org) => ["-y", `${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`, org, "-d", ...ADO_MCP_DOMAINS, "--authentication", "interactive"];

/** Fast checks (no network): Node version, git, npx, organization option. Each: {name, ok, detail, fix?}. */
export function checkPrereqs({ org, orgOption = null } = {}) {
  const out = [];
  const major = Number(process.versions.node.split(".")[0]);
  out.push(major >= MIN_NODE_MAJOR
    ? { name: "Node.js", ok: true, detail: process.version }
    : { name: "Node.js", ok: false, detail: `${process.version} is too old (need ${MIN_NODE_MAJOR}+)`, fix: `Install Node.js LTS: ${INSTALL.node}. ${RESTART}` });
  const g = spawnSync("git", ["--version"], { encoding: "utf8", timeout: 15_000, shell: false });
  out.push(g.status === 0
    ? { name: "Git", ok: true, detail: g.stdout.trim() }
    : { name: "Git", ok: false, detail: "not found by Claude", fix: `Install Git: ${INSTALL.git}. ${RESTART}` });
  const npx = npxCommand();
  const npxFound = spawnSync(npx.cmd, ["--version"], { encoding: "utf8", timeout: 15_000, shell: npx.shell }).status === 0;
  out.push(npxFound
    ? { name: "npx (starts the Azure DevOps MCP server)", ok: true, detail: npx.cmd }
    : { name: "npx (starts the Azure DevOps MCP server)", ok: false, detail: "not found", fix: `Reinstall Node.js LTS (it includes npm and npx): ${INSTALL.node}. ${RESTART}` });
  const o = orgOption || {};
  const ORG = "Azure DevOps organization";
  if (o.problem) out.push({ name: ORG, ok: false, detail: `"${o.raw}" is not an organization name`, code: "org-invalid", fix: guide("org-invalid", { value: o.raw }).text });
  else if (org) out.push({ name: ORG, ok: true, detail: o.corrected ? `${org} (the setting says "${o.raw}")` : org, ...(o.corrected ? { code: "org-corrected", note: guide("org-corrected", { value: o.raw, corrected: org }).text } : {}) });
  else out.push({ name: ORG, ok: false, detail: "not set", code: "org-missing", fix: guide("org-missing").text });
  return out;
}

// ---------- what the `ado` launcher last saw (the user never sees an MCP server's own error output) ----------
const statusFile = (dataDir) => join(dataDir, "ado-mcp.json");

export function writeAdoStatus(dataDir, status) {
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(statusFile(dataDir), JSON.stringify({ ...status, version: ADO_MCP_VERSION, at: new Date().toISOString(), pid: process.pid }, null, 2));
  } catch { /* diagnostics only */ }
}

export function readAdoStatus(dataDir) {
  try { return JSON.parse(readFileSync(statusFile(dataDir), "utf8")); } catch { return null; }
}

// ---------- npx's copy of Microsoft's server (the first download must never be cut off) ----------
// npx keeps a package in <npm cache>/_npx/<first 16 hex of sha512("<name>@<version>")>. Claude Code stops waiting for
// an MCP server after about 30 seconds and ends it: when that happens during the FIRST download, npx leaves that
// folder without its package.json, and every later start fails with "ENOENT … _npx/<hash>/package.json" (an npm
// bug). So the launcher (ado-mcp.mjs) downloads in the background (scripts/ado-download.mjs, which Claude Code does
// not end), and a broken folder is moved aside (renamed, never deleted) before npx runs again.

/** npm's cache folder (npm_config_cache, else npm's default for this system). */
export function npmCacheDir({ env = process.env, platform = PLATFORM, home = homedir() } = {}) {
  const set = String(env.npm_config_cache || env.NPM_CONFIG_CACHE || "").trim();
  if (set) return set;
  return platform === "win32" ? join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "npm-cache") : join(home, ".npm");
}

/** npx's folder for the pinned server package. */
export function adoNpxDir(opts = {}) {
  const hash = createHash("sha512").update(`${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`).digest("hex").slice(0, 16);
  return join(npmCacheDir(opts), "_npx", hash);
}

/** "ready" (downloaded completely) | "broken" (a cut-off download: no package.json) | "partial" | "missing". */
export function adoCacheState(opts = {}, exists = existsSync) {
  const dir = adoNpxDir(opts);
  if (exists(join(dir, "node_modules", ...ADO_MCP_PACKAGE.split("/"), "package.json"))) return { dir, state: "ready" };
  if (!exists(dir)) return { dir, state: "missing" };
  return { dir, state: exists(join(dir, "package.json")) ? "partial" : "broken" };
}

/** Move a cut-off download aside so npx downloads it again. Returns the new folder name, or null. */
export function repairAdoCache(opts = {}) {
  const { dir, state } = adoCacheState(opts);
  if (state !== "broken" && state !== "partial") return null;
  const aside = `${dir}.broken-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}`;
  try { renameSync(dir, aside); return aside; } catch { return null; }
}

// one download at a time (the launcher's background download, setup_install): a lock file with its start time
const lockFile = (dataDir) => join(dataDir, "ado-download.lock");
export const LOCK_MAX_MS = 10 * 60_000;
export function downloadRunning(dataDir) {
  try { return Date.now() - statSync(lockFile(dataDir)).mtimeMs < LOCK_MAX_MS; } catch { return false; }
}
export function takeDownloadLock(dataDir) {
  if (downloadRunning(dataDir)) return false;
  try { mkdirSync(dataDir, { recursive: true }); writeFileSync(lockFile(dataDir), String(process.pid)); return true; } catch { return false; }
}
export function releaseDownloadLock(dataDir) { try { rmSync(lockFile(dataDir), { force: true }); } catch { /* gone */ } }

/** Wait until a running download ends (or `ms` pass). */
export async function waitForDownload(dataDir, ms = LOCK_MAX_MS, step = 1000) {
  const until = Date.now() + ms;
  while (downloadRunning(dataDir) && Date.now() < until) await new Promise((r) => setTimeout(r, step));
  return !downloadRunning(dataDir);
}

/**
 * Download the pinned Azure DevOps MCP package into npx's cache, so the server starts within Claude's time limit, and
 * report the exact problem when it cannot. A broken copy (a cut-off download) is moved aside and the download runs
 * again once. A download already running (the launcher's) is waited for instead of starting a second one.
 */
export async function installAdoServer({ timeoutMs = 300_000, dataDir = null } = {}) {
  if (dataDir && downloadRunning(dataDir)) await waitForDownload(dataDir, timeoutMs);
  if (adoCacheState().state === "ready") return { ok: true, package: `${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`, seconds: 0, cached: true };
  const repaired = repairAdoCache();
  const locked = dataDir ? takeDownloadLock(dataDir) : false;
  try {
    let r = await downloadAdoServer({ timeoutMs });
    if (!r.ok && /_npx[\\/][0-9a-f]{16}[\\/]package\.json/i.test(r.output || "")) {
      const again = repairAdoCache();
      if (again) r = { ...(await downloadAdoServer({ timeoutMs })), repaired: again };
    }
    return repaired ? { ...r, repaired } : r;
  } finally {
    if (locked) releaseDownloadLock(dataDir);
  }
}

/** One `npx -y <package> --help` run: fills npx's cache. */
function downloadAdoServer({ timeoutMs = 300_000 } = {}) {
  const npx = npxCommand();
  const started = Date.now();
  return new Promise((done) => {
    let output = "";
    let child;
    try {
      child = spawn(npx.cmd, [...npx.pre, "-y", `${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`, "--help"], { shell: npx.shell, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      return done({ ok: false, error: e.message, fix: explain(e.message) });
    }
    const keep = (d) => { output = (output + d).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => { child.kill(); keep("\nETIMEDOUT: download did not finish in time"); }, timeoutMs);
    child.on("error", (e) => keep(`\nENOENT ${e.message}`));
    child.on("close", (code) => {
      clearTimeout(timer);
      const ok = code === 0 && /mcp-server-azuredevops|organization/i.test(output);
      const seconds = Math.round((Date.now() - started) / 1000);
      done(ok
        ? { ok: true, package: `${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`, seconds }
        : { ok: false, package: `${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`, seconds, exitCode: code, output: output.trim().slice(-1500), fix: explain(output) || "Show this output to your IT team." });
    });
  });
}
