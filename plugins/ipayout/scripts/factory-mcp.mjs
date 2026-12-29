#!/usr/bin/env node
// i-payout "factory" MCP server (stdio, zero dependencies). LOCAL ONLY: it never talks to Azure DevOps and holds
// no credentials. Azure Boards/Repos are used through Microsoft's remote Azure DevOps MCP server (`ado`), signed in
// per user by Claude. The factory owns the session context, the run state machine with its gates, the isolated
// local scratch workspace (filled and delivered through the ado MCP), allowlisted checks, diff, change record, audit.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PLUGIN_ROOT, loadSettings, publicSettings, scratchRoot } from "./lib/settings.mjs";
import { RunError, RunStore, STATES, TERMINAL } from "./lib/runs.mjs";
import { validateContext } from "./lib/session.mjs";
import { FILL, ticketUpdatedDuring } from "./lib/evidence.mjs";
import { ADO_MCP_PACKAGE, ADO_MCP_VERSION, checkPrereqs, installAdoServer, readAdoStatus } from "./lib/prereqs.mjs";
import { buildDraftFields, isApprovalId, newApprovalId, triageUpdateCall, validateTriageChanges } from "./lib/approvals.mjs";
import { isRecordOf, ledgerEntry, readLedgerDir, renderLedger, writeLedger } from "./lib/ledger.mjs";
import { inAllowedFolders, isInside } from "./lib/paths.mjs";
import * as G from "./lib/git.mjs";
import { MODE_NAMES, workMode, writeModeChoice } from "./lib/mode.mjs";

