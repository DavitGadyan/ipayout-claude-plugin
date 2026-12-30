#!/usr/bin/env node
// PreToolUse entry point (hooks/hooks.json). Claude Code treats a hook that crashes as "go ahead", and a guard that
// cannot load its own files — one quarantined by antivirus, a half-finished plugin update — crashes before it can
// decide anything. This file uses Node's builtins only: it reads the hook input, then loads the guard. When the guard
// cannot load, the plugin's own tools and any call during ipayout work (this session chose a board project) are
// blocked with the fix; everything else (the user's other projects) goes ahead.
import { existsSync, readFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// = lib/guidance.mjs "plugin-damaged" (a test keeps them equal; that file may be the one that is missing)
export const DAMAGED = "A part of the ipayout plugin is missing or blocked (often antivirus). Update or reinstall it (/plugin → ipayout), then restart Claude.";

/** Block when the guard cannot load? Only for the plugin's tools and during ipayout work. */
export function mustBlock(data, dataDir) {
  const tool = String(data?.tool_name || "");
  if (tool.startsWith("mcp__plugin_ipayout_")) return true;
  const sid = String(data?.session_id || "default").replace(/[^\w-]/g, "");
  return existsSync(join(dataDir, "sessions", `${sid}.json`));
}

if (process.argv[1]?.endsWith("guard-boot.mjs")) {
  let raw = "";
  try { raw = readFileSync(0, "utf8"); } catch { /* no input */ }
  try {
    const { runGuard } = await import("./guard.mjs");
    runGuard(raw);
  } catch (e) {
    let data = {};
    try { data = JSON.parse(raw || "{}"); } catch { /* not JSON */ }
    const dataDir = String(process.env.IPAYOUT_DATA_DIR || "").trim() || join(homedir(), ".ipayout");
    if (mustBlock(data, dataDir)) {
      const msg = `Blocked by i-payout guard: ${DAMAGED} (${String(e?.code || e?.message || e).slice(0, 120)})\n`;
      try { writeSync(2, msg); } catch { process.stderr.write(msg); }
      process.exit(2);
    }
    process.exit(0);
  }
}
