#!/usr/bin/env node
// PostToolUse + PostToolUseFailure hook (a call that FAILED — e.g. Azure DevOps' "not found" — is an answer too:
// Claude Code reports it only to PostToolUseFailure, with the error text instead of a response):
//  1. session_set (factory) → remember this Claude session's org/project/user/repos for the gates;
//  2. `ado` MCP write calls → copy the REAL Azure DevOps response into the run (evidence the factory relies on);
//  3. every tool call while a run is active → audit log (redacted);
//  4. a problem the user must know about (an imported file that was refused, a delivery without the reviewed
//     content) → told to Claude and shown to the user, not only logged;
//  5. board approvals (triage_approve, ticket_draft_approve) → stored in the session with an expiry for the guard;
//     every `ado` response → items read from the project, type states, applied changes, created items (captureBoard).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { PLUGIN_ROOT, loadSettings } from "./lib/settings.mjs";
import { RunStore, TERMINAL, redact } from "./lib/runs.mjs";
import { FRESH_BOARD_STATE, readSession, updateSession, validateContext, writeSession } from "./lib/session.mjs";
import { capture, captureBoard, changeRecordIn, responseObjects } from "./lib/evidence.mjs";
import { parseLedger } from "./lib/ledger.mjs";
import { join } from "node:path";
import { isApprovalId } from "./lib/approvals.mjs";
import { importFile } from "./lib/git.mjs";