const settings = loadSettings();
const wm = () => workMode(settings.dataDir); // read each time: /ipayout:mode can change it during the session
export const PLUGIN_VERSION = (() => { try { return JSON.parse(readFileSync(join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"), "utf8")).version; } catch { return "unknown"; } })();
const store = new RunStore(settings.dataDir);
const policy = settings.config;
let session = null; // chosen by the user in this Claude session (memory only)
let triageProposal = null; // the last board triage proposal (memory only; approved with triage_approve)
// questions where a wrong guess costs money, security, data or compliance: never assumed, always asked when unclear
const RISKY_QUESTION = /\b(fees?|amounts?|payouts?|pay-outs?|round(ing|ed)?|currenc(y|ies)|limits?|refunds?|charges?|pric(e|es|ing)|tax(es)?|interest|balances?|settlements?|pci|card(holder)?s?|cvv|kyc|aml|sanctions?|passwords?|secrets?|tokens?|permissions?|roles?|authenticat\w*|authori[sz]\w*|delet\w*|purg\w*|migrat\w*|gdpr|personal data|compliance|legal)\b/i;
let ticketDraft = null; // the last new-ticket draft (memory only; approved with ticket_draft_approve)
const rand = () => randomBytes(3).toString("hex");
const minutesOld = (t) => (Date.now() - t) / 60_000;
const activeRunIds = (s) => store.list({ active: true }).filter((r) => sameRepo(r.org, s.org) && sameRepo(r.project, s.project)).map((r) => r.workItemId);

const LEDGER_DIR = policy.ledger?.dir || "changes";
// The review covers every changed file except this ticket's own change record (written by the plugin after review).
const recordSpecs = (run) => [`:(exclude,glob)${LEDGER_DIR}/**/*-wi${Number(run.workItemId)}.md`, `:(exclude,glob)${LEDGER_DIR}/**/*-wi${Number(run.workItemId)}-fix-*.md`];
const hashDiff = (run) => createHash("sha256").update(G.diff(run, { exclude: recordSpecs(run) })).digest("hex").slice(0, 16);
const changed = (run) => G.changedFiles(run).filter((f) => !isRecordOf(run, LEDGER_DIR)(f));

/** Payout / sensitive code: the repo's `.ipayout.json` "sensitive" section as committed in the baseline (the ticket
 *  cannot change it) applied to the real changed files. */
function sensitiveOf(run, files) {
  let conf = {};
  try { conf = JSON.parse(G.git(["show", `${run.workspace.baseRef}:.ipayout.json`], { cwd: run.workspace.worktree }).out || "{}").sensitive || {}; } catch { conf = {}; }
  const paths = Array.isArray(conf.paths) ? conf.paths.map(String) : [];
  return { paths, files: paths.length ? files.filter((f) => inAllowedFolders(f, paths, { win: false })) : [], label: conf.label || "payout-code", reviewers: Array.isArray(conf.reviewers) ? conf.reviewers : [] };
}

/** Which state to set: config.json states.<key> — "auto" (by category), a state name, or {"<type>": "<state>"}. */
function stateRule(key, category, type) {
  const v = policy.states?.[key];
  const named = typeof v === "string" && v !== "auto" ? v : v && typeof v === "object" ? (v[type] || v["*"]) : null;
  if (named) return `"${named}" (company setting states.${key})`;
  const column = key === "active" ? `${policy.board?.columns?.active || "Doing"} column` : `${policy.board?.columns?.review || "PR"} column`;
  return `the board's ${key} state for its type — ado work_board_columns action targets → targets.<type>.${key}.state (the ${column}); no board tool: the first ${category}-category state${key === "review" ? " (else a state named like review)" : ""}`;
}
const need = (cond, msg) => { if (!cond) throw new RunError(msg); };
const needSession = () => { need(session, "no project selected in this session — run /ipayout:start (sign in, pick organization and project)"); return session; };
const sameRepo = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
const oneOf = (value, allowed, name) => need(allowed.includes(value), `${name} must be exactly one of: ${allowed.join(", ")}`);
/** The signed-in user as Azure DevOps reported it: session (@Me lookup) or the run's own ticket-update responses. */
const me = (run) => session?.user || run?.evidence?.actor || null;

function sessionRepo(name) {
  const s = needSession();
  const repo = s.repos.find((r) => sameRepo(r.name, name));
  need(repo, `repository "${name}" is not one of the repositories you can use in ${s.project} (from /ipayout:start)`);
  return repo;
}

function needRunInSession(run) {
  const s = needSession();
  need(sameRepo(run.org, s.org) && sameRepo(run.project, s.project), `run ${run.id} belongs to ${run.org}/${run.project}, but this session uses ${s.org}/${s.project}`);
  return s;
}

function latestChecks(run) {
  const byName = new Map();
  for (const c of run.checks) byName.set(c.name, c);
  return [...byName.values()];
}

function report(run) {
  const ev = run.evidence || {};
  const last = latestChecks(run);
  const tickets = (ev.workItem || []).filter((e) => !e.comment);
  const lines = [
    `Run ${run.id} — ${run.state.toUpperCase()}`,
    `Work item: #${run.workItemId} ${run.title || ""} (${run.org}/${run.project}) for ${run.user || "-"}`,
    `Repository: ${run.workspace?.repo || run.repo?.name || "-"}  Branch: ${run.workspace?.branch || run.plannedBranch || "-"}`,
    `Plan critique: ${run.critique?.plan ? `${run.critique.plan.verdict} (${run.critique.plan.points.length} points)` : "not run"}`,
    `Plan approved: ${run.approvals.plan ? `yes (${run.approvals.plan.by}, ${run.approvals.plan.at})` : "no"}`,
    `Branch created in Azure Repos: ${ev.branch ? (ev.branch.ok ? "yes" : "FAILED") : "no"}`,
    `Checks: ${last.length ? last.map((c) => `${c.name} ${c.passed ? "passed" : `FAILED (exit ${c.exitCode})`}`).join(", ") : "not run"}`,
    `Code review: ${run.review.decision || "not run"} after ${run.review.cycles} fix cycle(s)`,
    `Delivery critique: ${run.critique?.delivery ? `${run.critique.delivery.verdict} (${run.critique.delivery.points.length} points)` : "not run"}`,
    `Delivery approved: ${run.approvals.delivery ? `yes (${run.approvals.delivery.by})` : "no"}`,
    `Commit: ${run.commit?.sha || "-"}   Change record: ${run.ledger || "not written"}`,
    `Delivered to Azure Repos: ${run.push?.ok ? `${run.push.files} file(s) on ${run.push.branch}` : run.delivery ? `in progress (${Object.values(ev.filesWritten || {}).filter((w) => w.ok).length}/${run.delivery.files.length})` : "not done"}`,
    `PR: ${ev.pr?.id ? `!${ev.pr.id} ${ev.pr.isDraft ? "(draft)" : "(NOT draft)"} ${ev.pr.url}` : ev.pr ? `FAILED: ${ev.pr.error}` : "not created"}`,
    `Reviewers requested: ${(ev.reviewers || []).length ? ev.reviewers.map((r) => (r.ok ? "ok" : "FAILED")).join(", ") : "none recorded"}`,
    `Ticket updates (from Azure DevOps responses): ${tickets.length ? tickets.map((t) => (t.ok ? `${t.state} [${t.tags || ""}]` : "FAILED")).join(" → ") : "none"}`,
  ];
  if (run.error) lines.push(`Problem: ${run.error}`);
  return lines.join("\n");
}

/** What Claude sends per file: only the path (content FILL) — the plugin's hook puts in the exact reviewed content. */
function deliveryInstructions(run, files) {
  return {
    branch: run.plannedBranch, commitMessage: run.delivery.commitMessage,
    files: files.map((f) => ({ path: f.path, action: f.action })),
    how: `For each file call ado repo_file_write { action, repositoryId: "${run.repo?.name}", project: "${run.project}", branchName: "${run.plannedBranch}", path, content: "${FILL}", commitMessage } — one at a time. Do NOT paste file contents: the plugin inserts the exact reviewed file. Then factory delivery_verify.`,
  };
}

const TOOLS = {
  status: {
    description: "Show this session's context (organization, project, user, repositories — chosen with /ipayout:start), the neutral team policy, prerequisites with a fix for each problem (Node.js, Git, npx, organization option), what the Azure DevOps MCP server last reported (adoServer) and active runs. Read-only. Call this first.",
    schema: {},
    run() {
      const checks = checkPrereqs({ org: settings.org });
      return {
        pluginVersion: PLUGIN_VERSION,
        ready: checks.every((c) => c.ok),
        prerequisites: checks,
        adoServer: readAdoStatus(settings.dataDir) || { state: "unknown", note: "the ado server has not reported yet in this or an earlier session" },
        platform: process.platform,
        organization: settings.org || "not set — plugin option 'Azure DevOps organization'",
        workMode: `${wm().describe} (${wm().source}; change with /ipayout:mode)`,
        session: session || "none — run /ipayout:start",
        policy: publicSettings(settings).policy,
        workspaceRoot: settings.workspaceRoot,
        runWorkspaces: scratchRoot(settings),
        activeRuns: store.list({ active: true }).map((r) => ({ id: r.id, workItemId: r.workItemId, project: `${r.org}/${r.project}`, state: r.state })),
      };
    },
  },

  setup_install: {
    description: `Download (once per computer) Microsoft's Azure DevOps MCP server package ${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION} that the ado server runs, so it starts within Claude's time limit, and report the exact problem when it cannot (no internet, company proxy or certificate, blocked registry). Takes up to a few minutes the first time. Used by /ipayout:setup.`,
    schema: {},
    async run() {
      const r = await installAdoServer();
      return r.ok
        ? { ...r, next: "Downloaded. If the ado tools were missing or failed earlier in this session, reconnect the ado server (type /mcp → plugin:ipayout:ado → Reconnect) or quit and reopen Claude; then run /ipayout:start." }
        : r;
    },
  },

  // ---------- board status triage (/ipayout:triage): propose → the user approves → one update per approved change
  triage_propose: {
    description: "Board triage, step 1: record the suggested state changes for open work items of this session's project, read just before with ado (wit_work_item get_batch incl. System.TeamProject, get_type). Each change: {id, title, type, assignee, from (current state), to (suggested state of that type), toCategory (category of `to`: Proposed | InProgress | Resolved — Completed/Removed are human actions), rev (revision as read), reason (one line)}. Keeps one proposal; show the returned rows to the user, then triage_approve with the ids the user chose.",
    schema: { changes: { type: "array" }, missingColumns: { type: "array", description: "[{team, state, type}] states with open items but no board column" }, total: { type: "number" }, required: ["changes"] },
    run(a) {
      const s = needSession();
      const changes = validateTriageChanges(a.changes, policy, activeRunIds(s));
      triageProposal = { proposalId: `p-${Date.now()}-${rand()}`, at: Date.now(), project: s.project, changes, missingColumns: Array.isArray(a.missingColumns) ? a.missingColumns.slice(0, 50) : [] };
      return {
        proposalId: triageProposal.proposalId, project: s.project, count: changes.length, reviewed: a.total ?? null, changes,
        rows: changes.map((c) => `#${c.id} · ${c.title} · ${c.type} · ${c.assignee || "unassigned"} · ${c.from} → ${c.to} · ${c.reason}`),
        missingColumns: triageProposal.missingColumns,
        next: "Show one table. AskUserQuestion: Apply all / Choose (multi-select) / None — always ask, also in auto mode. Then triage_approve {proposalId, ids}: Claude Code shows the exact changes and the user confirms with Allow.",
      };
    },
  },

  triage_approve: {
    description: "Board triage, step 2: record the USER's approval of some or all proposed changes (only after they chose in the question dialog). Returns the approval and the exact ado wit_work_item_write update calls — send each exactly as given, one at a time, never retried. ids: [] withdraws an earlier approval.",
    schema: { proposalId: { type: "string" }, ids: { type: "array", items: { type: "number" } }, required: ["proposalId", "ids"] },
    run(a) {
      const s = needSession();
      need(triageProposal && triageProposal.proposalId === a.proposalId && sameRepo(triageProposal.project, s.project), "no such proposal in this project — run triage_propose again");
      need(minutesOld(triageProposal.at) <= (policy.triage?.approval_minutes || 30), "the proposal is too old — read the items again and propose again");
      const ids = (a.ids || []).map(Number);
      need(new Set(ids).size === ids.length, "an id is listed twice");
      const unknown = ids.filter((id) => !triageProposal.changes.some((c) => c.id === id));
      need(!unknown.length, `not in the proposal: ${unknown.map((i) => `#${i}`).join(", ")}`);
      const changes = triageProposal.changes.filter((c) => ids.includes(c.id));
      const approvalId = newApprovalId("triage", rand());
      const approvedBy = session.user?.email || "the signed-in Azure DevOps user";
      store.audit(approvalId, { actor: "user", event: "triage_approved", approvedBy, changes, missingColumns: triageProposal.missingColumns });
      triageProposal = null;
      return {
        approval: { kind: "triage", approvalId, org: s.org, project: s.project, approvedBy, changes },
        apply: changes.map((c) => triageUpdateCall(s.project, c)),
        how: changes.length
          ? "For each entry of apply: ado wit_work_item_write with exactly that input, one at a time. A blocked or failed call: show the message and go on with the next — never retry. Then triage_report {approvalId}."
          : "Approval withdrawn — nothing will be changed.",
      };
    },
  },

  triage_report: {
    description: "Board triage, step 3: what really changed, from the recorded Azure DevOps responses only: applied, failed and not sent, plus board columns to add. Read-only.",
    schema: { approvalId: { type: "string" }, required: ["approvalId"] },
    run(a) {
      need(isApprovalId(a.approvalId) && a.approvalId.startsWith("triage-"), "not a triage approval id");
      const log = store.readAudit(a.approvalId, 1000);
      const approved = log.find((e) => e.event === "triage_approved");
      need(approved, "no such approval");
      const results = new Map(log.filter((e) => e.event === "triage_applied").map((e) => [e.id, e]));
      const row = (c) => ({ id: c.id, title: c.title, from: c.from, to: c.to });
      return {
        applied: approved.changes.filter((c) => results.get(c.id)?.ok).map((c) => ({ ...row(c), boardColumn: results.get(c.id).boardColumn || "(no column — hidden on the board)" })),
        failed: approved.changes.filter((c) => results.has(c.id) && !results.get(c.id).ok).map((c) => ({ ...row(c), error: results.get(c.id).error })),
        notSent: approved.changes.filter((c) => !results.has(c.id)).map(row),
        missingColumns: approved.missingColumns || [],
      };
    },
  },

  // ---------- new ticket (/ipayout:new): draft → the user approves → one create
  ticket_draft: {
    description: "New work item, step 1: build the exact new work item in the TICKET FORMAT (CONVENTIONS 'Ticket format') from the user's request, after asking type, assignee and only critical missing values (money, security, data) — Claude writes the rest. {workItemType, title ('<verb> <what> <where>', ≤120), goal (why + for whom, user's words), change (what should be different afterwards / a Bug's expected behaviour), current? (how it works now; a Bug's actual behaviour — required for Bug), steps? [] (steps to reproduce — required for Bug), inScope? [], outOfScope? [], notes? (where: screen/API/file, examples, links — no customer data), acceptanceCriteria [] (1–10 checkable lines, 'Given … when … then …' or exact values, written from the user's words; the user accepts them with the draft), repo (a session repository → tag repo:<name>), assignee {kind: me|unassigned|person, value: email for person}, descriptionField? ('System.Description' | 'Microsoft.VSTS.TCM.ReproSteps' for bugs), acceptanceField? (null when the type has no Microsoft.VSTS.Common.AcceptanceCriteria — the criteria then go into the description), format? (Markdown|Html), priority? (1-4), areaPath?, iterationPath? (inside the project)}. The plugin writes the sections itself. Show the preview; then ticket_draft_approve.",
    schema: {
      workItemType: { type: "string" }, title: { type: "string" }, goal: { type: "string" }, change: { type: "string" }, current: { type: "string" },
      steps: { type: "array", items: { type: "string" } }, inScope: { type: "array", items: { type: "string" } }, outOfScope: { type: "array", items: { type: "string" } },
      notes: { type: "string" }, acceptanceCriteria: { type: "array", items: { type: "string" } },
      repo: { type: "string" }, assignee: { type: "object" }, descriptionField: { type: "string" }, acceptanceField: { type: ["string", "null"] },
      format: { type: "string", enum: ["Markdown", "Html"] }, priority: { type: "number" }, areaPath: { type: "string" }, iterationPath: { type: "string" },
      required: ["workItemType", "title", "goal", "change", "acceptanceCriteria", "repo", "assignee"],
    },
    run(a) {
      const s = needSession();
      const repo = sessionRepo(a.repo);
      const built = buildDraftFields(a, { project: s.project, user: s.user, repo: repo.name, policy });
      ticketDraft = { draftId: `d-${Date.now()}-${rand()}`, at: Date.now(), project: s.project, workItemType: built.workItemType, title: a.title.trim(), fields: built.fields, assignee: a.assignee };
      return {
        draftId: ticketDraft.draftId,
        preview: { project: s.project, type: built.workItemType, title: ticketDraft.title, assignee: a.assignee?.kind === "me" ? s.user?.email : a.assignee?.kind === "person" ? a.assignee.value : "unassigned", fields: built.fields.map((f) => ({ name: f.name, value: String(f.value).slice(0, 4000) })) },
        next: "Show the preview, then ticket_draft_approve {draftId, title, workItemType}: Claude Code shows the draft and the user confirms with Allow (Deny → ask what to change).",
      };
    },
  },

  ticket_draft_approve: {
    description: "New work item, step 2: record the USER's approval of the draft (only after they chose Create). Returns the exact ado wit_work_item_write create call — send it once, exactly as given.",
    schema: { draftId: { type: "string" }, title: { type: "string" }, workItemType: { type: "string" }, required: ["draftId", "title", "workItemType"] },
    run(a) {
      const s = needSession();
      need(ticketDraft && ticketDraft.draftId === a.draftId && sameRepo(ticketDraft.project, s.project), "no such draft in this project — run ticket_draft again");
      need(a.title === ticketDraft.title && a.workItemType === ticketDraft.workItemType, "title and type must be exactly the draft's (as shown to the user)");
      need(minutesOld(ticketDraft.at) <= (policy.new_ticket?.approval_minutes || 10), "the draft is too old — draft it again");
      const approvalId = newApprovalId("create", rand());
      const approvedBy = session.user?.email || "the signed-in Azure DevOps user";
      const { workItemType, fields } = ticketDraft;
      store.audit(approvalId, { actor: "user", event: "create_approved", approvedBy, workItemType, title: ticketDraft.title });
      ticketDraft = null;
      return {
        approval: { kind: "create", approvalId, org: s.org, project: s.project, workItemType, fields, approvedBy },
        call: { action: "create", project: s.project, workItemType, fields },
        how: "ado wit_work_item_write with exactly `call`, once. The plugin reports the new id; then follow /ipayout:ticket for it.",
      };
    },
  },

  session_set: {
    description: "Set this session's context after the user signed in to Azure DevOps (ado MCP) and chose an organization and project: {org, project, user, repos:[{name,id,remoteUrl,defaultBranch}]} — only repositories the ado MCP listed for this user. `user` {name,email} only as returned by Azure DevOps for @Me (never from git config or a guess); omit it if Azure DevOps has not reported it yet. Every later step is limited to this context.",
    schema: { org: { type: "string" }, project: { type: "string" }, user: { type: "object" }, repos: { type: "array" }, required: ["org", "project", "repos"] },
    run(a) {
      session = validateContext(a);
      triageProposal = null; // proposals and drafts belong to the project they were made for
      ticketDraft = null;
      return { session, note: "Context set for this session only. Nothing is stored about the sign-in." };
    },
  },

  session_get: {
    description: "Return this session's context (organization, project, user, repositories). Read-only.",
    schema: {},
    run() { return session ? { ...session, workMode: wm().mode, workModeDetail: wm().describe } : { none: true, hint: "run /ipayout:start", workMode: wm().mode }; },
  },

  mode_set: {
    description: "Set the user's work mode (kept for this user on this computer, across sessions): 'ask' (default — only critical questions, at most 3; one click for the plan and one for the delivery) or 'deduce' (at most 2 critical questions, everything else deduced and listed for checking in the PR; plan and delivery approved automatically). Payout code, critic blocks, review blocks, board triage and new tickets still need the user in every mode. Switching to deduce is confirmed by the user in Claude Code's own prompt. Use only when the user asks for it (/ipayout:mode, /ipayout:setup).",
    schema: { mode: { type: "string", enum: MODE_NAMES }, required: ["mode"] },
    run(a) {
      oneOf(a.mode, MODE_NAMES, "mode");
      writeModeChoice(settings.dataDir, a.mode, session?.user?.email || null);
      const m = wm();
      return { mode: m.mode, autoApprove: m.autoApprove, maxQuestions: m.maxQuestions, describe: m.describe, note: "Takes effect at once, also for a run in progress; no restart needed." };
    },
  },

  ledger_list: {
    description: "List recorded change requests (change records committed with each PR, grouped by requester) in the workspace checkouts and run worktrees. Filter by requester, repository or work item.",
    schema: { requester: { type: "string" }, repo: { type: "string" }, workItemId: { type: "number" } },
    run(a) {
      const root = settings.workspaceRoot;
      const dirs = [root];
      for (const d of existsSync(root) ? readdirSync(root, { withFileTypes: true }) : []) if (d.isDirectory() && existsSync(join(root, d.name, ".git"))) dirs.push(join(root, d.name));
      const scratch = scratchRoot(settings);
      for (const wt of new Set([join(root, ".ipayout", "worktrees"), join(scratch, "worktrees"), join(scratch, "w")])) {
        if (existsSync(wt)) for (const d of readdirSync(wt)) dirs.push(join(wt, d));
      }
      const byRun = new Map();
      const keep = (e, where) => {
        const prev = byRun.get(e.runId);
        if (!prev || (e.recordedAt || "") > (prev.recordedAt || "")) byRun.set(e.runId, { ...e, checkout: where });
      };
      for (const dir of dirs) for (const e of readLedgerDir(dir, LEDGER_DIR)) keep(e, dir);
      // change records read from Azure Repos (all users' requests), cached by the PostToolUse hook
      if (session) {
        const cache = join(settings.dataDir, "history", `${String(session.org).replace(/[^\w.-]/g, "_")}__${String(session.project).replace(/[^\w.-]/g, "_")}.json`);
        try { for (const e of Object.values(JSON.parse(readFileSync(cache, "utf8")))) keep(e, `Azure Repos: ${e.repository || "?"}`); } catch { /* no shared history read yet */ }
      }
      const q = (v) => String(v || "").toLowerCase();
      return [...byRun.values()]
        .filter((e) => !a.requester || q(e.requestedBy?.email).includes(q(a.requester)) || q(e.requestedBy?.name).includes(q(a.requester)))
        .filter((e) => !a.repo || q(e.repository) === q(a.repo))
        .filter((e) => !a.workItemId || e.workItemId === a.workItemId)
        .sort((x, y) => (y.requestedAt || "").localeCompare(x.requestedAt || ""));
    },
  },

  run_start: {
    description: "Start (or resume) a run for one work item of this session's project. Returns the existing active run for the same work item instead of a duplicate.",
    schema: {
      workItemId: { type: "number" }, title: { type: "string" }, kind: { type: "string", enum: ["ticket", "pr_fix"] }, prId: { type: "number" }, prBranch: { type: "string" },
      requestedBy: { type: "object", description: "ticket author (or PR reviewers for pr_fix): {name, email}" },
      requestedAt: { type: "string" }, url: { type: "string" },
      previousAssignee: { type: "string", description: "System.AssignedTo as read before the claim ('' when unassigned) — a cancelled run gives the ticket back" },
      required: ["workItemId", "title", "requestedBy"],
    },
    run(a) {
      const s = needSession();
      const out = store.start({ workItemId: a.workItemId, title: a.title, kind: a.kind || "ticket", prId: a.prId, org: s.org, project: s.project, user: s.user?.email || null });
      if (!out.resumed) {
        out.run.request = { requestedBy: a.requestedBy, requestedAt: a.requestedAt || null, url: a.url || null };
        out.run.claim = { previousAssignee: a.previousAssignee ?? null, at: new Date().toISOString() };
        if (a.prBranch) {
          const b = G.stripRef(a.prBranch);
          const protectedBranches = (policy.protected_branches || ["main", "master", "develop", "release"]).map((x) => x.toLowerCase());
          need(!protectedBranches.includes(b.toLowerCase()) && !s.repos.some((r) => sameRepo(G.stripRef(r.defaultBranch), b)), `the PR's branch "${b}" is a protected or default branch — /pr-fix works only on ticket branches`);
          out.run.prBranch = b;
        }
        store.save(out.run);
      } else needRunInSession(out.run);
      return {
        ...out, pluginVersion: PLUGIN_VERSION,
        next: out.run.kind === "ticket" && !out.resumed
          ? `claim it now: ado wit_work_item_write update #${a.workItemId} (AssignedTo = the signed-in user, add tag claude-active; state unchanged) + a "Started" comment; then read it again — assigned to someone else → stop and run_cancel`
          : undefined,
      };
    },
  },

  run_update: {
    description: "Record workflow facts and move the run on. Fields: repo {name} (must be one of this session's repositories; in discovering_repository), plan {summary, acceptanceCriteria[], clarifications[], changes[], checks[{name,run,windows?,cwd}], risks[] (incl. overlaps with open PRs)} (in planning), note. `to` = next state. Ticket and PR results are NOT reported here — they are taken from the real Azure DevOps responses.",
    schema: { runId: { type: "string" }, to: { type: "string" }, reason: { type: "string" }, repo: { type: "object" }, plan: { type: "object" }, note: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      if (a.repo) {
        const before = run.state === "blocked" ? run.blockedFrom : run.state;
        need(["analyzing_requirements", "discovering_repository"].includes(before) || (run.kind === "pr_fix" && before === "planning" && !run.approvals?.plan), "the repository is chosen before planning and cannot change after it");
        const r = sessionRepo(a.repo.name);
        run.repo = { name: r.name, id: r.id, remoteUrl: r.remoteUrl, defaultBranch: r.defaultBranch };
      }
      if (a.plan) {
        need(run.state === "planning", "plan can only be set in state planning");
        for (const k of ["summary", "acceptanceCriteria", "changes", "checks"]) need(a.plan[k], `plan.${k} is required`);
        run.plan = a.plan;
      }
      if (a.note) store.audit(run.id, { actor: "agent", event: "note", note: a.note });
      if (a.to && run.state === "awaiting_delivery_approval" && a.to !== "awaiting_delivery_approval") {
        // going back to change code: the delivery approval and critique were for the old code
        delete run.approvals.delivery;
        if (run.critique) delete run.critique.delivery;
      }
      store.save(run);
      if (a.to) {
        const ev = run.evidence || {};
        if (a.to === "planning") need(run.repo || run.kind === "pr_fix" || run.state === "awaiting_plan_approval", "set repo first");
        if (a.to === "planning" && run.kind === "ticket" && run.state === "discovering_repository" && policy.research?.enabled !== false) {
          need(run.research, "the ticket has not been researched yet — launch the ipayout:clarifier agent (runId) and record its JSON with research_record first");
        }
        if (a.to === "awaiting_plan_approval") need(run.plan, "set plan first");
        if (a.to === "updating_work_item" && run.kind === "ticket") {
          need(ev.pr?.id, "no pull request recorded from Azure DevOps yet — create it with the ado tool first");
          need(ev.pr.isDraft, "the recorded pull request is not a draft");
          need((ev.reviewers || []).some((r) => r.ok && (r.reviewerIds || []).length), `no reviewer added to PR !${ev.pr.id} yet — add at least one with ado repo_pull_request_write update_reviewers (a PR always needs a reviewer)`);
        }
        if (a.to === "completed") need((ev.workItem || []).some((e) => ["creating_pull_request", "updating_work_item"].includes(e.stage)), "no ticket update after the PR is recorded from Azure DevOps yet — move the ticket to review with the ado tool first");
        store.transition(run, a.to, { actor: "agent", reason: a.reason });
      }
      return { state: store.get(run.id).state, run: store.get(run.id) };
    },
  },

  critique_record: {
    description: "Record the critic agent's verdict: stage 'plan' (before plan approval) or 'delivery' (before delivery approval); verdict pass | concerns | block; points [{severity, point, suggestion}]. Approvals require the matching critique.",
    schema: { runId: { type: "string" }, stage: { type: "string", enum: ["plan", "delivery"] }, verdict: { type: "string", enum: ["pass", "concerns", "block"] }, points: { type: "array" }, summary: { type: "string" }, required: ["runId", "stage", "verdict", "summary"] },
    run(a) {
      const run = store.get(a.runId);
      oneOf(a.stage, ["plan", "delivery"], "stage");
      oneOf(a.verdict, ["pass", "concerns", "block"], "verdict");
      need(a.stage === "plan" ? run.state === "awaiting_plan_approval" : run.state === "awaiting_delivery_approval", `the ${a.stage} critique is recorded in state awaiting_${a.stage}_approval (is ${run.state})`);
      run.critique = { ...(run.critique || {}), [a.stage]: { verdict: a.verdict, summary: a.summary, points: a.points || [], at: new Date().toISOString(), ...(a.stage === "plan" ? { planHash: JSON.stringify(run.plan) } : { diff: hashDiff(run) }) } };
      store.save(run);
      store.audit(run.id, { actor: "critic", event: "critique", stage: a.stage, verdict: a.verdict, points: (a.points || []).length });
      return { stage: a.stage, verdict: a.verdict };
    },
  },

  research_record: {
    description: "Record the clarifier agent's research (ticket step 2, before planning): summary, repository {name, confidence, why, alternatives}, sections [{path, lines, why}], questions [{question, answer, confidence high|medium|low, evidence[], alternatives[], critical true|false}] (≤ 8; Claude answers most itself), missing[] (parts of the ticket format the ticket lacks), recommendation proceed|ask_author. The plugin decides per question: ANSWERED (high confidence + evidence), ASSUMED (not critical: Claude uses its answer, listed in the plan approval) or ASKED (critical and not clear — at most 3). Returns how to continue.",
    schema: { runId: { type: "string" }, summary: { type: "string" }, repository: { type: "object" }, sections: { type: "array" }, questions: { type: "array" }, missing: { type: "array", items: { type: "string" } }, recommendation: { type: "string", enum: ["proceed", "ask_author"] }, required: ["runId", "summary", "questions", "recommendation"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      oneOf(a.recommendation, ["proceed", "ask_author"], "recommendation");
      need(run.state === "discovering_repository" || (run.state === "blocked" && run.blockedFrom === "discovering_repository"), `research is recorded before planning, in discovering_repository (is ${run.state})`);
      const txt = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
      const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
      const mode = wm();
      const questions = arr(a.questions).slice(0, 8).map((q) => {
        const confidence = ["high", "medium", "low"].includes(q?.confidence) ? q.confidence : "low";
        const evidence = arr(q?.evidence).map((e) => txt(e, 200)).filter(Boolean).slice(0, 5);
        const question = txt(q?.question, 300);
        const answer = txt(q?.answer, 300);
        // the plugin decides, not the model: clear = high confidence backed by evidence; money, security, data and
        // compliance questions that are not clear are always critical, whatever the model said
        const answered = confidence === "high" && evidence.length > 0 && !!answer;
        const critical = !answered && (q?.critical === true || RISKY_QUESTION.test(question));
        let decision = answered ? "answered" : critical || !answer ? "asked" : "assumed";
        // deduce mode: a critical question is asked only when it is really unclear (low confidence or no answer)
        if (mode.mode === "deduce" && decision === "asked" && answer && confidence !== "low") decision = "deduced";
        return {
          question, answer, confidence, evidence, critical, decision,
          alternatives: arr(q?.alternatives).map((x) => txt(x, 200)).filter(Boolean).slice(0, 2),
          recommend: decision === "asked" ? "ask_author" : "answer",
        };
      }).filter((q) => q.question);
      let asked = questions.filter((q) => q.decision === "asked");
      if (mode.mode === "deduce" && asked.length > mode.maxQuestions) {
        // keep the questions without any answer first; deduce the rest from their answers
        const keep = new Set([...asked].sort((x, y) => Number(!!x.answer) - Number(!!y.answer)).slice(0, mode.maxQuestions));
        for (const q of asked) {
          if (keep.has(q)) continue;
          need(q.answer, `deduce mode asks at most ${mode.maxQuestions} questions — give your most reasonable answer for: ${q.question}`);
          q.decision = "deduced";
          q.recommend = "answer";
        }
        asked = questions.filter((q) => q.decision === "asked");
      }
      need(asked.length <= mode.maxQuestions, `${asked.length} questions would be asked — at most ${mode.maxQuestions}: merge related critical questions, and decide the less important ones yourself (critical: false, with your answer) — they are listed as assumptions in the plan approval`);
      const recommendation = asked.length ? "ask_author" : "proceed";
      const r = a.repository && typeof a.repository === "object" ? a.repository : {};
      run.research = {
        at: new Date().toISOString(), summary: txt(a.summary, 300), recommendation, questions,
        repository: r.name ? { name: txt(r.name, 100), confidence: ["high", "medium", "low"].includes(r.confidence) ? r.confidence : "low", why: txt(r.why, 300), alternatives: arr(r.alternatives).slice(0, 3).map((x) => ({ name: txt(x?.name, 100), why: txt(x?.why, 200) })) } : null,
        sections: arr(a.sections).slice(0, 10).map((x) => ({ path: txt(x?.path, 300), lines: txt(x?.lines, 40), why: txt(x?.why, 200) })).filter((x) => x.path),
        missing: arr(a.missing).map((x) => txt(x, 60)).filter(Boolean).slice(0, 6), // gaps in the ticket format
      };
      store.save(run);
      store.audit(run.id, { actor: "clarifier", event: "research", mode: mode.mode, questions: questions.length, asked: asked.length, assumed: questions.filter((q) => q.decision === "assumed").length, deduced: questions.filter((q) => q.decision === "deduced").length, recommendation, repository: run.research.repository?.name || null });
      const s = session;
      // the repository is settled by one session repository, or by the research with high confidence (the plan
      // approval prompt names it, so a wrong one is still caught with one Deny); a repo: tag is checked by the skill
      const research = run.research.repository;
      const settled = s?.repos?.length === 1 ? s.repos[0].name
        : (research?.confidence === "high" || (mode.mode === "deduce" && research?.confidence === "medium")) && s?.repos?.some((x) => sameRepo(x.name, research.name)) ? research.name : null;
      const mark = { answered: "✔", assumed: "◐ assumed", deduced: "◆ deduced", asked: "? ask" };
      const lines = questions.map((q) => `${mark[q.decision]} ${q.question} → ${q.answer || "-"}`);
      const checkLater = mode.autoApprove
        ? "they go into the PR description under 'Decided by Claude — please check' (no plan prompt in this mode)"
        : "the user can change it at plan approval";
      return {
        recommendation, repository: research, sections: run.research.sections, questions, missing: run.research.missing,
        ...(run.research.missing.length ? { format: `The ticket lacks: ${run.research.missing.join(", ")} (CONVENTIONS 'Ticket format') — say so in one line.` } : {}),
        show: lines,
        mode: mode.mode,
        next: asked.length || !settled
          ? `Show 'show' (one line each: ✔ answered from evidence, ◐ assumed / ◆ deduced — ${checkLater}). Then ONE AskUserQuestion with ONLY: the repository question${settled ? " (not needed: settled)" : " first (recommended repository first, its reason; skip it when the ticket's repo: tag names a session repository)"} and the ${asked.length} critical question(s) marked '? ask' — in every mode. Per question: options = the researched answer (description: its evidence in one line), its alternatives, and ALWAYS 'Ask the ticket author' — '(Recommended)' on 'Ask the ticket author'. Never ask about '✔', '◐' or '◆' items. Accepted answers → plan clarifications {question, answer, by: '<user>'}; any 'Ask the ticket author' → CONVENTIONS 'Questions to the ticket author' (only the asked questions, with the researched answers as proposals).`
          : `No questions to ask. Show 'show' (one line each: ✔ answered from evidence, ◐ assumed / ◆ deduced — ${checkLater}) and that the repository is ${settled}; then continue to the plan. These items are already recorded${mode.autoApprove ? "" : " — the plan approval prompt lists the assumptions"}.`,
      };
    },
  },

  run_approve: {
    description: "Record the USER's approval: 'plan' (before any branch, ticket change or file edit) or 'delivery' (before push and PR). Needs the critic's verdict first. Only after the user approved in the question dialog; Claude Code also asks to confirm. After plan approval: create the planned branch and move the ticket with the ado tools, then workspace_prepare.",
    schema: { runId: { type: "string" }, gate: { type: "string", enum: ["plan", "delivery"] }, summary: { type: "string" }, overrideBlock: { type: "boolean" }, reviewers: { type: "array", description: "delivery: the PR reviewers to add [{name, email}] — shown in the approval prompt" }, required: ["runId", "gate", "summary"] },
    run(a) {
      const run = store.get(a.runId);
      const s = needRunInSession(run);
      oneOf(a.gate, ["plan", "delivery"], "gate");
      if (a.gate === "plan") need(run.state === "awaiting_plan_approval" && run.plan, "plan approval needs state awaiting_plan_approval with a plan");
      else need(run.state === "awaiting_delivery_approval" && run.review.decision === "approved", "delivery approval needs an approved review (state awaiting_delivery_approval)");
      if (policy.critic?.enabled !== false) {
        const crit = run.critique?.[a.gate];
        need(crit, `the critic has not reviewed the ${a.gate} yet — run the critic agent and record it with critique_record first`);
        if (a.gate === "plan") need(crit.planHash === JSON.stringify(run.plan), "the plan changed after the critique — run the critic again");
        else need(crit.diff === hashDiff(run), "the code changed after the delivery critique — run the critic again");
        need(crit.verdict !== "block" || a.overrideBlock === true, `the critic BLOCKED the ${a.gate}: ${crit.summary}. Show this to the user; only continue with overrideBlock=true if they explicitly accept it`);
      }
      const m = wm();
      const autoName = m.mode === "deduce" ? "deduce" : "auto";
      if (m.autoApprove) need(run.critique?.[a.gate]?.verdict !== "block" || a.overrideBlock === true, `${autoName} mode never overrides a critic block by itself — show the critic's points and ask the user`);
      const approval = { by: m.autoApprove ? `${autoName} mode (${me(run)?.email || "signed-in user"})` : me(run)?.email || "the signed-in Azure DevOps user", mode: m.autoApprove ? autoName : "ask", at: new Date().toISOString(), summary: a.summary, ...(a.gate === "delivery" && Array.isArray(a.reviewers) ? { reviewers: a.reviewers.slice(0, 10) } : {}) };
      if (a.gate === "plan") {
        run.approvals.plan = approval;
        // one branch per run: a ticket that had an earlier (cancelled) run gets -r2, -r3, …
        const base = `${policy.branch_prefix}${run.workItemId}-${G.slugify(run.title)}`;
        const taken = new Set(store.list().filter((r) => r.id !== run.id && r.workItemId === run.workItemId).map((r) => r.plannedBranch).filter(Boolean));
        let branch = base;
        for (let n = 2; taken.has(branch); n++) branch = `${base}-r${n}`;
        run.plannedBranch = run.kind === "pr_fix" && run.prBranch ? run.prBranch : branch;
        store.save(run);
        store.transition(run, "preparing_workspace", { actor: "user", reason: "plan approved", force: true });
        const repo = run.repo ? sessionRepo(run.repo.name) : null;
        return {
          state: "preparing_workspace", plannedBranch: run.plannedBranch,
          next: !repo ? ["set the repository first"] : repo.defaultBranch ? [
            run.kind === "pr_fix" ? "the PR branch already exists" : `ado repo_create_branch: repositoryId ${repo.id || repo.name}, branchName ${run.plannedBranch}, sourceBranchName ${G.stripRef(repo.defaultBranch)}`,
            run.kind === "ticket"
              ? `ado wit_work_item_write update #${run.workItemId}: only if its state is in the Proposed category → ${stateRule("active", "InProgress", run.ticketType)} (an item already further keeps its state — never moved back); it was claimed (assignee + claude-active) at the start`
              : "no ticket move needed",
            "then factory workspace_prepare",
          ] : ["the repository is empty: Azure DevOps cannot branch from it. Ask a project admin to initialize it (Repos → Initialize, with a README) and to add .ipayout.json and CLAUDE.md (templates: /ipayout:admin); run_update to: blocked; resume with /ipayout:runs once it is initialized"],
        };
      }
      run.approvals.delivery = { ...approval, diff: hashDiff(run) }; // exactly this code
      store.save(run);
      store.audit(run.id, { actor: "user", event: "delivery_approved" });
      return { state: run.state, approvals: run.approvals };
    },
  },

  workspace_prepare: {
    description: "Start the build (MCP-only): requires (from real Azure DevOps responses) that the planned branch was created and the ticket was moved to in progress; then creates an empty local scratch folder for the run. Next: ado repo_file list_directory (recursive, version = planned branch) and ado repo_file get_content for every file — each response is written into the folder automatically — then workspace_ready.",
    schema: { runId: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      need(run.state === "preparing_workspace", "the workspace is prepared after plan approval (state preparing_workspace)");
      const repo = sessionRepo(run.repo?.name);
      const ev = run.evidence || {};
      need(ev.branch?.ok || run.kind === "pr_fix", `branch ${run.plannedBranch} has not been created in Azure Repos yet — create it with the ado tool (this also proves you may change ${repo.name})`);
      if (run.kind === "ticket") need(ticketUpdatedDuring(run, STATES.filter((st) => !TERMINAL.includes(st))), `ticket #${run.workItemId} was not claimed yet (assignee + claude-active) — update it with the ado tool first`);
      const ws = G.createScratch({ settings, run, repo: repo.name, branch: run.plannedBranch });
      run.workspace = ws;
      store.save(run);
      store.audit(run.id, { actor: "factory", event: "workspace_created", worktree: ws.worktree, reused: ws.reused });
      return {
        state: run.state, editHere: ws.worktree,
        next: [
          `ado repo_file list_directory: repositoryId ${repo.name}, path "/", recursive true, recursionDepth 10, version ${run.plannedBranch}, versionType Branch (repeat for deeper folders if needed)`,
          `ado repo_file get_content for each listed file (version ${run.plannedBranch}, versionType Branch) — the plugin writes each one into the folder; skip binaries (images, archives)`,
          `always also ado repo_file get_content path "/.ipayout.json" (same version) — the repository's rules; a "not found" answer is fine`,
          "factory workspace_ready",
        ],
      };
    },
  },

  workspace_ready: {
    description: "Finish the import: checks that every listed file (except skipped binaries) was fetched, records the baseline, and moves the run to implementing. Edit only inside editHere afterwards.",
    schema: { runId: { type: "string" }, skipped: { type: "array", items: { type: "string" }, description: "binary files you did not fetch" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      need(run.state === "preparing_workspace" && run.workspace, "workspace_ready comes after workspace_prepare");
      const tree = run.evidence?.tree;
      need(tree, "no file list recorded yet — call ado repo_file list_directory on the planned branch first");
      const repoMax = Number(G.repoConfig(run.workspace.worktree).maxFiles);
      const max = Math.min(Number.isInteger(repoMax) && repoMax > 0 ? repoMax : policy.workspace?.max_files || 400, 5000);
      need(tree.files.length <= max, `the repository has ${tree.files.length} files; the MCP-only workspace allows ${max} (repo .ipayout.json maxFiles, else policy workspace.max_files) — limit the import with .ipayout.json "paths"`);
      const skipped = new Set(a.skipped || []);
      need(!skipped.has("/.ipayout.json"), "/.ipayout.json cannot be skipped — it holds the repository's rules");
      need(existsSync(join(run.workspace.worktree, ".ipayout.json")) || run.evidence?.repoConfigAbsent,
        `fetch the repository's rules first: ado repo_file get_content path "/.ipayout.json" (version ${run.plannedBranch}, versionType Branch) — the plugin records it, or Azure DevOps' "not found" answer`);
      const missing = tree.files.filter((f) => !skipped.has(f) && !existsSync(join(run.workspace.worktree, `.${f}`)));
      need(!missing.length, `not imported yet (${missing.length}): ${missing.slice(0, 15).join(", ")}${missing.length > 15 ? " …" : ""}`);
      run.workspace.baseRef = G.commitAll(run.workspace.worktree, `baseline ${run.plannedBranch} @ ${tree.commitId || "?"}`, me(run), { allowEmpty: true });
      run.workspace.skipped = [...skipped];
      run.workspace.paths = Array.isArray(G.repoConfig(run.workspace.worktree).paths) ? G.repoConfig(run.workspace.worktree).paths : [];
      store.save(run);
      store.audit(run.id, { actor: "factory", event: "workspace_ready", files: tree.files.length, skipped: skipped.size, baseRef: run.workspace.baseRef });
      store.transition(run, "implementing", { actor: "factory", reason: "workspace imported", force: true });
      return { state: "implementing", editHere: run.workspace.worktree, onlyChangeInside: run.workspace.paths.length ? run.workspace.paths : "whole repository", files: tree.files.length, skipped: [...skipped] };
    },
  },

  run_checks: {
    description: "Run the allowlisted checks (repo .ipayout.json on the default branch + checks in the approved plan) in the worktree, with timeouts. Records real exit codes and output.",
    schema: { runId: { type: "string" }, names: { type: "array", items: { type: "string" } }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      need(["implementing", "running_checks", "changes_requested"].includes(run.state), `checks run while implementing (state is ${run.state})`);
      const checks = G.allowedChecks(run).filter((c) => !a.names?.length || a.names.includes(c.name));
      need(checks.length, "no allowlisted checks. Add checks to the plan (user-approved) or .ipayout.json on the default branch");
      if (run.state !== "running_checks") store.transition(run, "running_checks", { actor: "factory" });
      const results = checks.map((c) => G.runCheck(run, c, { timeoutSeconds: policy.checks.timeout_seconds, outputChars: policy.checks.output_chars }));
      const fresh = store.get(run.id);
      fresh.checks.push(...results);
      fresh.checkedDiff = hashDiff(fresh);
      store.save(fresh);
      for (const r of results) store.audit(run.id, { actor: "factory", event: "check", name: r.name, command: r.command, exitCode: r.exitCode, durationMs: r.durationMs });
      const allPassed = results.every((r) => r.passed);
      store.transition(fresh, allPassed ? "reviewing" : "implementing", { actor: "factory", reason: allPassed ? "all checks passed" : "checks failed" });
      return { allPassed, state: fresh.state, results };
    },
  },

  git_diff: {
    description: "Diff of the run worktree against the base branch (committed + uncommitted, including new files). Read-only. Used by the reviewer and the critic.",
    schema: { runId: { type: "string" }, stat: { type: "boolean" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      need(run.workspace, "no workspace yet");
      need(run.workspace.baseRef, "workspace not ready yet");
      return { base: run.workspace.baseRef, files: G.changedFiles(run), diff: G.diff(run, { stat: !!a.stat }) };
    },
  },

  review_record: {
    description: "Record the independent reviewer's decision: approved | changes_requested | needs_human_review, findings [{severity,file,line,problem,fix}], acceptance coverage. Enforces the fix-cycle limit.",
    schema: { runId: { type: "string" }, decision: { type: "string", enum: ["approved", "changes_requested", "needs_human_review"] }, findings: { type: "array" }, acceptance: { type: "array" }, summary: { type: "string" }, evidence: { type: "array", description: "what the reviewer checked (from its JSON)" }, uncertainty: { type: "string" }, required: ["runId", "decision", "summary"] },
    run(a) {
      const run = store.get(a.runId);
      oneOf(a.decision, ["approved", "changes_requested", "needs_human_review"], "decision");
      need(run.state === "reviewing", "review is recorded in state reviewing (after checks passed)");
      const current = hashDiff(run);
      // An approval must be of exactly the checked code; "changes requested" sends the run back to be fixed,
      // re-checked and re-reviewed anyway, so it is accepted even if the code moved.
      if (a.decision !== "changes_requested") need(current === run.checkedDiff, "code changed after the last checks — run checks again before review");
      const at = new Date().toISOString();
      const round = { at, decision: a.decision, findings: a.findings || [], summary: a.summary, evidence: a.evidence || [], uncertainty: a.uncertainty || null };
      run.review = { ...run.review, decision: a.decision, findings: a.findings || [], acceptance: a.acceptance || [], summary: a.summary, evidence: a.evidence || [], uncertainty: a.uncertainty || null, reviewedDiff: current, at, rounds: [...(run.review.rounds || []), round] };
      store.save(run);
      store.audit(run.id, { actor: "reviewer", event: "review", decision: a.decision, findings: (a.findings || []).length, summary: a.summary });
      if (a.decision === "approved") {
        run.changedFiles = changed(run); // what the delivery prompt shows, and payout files from the baseline config
        run.sensitive = sensitiveOf(run, run.changedFiles);
        store.save(run);
        store.transition(run, "awaiting_delivery_approval", { actor: "reviewer", reason: a.summary, force: true });
      }
      else if (a.decision === "needs_human_review") store.transition(run, "blocked", { actor: "reviewer", reason: `needs human review: ${a.summary}`, blockKind: "review" });
      else {
        run.review.cycles += 1;
        store.save(run);
        if (run.review.cycles > policy.review.max_fix_cycles) store.transition(run, "blocked", { actor: "factory", reason: `review not approved after ${policy.review.max_fix_cycles} fix cycles — human review needed`, blockKind: "review" });
        else store.transition(run, "changes_requested", { actor: "reviewer", reason: a.summary, force: true });
      }
      return { state: run.state, cycles: run.review.cycles, limit: policy.review.max_fix_cycles };
    },
  },

  git_commit: {
    description: "Snapshot the workspace changes locally (message gets AB#<work item>; used as the commit message when delivering). Nothing leaves the computer.",
    schema: { runId: { type: "string" }, message: { type: "string" }, required: ["runId", "message"] },
    run(a) {
      const run = store.get(a.runId);
      need(run.workspace, "no workspace yet");
      need(["implementing", "running_checks", "reviewing", "changes_requested", "awaiting_delivery_approval"].includes(run.state), `cannot commit in state ${run.state}`);
      const ws = run.workspace;
      run.changedFiles = changed(run);
      run.sensitive = sensitiveOf(run, run.changedFiles);
      store.save(run);
      if (!G.git(["status", "--porcelain"], { cwd: ws.worktree }).out) return { committed: false, reason: "nothing to commit", sha: run.commit?.sha, payoutCode: run.sensitive.files };
      const msg = a.message.includes(`AB#${run.workItemId}`) ? a.message : `${a.message}\n\nAB#${run.workItemId}`;
      const sha = G.commitAll(ws.worktree, msg, me(run));
      run.commit = { sha, message: msg, at: new Date().toISOString() };
      store.save(run);
      store.audit(run.id, { actor: "factory", event: "commit", sha });
      return { committed: true, sha, changedFiles: run.changedFiles, payoutCode: run.sensitive.files, ...(run.sensitive.files.length ? { payoutReviewers: run.sensitive.reviewers, payoutLabel: run.sensitive.label } : {}) };
    },
  },

  delivery_files: {
    description: "After the user's delivery approval: write the change record and return the list of changed files (path, action create|update). Commit each with ado repo_file_write using content \"@ipayout:file\" — the plugin inserts the exact reviewed content, so never paste file contents. Deleted and binary files are not supported by the MCP and stop delivery.",
    schema: { runId: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      const ws = run.workspace;
      need(run.state === "awaiting_delivery_approval" || run.state === "pushing_branch", `delivery needs state awaiting_delivery_approval (is ${run.state})`);
      need(run.review.decision === "approved", "review is not approved");
      need(run.approvals.delivery || !policy.approvals.delivery, "the user has not approved delivery");
      if (run.state === "awaiting_delivery_approval" && run.approvals.delivery) need(run.approvals.delivery.diff === hashDiff(run), "the code changed after the delivery approval — run checks, review and the delivery approval again");
      if (run.state === "awaiting_delivery_approval") {
        need(hashDiff(run) === run.review.reviewedDiff, "code changed after review — run checks and review again");
        run.changedFiles = changed(run);
        run.sensitive = sensitiveOf(run, run.changedFiles);
        if (policy.ledger?.enabled !== false) {
          run.ledgerDate = run.ledgerDate || new Date().toISOString();
          run.ledger = writeLedger(run, LEDGER_DIR, run.changedFiles, store.readAudit(run.id, 2000));
        }
        const list = G.changes(run);
        const outside = G.outsidePaths(list.map((c) => c.path), ws.paths, run.ledger);
        need(!outside.length, `changes outside the project folder(s) ${JSON.stringify(ws.paths)} (repo .ipayout.json paths): ${outside.join(", ")}`);
        const bad = list.filter((c) => c.status !== "A" && c.status !== "M");
        need(!bad.length, `the MCP can only create or update files; these need a human: ${bad.map((c) => `${c.status} ${c.path}`).join(", ")}`);
        const files = list.map((c) => {
          need(G.isPlainFile(join(ws.worktree, c.path)), `only plain files can be delivered; ${c.path} is a link or special file — remove it, then run checks and review again`);
          const buf = readFileSync(join(ws.worktree, c.path));
          need(!G.isProbablyBinary(buf), `binary file cannot be delivered through the MCP: ${c.path}`);
          if (c.status === "M") {
            const why = G.encodingChange(G.baselineFile(run, c.path), buf);
            need(!why, `${c.path}: ${why} — keep the file's original line endings/BOM (only the intended lines may change), then run checks and review again`);
          }
          return { path: `/${c.path}`, action: c.status === "A" ? "create" : "update", content: buf.toString("utf8") };
        });
        need(files.length, "nothing to deliver");
        const subject = (run.commit?.message || `#${run.workItemId} ${run.title}`).split("\n")[0];
        run.delivery = { files: files.map((f) => ({ path: f.path, action: f.action, sha: createHash("sha256").update(f.content).digest("hex").slice(0, 16) })), commitMessage: `${subject} (AB#${run.workItemId})`, at: new Date().toISOString() };
        store.save(run);
        store.audit(run.id, { actor: "factory", event: "delivery_prepared", files: files.length, ledger: run.ledger });
        store.transition(run, "pushing_branch", { actor: "factory", reason: "delivery approved", force: true });
        return deliveryInstructions(run, run.delivery.files);
      }
      return deliveryInstructions(run, run.delivery.files.filter((f) => !run.evidence?.filesWritten?.[f.path]?.ok));
    },
  },

  delivery_verify: {
    description: "Check (from the real Azure DevOps responses) that every delivered file was committed to the planned branch with the exact reviewed content; then the run moves on to opening the draft PR.",
    schema: { runId: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      need(run.state === "pushing_branch" && run.delivery, "delivery_verify comes after delivery_files");
      const written = run.evidence?.filesWritten || {};
      const pending = run.delivery.files.filter((f) => !written[f.path]?.ok || written[f.path].sha !== f.sha).map((f) => f.path);
      if (pending.length) return { delivered: false, pending, hint: "commit these with ado repo_file_write (exact content from delivery_files)" };
      run.push = { ok: true, files: run.delivery.files.length, branch: run.plannedBranch, at: new Date().toISOString() };
      store.save(run);
      store.audit(run.id, { actor: "factory", event: "delivered", files: run.delivery.files.length });
      store.transition(run, run.kind === "ticket" ? "creating_pull_request" : "updating_work_item", { actor: "factory", reason: "all files committed in Azure Repos", force: true });
      const repo = sessionRepo(run.repo?.name);
      return {
        delivered: true, state: store.get(run.id).state,
        next: run.kind === "ticket" ? `ado repo_pull_request_write create: repositoryId ${repo.name}, sourceRefName refs/heads/${run.plannedBranch}, targetRefName ${repo.defaultBranch}, isDraft true, workItems "${run.workItemId}"` : "reply on the PR threads",
      };
    },
  },

  run_get: {
    description: "Get a run: checkpoint, a truthful report built only from recorded tool results and Azure DevOps responses, and optionally the audit trail.",
    schema: { runId: { type: "string" }, audit: { type: "boolean" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      return { report: report(run), run, ...(a.audit ? { audit: store.readAudit(run.id) } : {}) };
    },
  },

  run_list: {
    description: "List runs (newest first). active=true shows only unfinished runs that can be resumed or cancelled.",
    schema: { active: { type: "boolean" } },
    run(a) {
      return store.list({ active: !!a.active }).slice(0, 50).map((r) => ({ id: r.id, workItemId: r.workItemId, project: `${r.org}/${r.project}`, title: r.title, state: r.state, updated: r.updated, pr: r.evidence?.pr?.url || null, problem: r.error }));
    },
  },

  run_cancel: {
    description: "Cancel a run of this session's project (safe stop). Keeps the workspace and branch for inspection. For the next 15 minutes the plugin still allows releasing the claim on its ticket: remove the claude-active tag, give the ticket back to its previous assignee, a comment, and the audit record (audit_export).",
    schema: { runId: { type: "string" }, reason: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      need(!TERMINAL.includes(run.state), `run is already ${run.state}`);
      run.releaseUntil = new Date(Date.now() + 15 * 60_000).toISOString();
      store.save(run);
      store.transition(run, "cancelled", { actor: "user", reason: a.reason || "cancelled by user" });
      const unassign = run.kind === "ticket" && !run.claim?.previousAssignee;
      return {
        state: "cancelled", worktree: run.workspace?.worktree || null, releaseUntil: run.releaseUntil,
        release: run.kind === "ticket" ? [
          `ado wit_work_item_write update #${run.workItemId}: remove the tag claude-active (send the full tag list)${unassign ? ", AssignedTo empty (it was unassigned before the run)" : ""}; state unchanged`,
          `ado wit_work_item_comment_write #${run.workItemId}: "🤖 Claude Code run ${run.id} cancelled: ${a.reason || "by the user"}."`,
          "factory audit_export, then attach it to the ticket",
        ] : [],
      };
    },
  },

  audit_export: {
    description: "Write the run's full audit record (who requested, approvals, critic, every check, each review round, Azure DevOps results, guard blocks — a timeline) for the ticket, so everyone with access to the board can see it. Then ado wit_work_item_attachment_upload with content \"@ipayout:audit\" (the plugin inserts the exact record) and wit_work_item_attachment_link with the URL the plugin reports. Use at completion, and when a run is blocked or cancelled.",
    schema: { runId: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      const entry = ledgerEntry(run, run.changedFiles || [], store.readAudit(run.id, 2000));
      const text = renderLedger(entry);
      const file = join(store.dir, `${run.id}.record.md`);
      writeFileSync(file, text);
      const fileName = `ipayout-run-${run.id}.md`;
      run.auditExport = { file, fileName, sha: createHash("sha256").update(text).digest("hex").slice(0, 16), at: new Date().toISOString() };
      if (run.evidence?.auditAttachment) delete run.evidence.auditAttachment; // a new export replaces an older upload
      store.save(run);
      store.audit(run.id, { actor: "factory", event: "audit_exported", sha: run.auditExport.sha });
      return {
        fileName, bytes: Buffer.byteLength(text), state: run.state,
        upload: { action: "ado wit_work_item_attachment_upload", input: { project: run.project, fileName, content: "@ipayout:audit" } },
        then: `ado wit_work_item_attachment_link {project: "${run.project}", workItemId: ${run.workItemId}, attachmentUrl: <the URL the plugin reports after the upload>, comment: "🤖 Claude Code audit record of run ${run.id}"}`,
      };
    },
  },

  runs_cleanup: {
    description: "Free disk space: delete the local workspaces of finished runs (completed, failed, cancelled) older than olderThanDays (default 14). Run records and audit logs are kept. Shows what was removed.",
    schema: { olderThanDays: { type: "number" } },
    run(a) {
      const days = Number.isFinite(a.olderThanDays) && a.olderThanDays >= 0 ? a.olderThanDays : 14;
      const cutoff = Date.now() - days * 86_400_000;
      const removed = [];
      const runs = store.list();
      const inUse = new Set(runs.filter((r) => !TERMINAL.includes(r.state)).map((r) => r.workspace?.worktree).filter(Boolean));
      const root = scratchRoot(settings);
      for (const r of runs) {
        const wt = r.workspace?.worktree;
        if (!TERMINAL.includes(r.state) || !wt || !existsSync(wt) || Date.parse(r.updated) > cutoff || inUse.has(wt)) continue;
        if (!isInside(root, wt) && !isInside(join(settings.workspaceRoot, ".ipayout"), wt)) continue; // only the plugin's own workspace folders
        rmSync(wt, { recursive: true, force: true });
        removed.push({ run: r.id, state: r.state, workspace: wt });
      }
      return { olderThanDays: days, removed };
    },
  },

  run_unblock: {
    description: "Lift a review block (review limit reached or 'needs human review') after the USER looked at the findings and decided to continue: back to implementing with a fresh fix-round count; checks and an independent review are needed again. Claude Code always asks the user to confirm.",
    schema: { runId: { type: "string" }, reason: { type: "string", description: "the user's decision, in their words" }, required: ["runId", "reason"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      need(run.state === "blocked" && run.blockKind === "review", "only a run blocked by its review is unblocked here (other blocks continue where they stopped)");
      run.review = { ...run.review, cycles: 0, decision: null, reviewedDiff: null };
      run.checkedDiff = null;
      delete run.approvals.delivery; // continuing to fix is not a delivery approval
      if (run.critique) delete run.critique.delivery;
      store.save(run);
      store.audit(run.id, { actor: "user", event: "unblocked", reason: a.reason });
      store.transition(run, "implementing", { actor: "user", reason: `unblocked: ${a.reason}`, force: true });
      return { state: "implementing", note: "fix, run_checks, then the reviewer again" };
    },
  },
};

// ---------- minimal MCP over stdio (JSON-RPC 2.0, newline-delimited) ----------
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");

function toolList() {
  return Object.entries(TOOLS).map(([name, t]) => {
    const { required = [], ...props } = t.schema;
    return { name, description: t.description, inputSchema: { type: "object", properties: props, required } };
  });
}

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return;
  try {
    if (method === "initialize") return send({ id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ipayout-factory", version: PLUGIN_VERSION } } });
    if (method === "ping") return send({ id, result: {} });
    if (method === "tools/list") return send({ id, result: { tools: toolList() } });
    if (method === "tools/call") {
      const tool = TOOLS[params?.name];
      if (!tool) return send({ id, error: { code: -32602, message: `unknown tool ${params?.name}` } });
      try {
        const out = await tool.run(params.arguments || {});
        return send({ id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] } });
      } catch (e) {
        if (params.arguments?.runId) { try { store.audit(params.arguments.runId, { actor: "factory", event: "tool_error", tool: params.name, error: e.message }); } catch { /* ignore */ } }
        return send({ id, result: { isError: true, content: [{ type: "text", text: `Error: ${e.message}` }] } });
      }
    }
    return send({ id, error: { code: -32601, message: `method not found: ${method}` } });
  } catch (e) {
    return send({ id, error: { code: -32603, message: e.message } });
  }
}

/** Test hook: set the session directly (the MCP path is session_set). */
export function __setSession(ctx) { session = ctx ? validateContext(ctx) : null; }
export { TOOLS, store, settings };

if (process.argv[1]?.endsWith("factory-mcp.mjs")) {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: "parse error" } }); }
    handle(msg);
  });
}
