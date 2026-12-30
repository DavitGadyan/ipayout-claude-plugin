// What ipayout needs on this computer, checked the same way by the SessionStart hook, the factory (`status`,
// `setup_install`) and the `ado` launcher, each problem with a plain-language fix. No company values.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

/** Download the pinned Azure DevOps MCP package into npx's cache (so the server starts within Claude's time limit). */
export function installAdoServer({ timeoutMs = 300_000 } = {}) {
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
