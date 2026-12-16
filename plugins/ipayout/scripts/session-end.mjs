#!/usr/bin/env node
// SessionEnd hook: forget this session's project context. The Azure DevOps sign-in lives only in the ado MCP
// server process (Microsoft sign-in, in memory), so it ends with the session — shared or swapped laptops keep
// nothing; the next session signs in again as whoever uses it.
import { readFileSync } from "node:fs";
import { loadSettings } from "./lib/settings.mjs";
import { clearSession } from "./lib/session.mjs";

export function sessionEnd(data, settings = loadSettings()) {
  clearSession(settings.dataDir, data.session_id);
  return ["session context cleared", "Azure DevOps sign-in ends with the MCP server process"];
}

if (process.argv[1]?.endsWith("session-end.mjs")) {
  try { sessionEnd(JSON.parse(readFileSync(0, "utf8") || "{}")); } catch { /* never block exit */ }
  process.exit(0);
}
