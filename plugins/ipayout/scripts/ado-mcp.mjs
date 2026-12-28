#!/usr/bin/env node
// Starts Microsoft's Azure DevOps MCP server (@azure-devops/mcp) for the organization from the plugin option.
// Sign-in is Microsoft's own browser sign-in with the user's work account; the token lives only in this process,
// so it ends with the Claude session. The plugin passes no credentials.
// The user never sees an MCP server's error output, so the outcome (and a plain-language fix) is written to
// ~/.ipayout/ado-mcp.json, where `factory status`, /ipayout:start and /ipayout:setup read it.
import { spawn } from "node:child_process";
import { loadSettings } from "./lib/settings.mjs";
import { adoServerArgs, explain, npxCommand, writeAdoStatus } from "./lib/prereqs.mjs";

const settings = loadSettings();
const status = (s) => writeAdoStatus(settings.dataDir, { org: settings.org, ...s });

if (!settings.org) {
  const error = "the plugin option 'Azure DevOps organization' is not set";
  status({ state: "failed", error, fix: "Plugins → ipayout → Configure → Azure DevOps organization (the part after dev.azure.com/), then start a new session." });
  process.stderr.write(`ipayout: ${error} (Plugins → ipayout → Configure).\n`);
  process.exit(1);
}

const npx = npxCommand();
let state = "starting";
let problem = null; // the server's last error-level log line (wrong organization, sign-in refused, …)
const report = (extra = {}) => status({ state, command: npx.pre[0] || npx.cmd, ...(problem ? { problem: problem.slice(0, 600), fix: explain(problem) } : {}), ...extra });
report();
let tail = "";
let child;
try {
  // stdin/stdout stay connected to Claude (the MCP protocol); stderr is copied through and kept for diagnosis.
  child = spawn(npx.cmd, [...npx.pre, ...adoServerArgs(settings.org)], { stdio: ["inherit", "inherit", "pipe"], shell: npx.shell });
} catch (e) {
  status({ state: "failed", error: e.message, fix: explain(`ENOENT ${e.message}`) });
  process.stderr.write(`ipayout: cannot start npx (${e.message}). Install Node.js LTS.\n`);
  process.exit(1);
}
child.stderr.on("data", (d) => {
  process.stderr.write(d);
  tail = (tail + d).slice(-4000);
  for (const line of String(d).split("\n")) {
    if (!/"level"\s*:\s*"error"|^\s*(npm ERR!|Error:)/.test(line)) continue;
    try { problem = JSON.parse(line).message || line; } catch { problem = line; }
    report();
  }
});
const running = setTimeout(() => { state = "running"; report(); }, 20_000);
running.unref();
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("error", (e) => {
  clearTimeout(running);
  status({ state: "failed", error: e.message, fix: explain(`ENOENT ${e.message}`) });
  process.stderr.write(`ipayout: cannot start npx (${e.message}). Install Node.js LTS.\n`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  clearTimeout(running);
  if (code === 0 || signal) { state = "stopped"; report(); }
  else status({ state: "failed", exitCode: code, error: tail.trim().slice(-1500), fix: explain(tail) || "Run /ipayout:setup — it checks each part and explains what to change." });
  process.exit(signal ? 1 : code ?? 0);
});
