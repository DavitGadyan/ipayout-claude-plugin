#!/usr/bin/env node
// Downloads Microsoft's Azure DevOps MCP server into npx's cache in the background. Started detached by ado-mcp.mjs
// the first time (Claude Code ends a server that does not answer within about 30 seconds — a download cut off there
// leaves a broken npm folder). Repairs a broken copy first, holds the download lock, and reports to
// ~/.ipayout/ado-mcp.json for /ipayout:setup. No output to Claude.
import { loadSettings } from "./lib/settings.mjs";
import { installAdoServer, releaseDownloadLock, writeAdoStatus } from "./lib/prereqs.mjs";

const { dataDir } = loadSettings();
try {
  const r = await installAdoServer({ dataDir: null }); // the launcher already holds the lock for this process
  writeAdoStatus(dataDir, r.ok
    ? { state: "downloaded", seconds: r.seconds, ...(r.repaired ? { repaired: r.repaired } : {}), note: "ready — reconnect the ado server (/mcp → plugin:ipayout:ado → Reconnect) or start a new session" }
    : { state: "failed", error: "download failed", output: r.output, fix: r.fix });
} catch (e) {
  writeAdoStatus(dataDir, { state: "failed", error: String(e?.message || e).slice(0, 300) });
} finally {
  releaseDownloadLock(dataDir);
}
