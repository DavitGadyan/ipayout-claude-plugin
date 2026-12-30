#!/usr/bin/env node
// UserPromptSubmit hook: one case only. The first Azure DevOps call of a session opens the Microsoft sign-in; when
// that window stays hidden the call hangs, the user presses Esc, and no other hook runs. The guard noted that the call
// started (sessions/<sid>.browser.json pendingAdo) and audit.mjs clears it when the call returns — so a pending call
// older than 20 seconds when the user types again was interrupted: show them how to get the sign-in back (once).
// Runs on every prompt in every project: builtins only, no file → exit at once, never fails.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function stuckSignIn(data, { dataDir, now = Date.now() } = {}) {
  const sid = String(data?.session_id || "default").replace(/[^\w-]/g, "");
  const file = join(dataDir, "sessions", `${sid}.browser.json`);
  if (!existsSync(file)) return null;
  let state;
  try { state = JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
  const p = state?.pendingAdo;
  if (!p?.at || now - Date.parse(p.at) < 20_000) return null;
  try { writeFileSync(file, JSON.stringify({ ...state, pendingAdo: null }), { mode: 0o600 }); } catch { /* shown once anyway */ }
  return p;
}

if (process.argv[1]?.endsWith("prompt.mjs")) {
  try {
    const raw = readFileSync(0, "utf8");
    const dataDir = (process.env.IPAYOUT_DATA_DIR || "").trim() || join(homedir(), ".ipayout");
    const p = stuckSignIn(JSON.parse(raw || "{}"), { dataDir });
    if (p) {
      const { guide } = await import("./lib/guidance.mjs");
      const g = guide("ado-signin-stuck");
      process.stdout.write(JSON.stringify({ systemMessage: `ipayout: ${g.text}`, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: `${g.claude} (The interrupted call was ado ${p.tool}.)` } }));
    }
  } catch { /* never block a prompt */ }
  process.exit(0);
}