const FACTORY = "mcp__plugin_ipayout_factory__"; // exact names: another server called "*_factory" must not count
const HOOK_VERSION = (() => { try { return JSON.parse(readFileSync(join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"), "utf8")).version; } catch { return null; } })();
const ADO = "mcp__plugin_ipayout_ado__";
const failedResponse = (r) => /"isError"\s*:\s*true/.test(JSON.stringify(r || ""));
const sameText = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

/** The run's audit record attached to its ticket: the URL from Azure DevOps' answer, then the link. */
function recordAuditAttachment(store, tool, input, response, out) {
  const name = tool.split("__").pop();
  if (failedResponse(response)) return;
  if (name === "wit_work_item_attachment_upload") {
    const runId = String(input.fileName || "").match(/^ipayout-run-(wi[\w.-]+)\.md$/)?.[1];
    if (!runId) return;
    let run;
    try { run = store.get(runId); } catch { return; }
    const url = responseObjects(response).map((o) => o?.url || o?.attachmentUrl).find((u) => typeof u === "string" && /^https:\/\//.test(u));
    if (!url) return;
    run.evidence ||= { workItem: [], branch: null, pr: null, reviewers: [], prComments: [] };
    run.evidence.auditAttachment = { url, at: new Date().toISOString(), sha: run.auditExport?.sha || null };
    store.save(run);
    store.audit(run.id, { actor: "azure-devops", event: "audit_uploaded", url });
    out.notes.push(`ipayout: audit record uploaded — now link it: wit_work_item_attachment_link {workItemId: ${run.workItemId}, attachmentUrl: "${url}"}`);
  }
  if (name === "wit_work_item_attachment_link") {
    for (const run of store.list()) {
      if (Number(run.workItemId) !== Number(input.workItemId) || run.evidence?.auditAttachment?.url !== input.attachmentUrl) continue;
      run.evidence.auditAttachment.linked = new Date().toISOString();
      store.save(run);
      store.audit(run.id, { actor: "azure-devops", event: "audit_linked", workItemId: run.workItemId });
    }
  }
}

/** Change records read from Azure Repos → a per-project cache, so /ipayout:history shows everyone's requests. */
function cacheChangeRecord(settings, session, input, response) {
  const entry = changeRecordIn(input, response, settings.config.ledger?.dir || "changes", parseLedger);
  if (!entry) return;
  const dir = join(settings.dataDir, "history");
  const file = join(dir, `${String(session.org).replace(/[^\w.-]/g, "_")}__${String(session.project).replace(/[^\w.-]/g, "_")}.json`);
  mkdirSync(dir, { recursive: true });
  let all = {};
  try { all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}; } catch { all = {}; }
  all[`${entry.repository || ""}:${entry.runId}`] = entry;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(all));
  renameSync(tmp, file);
}

/** An approval the factory returned (its own response, not Claude's words) → the session, with this hook's expiry. */
/** The factory's own proposal / draft (not Claude's words): the guard shows exactly this when asking to confirm. */
function storePending(settings, sid, tool, response) {
  if (failedResponse(response) || (tool !== `${FACTORY}triage_propose` && tool !== `${FACTORY}ticket_draft`)) return;
  const o = responseObjects(response).find((x) => x?.proposalId || x?.draftId);
  if (!o || !readSession(settings.dataDir, sid)) return;
  if (tool === `${FACTORY}triage_propose`) writeSession(settings.dataDir, sid, { pendingTriage: { proposalId: o.proposalId, project: o.project, changes: (o.changes || []).slice(0, 200) } });
  else writeSession(settings.dataDir, sid, { pendingDraft: { draftId: o.draftId, preview: o.preview } });
}

function storeApproval(settings, sid, tool, response) {
  const kind = tool === `${FACTORY}triage_approve` ? "triage" : tool === `${FACTORY}ticket_draft_approve` ? "create" : null;
  if (!kind || failedResponse(response)) return;
  const a = responseObjects(response).find((o) => o?.approval)?.approval;
  const session = readSession(settings.dataDir, sid);
  if (!a || a.kind !== kind || !isApprovalId(a.approvalId) || !session || !sameText(a.org, session.org) || !sameText(a.project, session.project)) return;
  const minutes = kind === "triage" ? settings.config.triage?.approval_minutes || 30 : settings.config.new_ticket?.approval_minutes || 10;
  const stamp = { approvedAt: new Date().toISOString(), expires: new Date(Date.now() + minutes * 60_000).toISOString() };
  if (kind === "triage") writeSession(settings.dataDir, sid, { triage: Array.isArray(a.changes) && a.changes.length ? { ...a, ...stamp } : null });
  else writeSession(settings.dataDir, sid, { draft: { ...a, ...stamp, createdId: null } });
}

const cut = (v, n = 600) => { const s = typeof v === "string" ? v : JSON.stringify(v ?? ""); return s.length > n ? `${s.slice(0, n)}…` : s; };

/** A failed call (PostToolUseFailure) as the error response the MCP server sent; null for an interrupted call. */
export function failureAsResponse(data) {
  if (data?.hook_event_name !== "PostToolUseFailure" && !(data?.tool_response === undefined && data?.error !== undefined)) return undefined;
  if (data.is_interrupt) return null; // stopped by the user: not an answer from Azure DevOps
  const text = typeof data.error === "string" ? data.error : JSON.stringify(data.error ?? "failed");
  return { isError: true, content: [{ type: "text", text: text.slice(0, 20000) }] };
}

export function handlePostToolUse(data, settings = loadSettings()) {
  const failure = failureAsResponse(data);
  if (failure !== undefined) data = { ...data, tool_response: failure ?? { isError: true, content: [{ type: "text", text: "interrupted" }] }, interrupted: failure === null };
  const store = new RunStore(settings.dataDir);
  const tool = data.tool_name || "";
  const input = data.tool_input || {};
  const sid = data.session_id || "default";
  const out = { evidence: [], warnings: [], notes: [] }; // warnings: user + Claude; notes: Claude only

  if (tool === `${FACTORY}session_set` && !failedResponse(data.tool_response)) {
    try {
      const ctx = validateContext(input);
      const prev = readSession(settings.dataDir, sid);
      // the same project again (e.g. to add who is signed in): what was read from it stays valid; approvals do not
      const keep = prev && sameText(prev.org, ctx.org) && sameText(prev.project, ctx.project)
        ? { seen: prev.seen || {}, types: prev.types || {}, created: prev.created || [] } : {};
      writeSession(settings.dataDir, sid, { ...ctx, ...FRESH_BOARD_STATE(), ...keep });
      out.session = true;
    } catch { /* invalid → no session */ }
  }
  storeApproval(settings, sid, tool, data.tool_response);
  storePending(settings, sid, tool, data.tool_response);
  // the plugin was updated while Claude kept running: servers (old) and hooks/skills (new) differ
  if (tool.startsWith(FACTORY) && HOOK_VERSION) {
    const v = responseObjects(data.tool_response).find((o) => typeof o?.pluginVersion === "string")?.pluginVersion;
    if (v && v !== HOOK_VERSION) out.warnings.push(`ipayout was updated (${v} → ${HOOK_VERSION}) while Claude was running. Quit Claude completely and open it again before continuing, so every part runs the same version.`);
  }
  if (tool === `${FACTORY}run_start`) {
    const m = cut(data.tool_response, 4000).match(/\\?"id\\?":\s*\\?"(wi[\w.-]+)\\?"/);
    if (m) writeSession(settings.dataDir, sid, { currentRun: m[1] });
  }

  const session = readSession(settings.dataDir, sid);
  const active = store.list({ active: true }).filter((r) => !session || (r.org === session.org && r.project === session.project));

  if (tool.startsWith(ADO) && session && !data.interrupted) {
    const board = captureBoard(session, tool, input, data.tool_response);
    if (board.patch) updateSession(settings.dataDir, sid, () => board.patch);
    for (const e of board.events) if (isApprovalId(e.log) || /^board-[0-9a-f]{16}$/.test(String(e.log))) { const { log, ...event } = e; store.audit(log, event); }
    out.notes.push(...board.notes);
    out.warnings.push(...(board.warnings || []));
  }

  if (tool.startsWith(ADO) && session) recordAuditAttachment(store, tool, input, data.tool_response, out);
  if (tool === `${ADO}repo_file` && session) cacheChangeRecord(settings, session, input, data.tool_response);

  if (tool.startsWith(ADO) && !data.interrupted) {
    for (const run of active) {
      let what = capture(run, tool, input, data.tool_response);
      if (what && typeof what === "object" && what.importFile) {
        // file fetched through the ado MCP during the import → write it into the run's scratch workspace
        const { path, content } = what.importFile;
        if (!run.workspace?.worktree) {
          what = `import of ${path} skipped: no workspace yet`;
          out.notes.push(`ipayout: ${path} was not imported because run ${run.id} has no workspace yet — call factory workspace_prepare, then fetch the files again.`);
        } else try {
          importFile(run.workspace.worktree, path, content);
          what = what.what;
        } catch (e) {
          what = `import of ${path} refused: ${e.message}`;
          out.warnings.push(`ipayout: ${path} was NOT written to the workspace of run ${run.id} (${e.message}). Stop and tell the user; do not copy the file in another way.`);
        }
      } else if (what && typeof what === "object") {
        if (what.warn) out.warnings.push(`ipayout: ${what.what}. Stop and tell the user; this file must be fixed in Azure Repos.`);
        if (what.tell) out.warnings.push(`ipayout: ${what.tell}`);
        if (what.note) out.notes.push(`ipayout: ${what.note}`);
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
  try {
    const data = JSON.parse(readFileSync(0, "utf8") || "{}");
    const { warnings, notes } = handlePostToolUse(data);
    if (warnings.length || notes.length) {
      process.stdout.write(JSON.stringify({
        ...(warnings.length ? { systemMessage: warnings.join("\n") } : {}),
        hookSpecificOutput: { hookEventName: data.hook_event_name === "PostToolUseFailure" ? "PostToolUseFailure" : "PostToolUse", additionalContext: [...warnings, ...notes].join("\n") },
      }));
    }
  } catch { /* auditing must never break the session */ }
  process.exit(0);
}
