#!/usr/bin/env node
// Starts Microsoft's Azure DevOps MCP server (@azure-devops/mcp) for the organization from the plugin option.
// Sign-in is Microsoft's own browser sign-in with the user's work account; the token lives only in this process,
// so it ends with the Claude session. The plugin passes no credentials.
import { spawn } from "node:child_process";

const VERSION = "2.11.1";
const raw = String(process.env.IPAYOUT_ADO_ORG || "").trim();
const org = raw.startsWith("${") ? "" : raw;
if (!org) {
  process.stderr.write("ipayout: set the plugin option 'Azure DevOps organization' (Plugins → ipayout → Configure).\n");
  process.exit(1);
}
const isWin = process.platform === "win32";
const child = spawn(isWin ? "npx.cmd" : "npx",
  ["-y", `@azure-devops/mcp@${VERSION}`, org, "-d", "core", "work", "work-items", "repositories", "--authentication", "interactive"],
  { stdio: "inherit", shell: isWin });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => process.exit(signal ? 1 : code ?? 0));
child.on("error", (e) => { process.stderr.write(`ipayout: cannot start npx (${e.message}). Install Node.js LTS.\n`); process.exit(1); });
