#!/usr/bin/env node
// PostToolUse hook:
//  1. session_set (factory) → remember this Claude session's org/project/user/repos for the gates;
//  2. `ado` MCP write calls → copy the REAL Azure DevOps response into the run (evidence the factory relies on);
//  3. every tool call while a run is active → audit log (redacted).
import { readFileSync } from "node:fs";
import { loadSettings } from "./lib/settings.mjs";
import { RunStore, TERMINAL, redact } from "./lib/runs.mjs";
import { readSession, validateContext, writeSession } from "./lib/session.mjs";
import { capture } from "./lib/evidence.mjs";
import { importFile } from "./lib/git.mjs";

const cut = (v, n = 600) => { const s = typeof v === "string" ? v : JSON.stringify(v ?? ""); return s.length > n ? `${s.slice(0, n)}…` : s; };

export function handlePostToolUse(data, settings = loadSettings()) {
  const store = new RunStore(settings.dataDir);
  const tool = data.tool_name || "";
  const input = data.tool_input || {};
  const sid = data.session_id || "default";
  const out = { evidence: [] };

  if (tool.endsWith("_factory__session_set") && !/"isError"\s*:\s*true/.test(JSON.stringify(data.tool_response || ""))) {
    try { writeSession(settings.dataDir, sid, validateContext(input)); out.session = true; } catch { /* invalid → no session */ }
  }
  if (tool.endsWith("_factory__run_start")) {
    const m = cut(data.tool_response, 4000).match(/\\?"id\\?":\s*\\?"(wi[\w.-]+)\\?"/);
    if (m) writeSession(settings.dataDir, sid, { currentRun: m[1] });
  }

  const session = readSession(settings.dataDir, sid);
  const active = store.list({ active: true }).filter((r) => !session || (r.org === session.org && r.project === session.project));

  if (tool.startsWith("mcp__plugin_ipayout_ado__")) {
    for (const run of active) {
      let what = capture(run, tool, input, data.tool_response);
      if (what && typeof what === "object" && what.importFile) {
        // file fetched through the ado MCP during the import → write it into the run's scratch workspace
        try { importFile(run.workspace.worktree, what.importFile.path, what.importFile.content); }
        catch (e) { what = { what: `import of ${what.importFile.path} refused: ${e.message}` }; }
        what = what.what;
      }
      if (what) {
        store.save(run);
        store.audit(run.id, { actor: "azure-devops", event: "evidence", tool, what });
        out.evidence.push({ run: run.id, what });
      }
    }
  }

  const runId = JSON.stringify(input).match(/"runId":"(wi[\w.-]+)"/)?.[1] || session?.currentRun;
  if (runId) {
    try {
      const run = store.get(runId);
      if (!TERMINAL.includes(run.state) || tool.includes("_factory__")) {
        store.audit(runId, {
          actor: data.agent_type ? `subagent:${data.agent_type}` : "claude", event: "tool_call", tool,
          input: redact(cut(input)), result: redact(cut(data.tool_response, 300)),
        });
      }
    } catch { /* run deleted */ }
  }
  return out;
}

if (process.argv[1]?.endsWith("audit.mjs")) {
  try { handlePostToolUse(JSON.parse(readFileSync(0, "utf8") || "{}")); } catch { /* auditing must never break the session */ }
  process.exit(0);
}
