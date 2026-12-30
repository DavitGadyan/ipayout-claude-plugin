// Work mode: how much Claude asks, and whether the plan and the delivery need the user's click.
//   ask (default) — only critical questions (at most 3); one click for the plan, one for the delivery.
//   deduce        — at most 2 questions (critical AND unclear); everything else is deduced and listed for checking;
//                   the plan and the delivery are approved automatically.
// In every mode the user still decides: payout code, overriding a critic block, lifting a review block, board
// triage and new work items. A person always merges.
// The user's own choice (/ipayout:mode, stored by the plugin in its protected records folder) wins over the plugin
// option "Approval mode" (ask | auto | deduce). The legacy option value "auto" keeps its meaning: no approval clicks,
// questions as in ask.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MODE_NAMES = ["ask", "deduce"];
const clean = (v) => { const s = String(v ?? "").trim().toLowerCase(); return s.startsWith("${") ? "" : s; };
const modeFile = (dataDir) => join(dataDir, "prefs", "mode.json");

/** The user's stored choice, or null. */
export function readModeChoice(dataDir) {
  if (!dataDir) return null;
  try {
    const o = JSON.parse(readFileSync(modeFile(dataDir), "utf8"));
    return MODE_NAMES.includes(o?.mode) ? { mode: o.mode, at: o.at || null, by: o.by || null } : null;
  } catch { return null; }
}

/** Store the user's choice (atomic write). Only the factory calls this — the guard keeps Claude's tools out. */
export function writeModeChoice(dataDir, mode, by = null) {
  if (!MODE_NAMES.includes(mode)) throw new Error(`mode: ${MODE_NAMES.join(" | ")}`);
  const dir = join(dataDir, "prefs");
  mkdirSync(dir, { recursive: true });
  const file = modeFile(dataDir);
  const tmp = `${file}.${process.pid}.tmp`;
  const value = { mode, at: new Date().toISOString(), by };
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
  return value;
}

/** The plugin option "Approval mode" as Claude Code passes it to the servers and hooks. */
export const modeOption = (env = process.env) => clean(env.CLAUDE_PLUGIN_OPTION_APPROVAL_MODE || env.IPAYOUT_APPROVAL_MODE);

/** Effective mode: { mode, autoApprove, maxQuestions, source, describe }. */
export function workMode(dataDir, option = modeOption()) {
  const choice = readModeChoice(dataDir);
  const opt = clean(option);
  const mode = choice?.mode || (opt === "deduce" ? "deduce" : "ask");
  const autoApprove = mode === "deduce" || (!choice && opt === "auto");
  return {
    mode,
    autoApprove,
    // ask: "if in doubt, ask" — everything the code and the ticket do not answer is asked (in one comment to the
    // ticket creator); deduce: at most 2 questions, the rest deduced and listed for checking in the PR
    maxQuestions: mode === "deduce" ? 2 : 8,
    source: choice ? `chosen with /ipayout:mode${choice.at ? ` (${choice.at.slice(0, 10)})` : ""}` : opt ? "plugin option 'Approval mode'" : "default",
    describe: mode === "deduce"
      ? "deduce — Claude deduces almost everything (at most 2 critical questions) and approves the plan and the delivery itself; payout code, critic blocks, review blocks, board triage and new tickets still need you"
      : autoApprove
        ? "ask, approvals automatic (plugin option 'auto') — Claude answers what the code shows and asks about everything else (to the ticket creator); no clicks for the plan and the delivery"
        : "ask — Claude answers what the code shows and asks about everything else (to the ticket creator); one click for the plan and one for the delivery",
  };
}
