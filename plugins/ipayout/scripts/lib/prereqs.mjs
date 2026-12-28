// What ipayout needs on this computer, checked the same way by the SessionStart hook, the factory (`status`,
// `setup_install`) and the `ado` launcher, each problem with a plain-language fix. No company values.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const ADO_MCP_PACKAGE = "@azure-devops/mcp";
export const ADO_MCP_VERSION = "2.11.1";
export const ADO_MCP_DOMAINS = ["core", "work", "work-items", "repositories"];
export const MIN_NODE_MAJOR = 20;

const PLATFORM = process.platform;

/**
 * How to install the prerequisites and restart Claude on each operating system (win32, darwin, anything else =
 * Linux/Unix). Claude reads the list of installed programs only when it starts, so every install ends in a restart.
 */
export function platformGuide(platform = PLATFORM) {
  if (platform === "win32") return {
    name: "Windows", shell: "PowerShell",
    install: { node: "winget install --id OpenJS.NodeJS.LTS --exact --source winget", git: "winget install --id Git.Git --exact --source winget" },
    restart: "Then restart Claude so it finds the new programs: desktop app — right-click the Claude icon near the clock → Quit (closing the window is not enough) and open it again; terminal or VS Code — close it and open a new one.",
  };
  if (platform === "darwin") return {
    name: "macOS", shell: "Terminal (zsh)",
    install: { node: "brew install node   (or the macOS installer from https://nodejs.org)", git: "xcode-select --install   (or: brew install git)" },
    restart: "Then restart Claude so it finds the new programs: desktop app — Claude menu → Quit (Cmd+Q) and open it again; terminal or VS Code — close it and open a new one.",
  };
  return {
    name: "Linux", shell: "a terminal (bash)",
    install: {
      node: "Node.js 20 or later — Debian/Ubuntu: curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs · Fedora/RHEL: sudo dnf install -y nodejs (distribution packages can be older than 20: check node --version)",
      git: "Debian/Ubuntu: sudo apt-get install -y git · Fedora/RHEL: sudo dnf install -y git",
    },
    restart: "Then restart Claude Code so it finds the new programs: type /exit, open a new terminal (or restart VS Code) and start claude again.",
  };
}

const GUIDE = platformGuide();
export const RESTART = GUIDE.restart;
export const INSTALL = GUIDE.install;

/**
 * npx, found next to the running node where possible, so the Azure DevOps server starts even when Claude's PATH
 * is stale. On Windows this runs npm's own npx-cli.js with node: no npx.cmd, no cmd.exe, no argument quoting.
 */
export function npxCommand(execPath = process.execPath) {
  const dir = dirname(execPath);
  if (PLATFORM === "win32") {
    const cli = join(dir, "node_modules", "npm", "bin", "npx-cli.js");
    return existsSync(cli) ? { cmd: execPath, pre: [cli], shell: false } : { cmd: "npx.cmd", pre: [], shell: true };
  }
  const local = join(dir, "npx");
  return { cmd: existsSync(local) ? local : "npx", pre: [], shell: false };
}

export const adoServerArgs = (org) => ["-y", `${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`, org, "-d", ...ADO_MCP_DOMAINS, "--authentication", "interactive"];

// Known failures → what the user can do. Matched against npm / Azure DevOps / Microsoft sign-in messages.
const HINTS = [
  [/Failed to fetch tenant|x-vss-resourcetenant/i, "Azure DevOps did not recognise the organization name. Check it in Plugins → ipayout → Configure (exactly the part after dev.azure.com/) and that the organization is connected to Microsoft Entra ID; then start a new session."],
  [/AADSTS65001|AADSTS90094|admin (approval|consent)|need admin/i, "Your company needs an administrator to approve the Azure DevOps sign-in once. Ask your Microsoft Entra (Azure AD) admin to grant consent (docs/COMPANY_SETUP.md, step 2), then run /ipayout:start again."],
  [/AADSTS50020|does not exist in tenant|personal Microsoft account|MSA account/i, "Sign in with your work account (name@company), not a personal Microsoft account. The organization must be connected to Microsoft Entra ID."],
  [/AADSTS5007[69]|multi-?factor|MFA/i, "Finish the multi-factor sign-in in the browser window, then run /ipayout:start again."],
  [/TF400813|\b401\b|Unauthorized|not authorized to access/i, "Azure DevOps did not accept your account for this organization. Check the organization name (Plugins → ipayout → Configure) and that your work account was added to it."],
  [/SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|certificate/i, "Your network inspects secure connections with a company certificate that Node.js does not know. Ask IT for the company root certificate (.pem file), set the user environment variable NODE_EXTRA_CA_CERTS to its full path, and restart Claude."],
  [/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EPROTO|network|proxy/i, "npm could not download Microsoft's Azure DevOps MCP server (registry.npmjs.org). Check the internet connection or VPN. Behind a company proxy, ask IT for its address and run: npm config set proxy http://PROXY:PORT and npm config set https-proxy http://PROXY:PORT"],
  [/E404|ETARGET|No matching version|404 Not Found/i, `npm cannot find ${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}. If your company uses its own npm registry, ask IT to allow this package.`],
  [/EACCES|EPERM|operation not permitted|permission denied/i, "npm cannot write to its cache folder. Run: npm cache verify — if that fails, ask IT to fix the permissions of the npm cache folder."],
  [/ENOENT|not recognized as an internal or external command|command not found|cannot find npx/i, `Node.js (with npm/npx) is not available to Claude. Install it: ${INSTALL.node}. ${RESTART}`],
];

/** Plain-language fix for an error message, or null when it is not a known problem. */
export function explain(text) {
  const t = String(text || "");
  return HINTS.find(([re]) => re.test(t))?.[1] || null;
}

/** Fast checks (no network): Node version, git, npx, organization option. Each: {name, ok, detail, fix?}. */
export function checkPrereqs({ org } = {}) {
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
  const npxFound = npx.pre.length ? true : spawnSync(npx.cmd, ["--version"], { encoding: "utf8", timeout: 15_000, shell: npx.shell }).status === 0;
  out.push(npxFound
    ? { name: "npx (starts the Azure DevOps MCP server)", ok: true, detail: npx.pre[0] || npx.cmd }
    : { name: "npx (starts the Azure DevOps MCP server)", ok: false, detail: "not found", fix: `Reinstall Node.js LTS (it includes npm and npx): ${INSTALL.node}. ${RESTART}` });
  out.push(org
    ? { name: "Azure DevOps organization", ok: true, detail: org }
    : { name: "Azure DevOps organization", ok: false, detail: "not set", fix: "Plugins → ipayout → Configure → Azure DevOps organization (the part after dev.azure.com/), then start a new session." });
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
