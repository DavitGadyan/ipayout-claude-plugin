#!/usr/bin/env node
// Starts Microsoft's Azure DevOps MCP server (@azure-devops/mcp) for the organization from the plugin option.
// Sign-in is Microsoft's own browser sign-in with the user's work account; the token lives only in this process,
// so it ends with the Claude session. The plugin passes no credentials.
//
// The start method below is exactly the one of 5.6.3: npx (npx.cmd through the shell on Windows) with all input
// and output connected straight to Claude. Do not change it without a real Microsoft sign-in on Windows.
// Additions: a status note for /ipayout:setup (~/.ipayout/ado-mcp.json), written so that it can never stop the
// server from starting; the first download in the background (6.2, below: a download cut off by Claude's start limit
// broke npm's folder); — on Windows — lib/no-broker.mjs, so the sign-in opens in the browser instead of the
// Windows account pop-up that often stays hidden and makes the sign-in wait forever (IPAYOUT_ADO_BROKER=on keeps it);
// and lib/ado-hook.mjs (5.11), which adds the board column tools inside the server with its own sign-in
// (IPAYOUT_ADO_BOARDS=off leaves them out). Both are preloads (NODE_OPTIONS --import); the npx start is unchanged.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadSettings, normalizeOrg } from "./lib/settings.mjs";

const VERSION = "2.11.1"; // keep equal to ADO_MCP_VERSION in lib/prereqs.mjs (a test checks it)
// the organization reaches a Windows command line below (npx.cmd needs the shell): only a plain organization name
// gets through — a URL is reduced to its name, anything else stops here with the fix (lib/settings.mjs normalizeOrg).
// The plugin option, else the organization the user named to Claude (factory org_set) — loadSettings decides.
const orgOption = (() => { try { return loadSettings().orgOption; } catch { return normalizeOrg(process.env.IPAYOUT_ADO_ORG); } })();
const org = orgOption.org || "";
// optional: the Microsoft Entra tenant of the organization (guests and people in several tenants)
const rawTenant = String(process.env.IPAYOUT_ADO_TENANT || "").trim();
const tenant = rawTenant.startsWith("${") ? "" : rawTenant;

async function note(status) {
  try {
    const { loadSettings } = await import("./lib/settings.mjs");
    const { writeAdoStatus } = await import("./lib/prereqs.mjs");
    writeAdoStatus(loadSettings().dataDir, { org: org || null, ...status });
  } catch { /* diagnostics only */ }
}

if (orgOption.problem) {
  process.stderr.write(`ipayout: the plugin option 'Azure DevOps organization' ("${orgOption.raw}") is not an organization name.\n`);
  await note({ state: "failed", code: "org-invalid", error: `"${orgOption.raw}" is not an organization name`, fix: "Run /ipayout:start — Claude asks for the organization and saves it." });
  process.exit(1);
}
if (!org) {
  process.stderr.write("ipayout: no Azure DevOps organization yet — run /ipayout:start, Claude asks for it.\n");
  await note({ state: "failed", code: "org-missing", error: "no Azure DevOps organization yet", fix: "Run /ipayout:start — Claude asks for the organization and saves it." });
  process.exit(1);
}
// npx's copy of Microsoft's server. The FIRST download must not run inside this start: Claude Code ends a server that
// does not answer within about 30 seconds, and a download cut off there leaves npm's folder broken for every later
// start. So it runs in the background (ado-download.mjs, detached — not ended with this process), a broken copy is
// moved aside first, and this start waits a little; still downloading → a status note and a clean exit (reconnect
// in a minute). Any error here → start exactly as before. IPAYOUT_ADO_PREFETCH=off skips it.
if (String(process.env.IPAYOUT_ADO_PREFETCH || "on").toLowerCase() !== "off") {
  try {
    const P = await import("./lib/prereqs.mjs");
    const { dataDir } = loadSettings();
    if (P.adoCacheState().state !== "ready" || P.downloadRunning(dataDir)) {
      const repaired = P.repairAdoCache();
      if (P.takeDownloadLock(dataDir)) {
        spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "ado-download.mjs")], { detached: true, stdio: "ignore", windowsHide: true, env: process.env }).unref();
      }
      await note({ state: "downloading", code: "ado-downloading", ...(repaired ? { repaired } : {}), note: "first download of Microsoft's Azure DevOps server, in the background" });
      const ready = () => P.adoCacheState().state === "ready" && !P.downloadRunning(dataDir);
      const until = Date.now() + (Number(process.env.IPAYOUT_ADO_WAIT_MS) || 15_000);
      while (!ready() && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
      if (!ready()) {
        process.stderr.write("ipayout: Microsoft's Azure DevOps server is still downloading (first time only). Reconnect in a minute: /mcp → plugin:ipayout:ado → Reconnect.\n");
        await note({ state: "downloading", code: "ado-downloading", fix: "Wait a minute, then /mcp → plugin:ipayout:ado → Reconnect (/ipayout:setup waits for it and says when)." });
        process.exit(1);
      }
    }
  } catch { /* never in the way of the start */ }
}

const isWin = process.platform === "win32";
const broker = String(process.env.IPAYOUT_ADO_BROKER || (isWin ? "off" : "on")).toLowerCase();
const env = { ...process.env };
// a file: URL has no spaces or quotes, so it is safe inside NODE_OPTIONS on every system
const preload = (file) => `--import=${pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "lib", file)).href}`;
const [major, minor] = process.versions.node.split(".").map(Number);
const canPreload = major > 20 || (major === 20 && minor >= 6); // --import and module hooks
const preloads = [];
if (broker === "off") preloads.push(preload("no-broker.mjs"));
if (canPreload && String(process.env.IPAYOUT_ADO_BOARDS || "on").toLowerCase() !== "off") preloads.push(preload("ado-hook.mjs"));
if (preloads.length) env.NODE_OPTIONS = `${env.NODE_OPTIONS || ""} ${preloads.join(" ")}`.trim();
const child = spawn(isWin ? "npx.cmd" : "npx",
  ["-y", `@azure-devops/mcp@${VERSION}`, org, "-d", "core", "work", "work-items", "repositories", "pipelines", "--authentication", "interactive", ...(/^[\w.-]+$/.test(tenant) ? ["--tenant", tenant] : [])],
  { stdio: "inherit", shell: isWin, env });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
note({ state: "started", signIn: broker === "off" ? "browser" : "Windows account pop-up or browser" });
child.on("exit", async (code, signal) => {
  if (code && !signal) await note({ state: "failed", exitCode: code, fix: "Run /ipayout:setup — it checks each part and explains what to change." });
  process.exit(signal ? 1 : code ?? 0);
});
child.on("error", async (e) => {
  process.stderr.write(`ipayout: cannot start npx (${e.message}). Install Node.js LTS.\n`);
  await note({ state: "failed", error: e.message, fix: "Install Node.js LTS (it includes npx), then restart Claude completely." });
  process.exit(1);
});
