#!/usr/bin/env node
// i-payout "factory" MCP server (stdio, zero dependencies). LOCAL ONLY: it never talks to Azure DevOps and holds
// no credentials. Azure Boards/Repos are used through Microsoft's remote Azure DevOps MCP server (`ado`), signed in
// per user by Claude. The factory owns the session context, the run state machine with its gates, the isolated
// local scratch workspace (filled and delivered through the ado MCP), allowlisted checks, diff, change record, audit.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { loadSettings, publicSettings, scratchRoot } from "./lib/settings.mjs";
import { RunError, RunStore, TERMINAL } from "./lib/runs.mjs";
import { validateContext } from "./lib/session.mjs";
import { FILL, ticketUpdatedDuring } from "./lib/evidence.mjs";
import { ADO_MCP_PACKAGE, ADO_MCP_VERSION, checkPrereqs, installAdoServer, readAdoStatus } from "./lib/prereqs.mjs";
import { readLedgerDir, writeLedger } from "./lib/ledger.mjs";
import * as G from "./lib/git.mjs";

const settings = loadSettings();
const store = new RunStore(settings.dataDir);
const policy = settings.config;
let session = null; // chosen by the user in this Claude session (memory only)

const LEDGER_DIR = policy.ledger?.dir || "changes";
const hashDiff = (run) => createHash("sha256").update(G.diff(run, { exclude: [LEDGER_DIR] })).digest("hex").slice(0, 16);
const need = (cond, msg) => { if (!cond) throw new RunError(msg); };
const needSession = () => { need(session, "no project selected in this session — run /ipayout:start (sign in, pick organization and project)"); return session; };
const sameRepo = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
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
        ready: checks.every((c) => c.ok),
        prerequisites: checks,
        adoServer: readAdoStatus(settings.dataDir) || { state: "unknown", note: "the ado server has not reported yet in this or an earlier session" },
        platform: process.platform,
        organization: settings.org || "not set — plugin option 'Azure DevOps organization'",
        approvalMode: settings.approvalMode === "auto"
          ? "auto — do not ask at plan or delivery; still stop on a critic block, failed checks, a blocked review or unclear requirements"
          : "ask — one question at plan approval and one at delivery",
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

  session_set: {
    description: "Set this session's context after the user signed in to Azure DevOps (ado MCP) and chose an organization and project: {org, project, user, repos:[{name,id,remoteUrl,defaultBranch}]} — only repositories the ado MCP listed for this user. `user` {name,email} only as returned by Azure DevOps for @Me (never from git config or a guess); omit it if Azure DevOps has not reported it yet. Every later step is limited to this context.",
    schema: { org: { type: "string" }, project: { type: "string" }, user: { type: "object" }, repos: { type: "array" }, required: ["org", "project", "repos"] },
    run(a) {
      session = validateContext(a);
      return { session, note: "Context set for this session only. Nothing is stored about the sign-in." };
    },
  },

  session_get: {
    description: "Return this session's context (organization, project, user, repositories). Read-only.",
    schema: {},
    run() { return session || { none: true, hint: "run /ipayout:start" }; },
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
      for (const dir of dirs) for (const e of readLedgerDir(dir, LEDGER_DIR)) {
        const prev = byRun.get(e.runId);
        if (!prev || (e.recordedAt || "") > (prev.recordedAt || "")) byRun.set(e.runId, { ...e, checkout: dir });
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
      requestedAt: { type: "string" }, url: { type: "string" }, required: ["workItemId", "title", "requestedBy"],
    },
    run(a) {
      const s = needSession();
      const out = store.start({ workItemId: a.workItemId, title: a.title, kind: a.kind || "ticket", prId: a.prId, org: s.org, project: s.project, user: s.user?.email || null });
      if (!out.resumed) {
        out.run.request = { requestedBy: a.requestedBy, requestedAt: a.requestedAt || null, url: a.url || null };
        if (a.prBranch) out.run.prBranch = G.stripRef(a.prBranch);
        store.save(out.run);
      } else needRunInSession(out.run);
      return out;
    },
  },

  run_update: {
    description: "Record workflow facts and move the run on. Fields: repo {name} (must be one of this session's repositories; in discovering_repository), plan {summary, acceptanceCriteria[], clarifications[], changes[], checks[{name,run,cwd}], risks[], initializeRepo?} (in planning), note. `to` = next state. Ticket and PR results are NOT reported here — they are taken from the real Azure DevOps responses.",
    schema: { runId: { type: "string" }, to: { type: "string" }, reason: { type: "string" }, repo: { type: "object" }, plan: { type: "object" }, note: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      needRunInSession(run);
      if (a.repo) {
        need(["discovering_repository", "blocked"].includes(run.state) || (run.kind === "pr_fix" && run.state === "planning"), "repo can only be set during discovering_repository");
        const r = sessionRepo(a.repo.name);
        run.repo = { name: r.name, id: r.id, remoteUrl: r.remoteUrl, defaultBranch: r.defaultBranch };
      }
      if (a.plan) {
        need(run.state === "planning", "plan can only be set in state planning");
        for (const k of ["summary", "acceptanceCriteria", "changes", "checks"]) need(a.plan[k], `plan.${k} is required`);
        run.plan = a.plan;
      }
      if (a.note) store.audit(run.id, { actor: "agent", event: "note", note: a.note });
      store.save(run);
      if (a.to) {
        const ev = run.evidence || {};
        if (a.to === "planning") need(run.repo || run.kind === "pr_fix" || run.state === "awaiting_plan_approval", "set repo first");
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
      need(a.stage === "plan" ? run.state === "awaiting_plan_approval" : run.state === "awaiting_delivery_approval", `the ${a.stage} critique is recorded in state awaiting_${a.stage}_approval (is ${run.state})`);
      run.critique = { ...(run.critique || {}), [a.stage]: { verdict: a.verdict, summary: a.summary, points: a.points || [], at: new Date().toISOString(), ...(a.stage === "plan" ? { planHash: JSON.stringify(run.plan) } : { diff: hashDiff(run) }) } };
      store.save(run);
      store.audit(run.id, { actor: "critic", event: "critique", stage: a.stage, verdict: a.verdict, points: (a.points || []).length });
      return { stage: a.stage, verdict: a.verdict };
    },
  },

  run_approve: {
    description: "Record the USER's approval: 'plan' (before any branch, ticket change or file edit) or 'delivery' (before push and PR). Needs the critic's verdict first. Only after the user approved in the question dialog; Claude Code also asks to confirm. After plan approval: create the planned branch and move the ticket with the ado tools, then workspace_prepare.",
    schema: { runId: { type: "string" }, gate: { type: "string", enum: ["plan", "delivery"] }, summary: { type: "string" }, overrideBlock: { type: "boolean" }, required: ["runId", "gate", "summary"] },
    run(a) {
      const run = store.get(a.runId);
      const s = needRunInSession(run);
      if (a.gate === "plan") need(run.state === "awaiting_plan_approval" && run.plan, "plan approval needs state awaiting_plan_approval with a plan");
      else need(run.state === "awaiting_delivery_approval" && run.review.decision === "approved", "delivery approval needs an approved review (state awaiting_delivery_approval)");
      if (policy.critic?.enabled !== false) {
        const crit = run.critique?.[a.gate];
        need(crit, `the critic has not reviewed the ${a.gate} yet — run the critic agent and record it with critique_record first`);
        if (a.gate === "plan") need(crit.planHash === JSON.stringify(run.plan), "the plan changed after the critique — run the critic again");
        else need(crit.diff === hashDiff(run), "the code changed after the delivery critique — run the critic again");
        need(crit.verdict !== "block" || a.overrideBlock === true, `the critic BLOCKED the ${a.gate}: ${crit.summary}. Show this to the user; only continue with overrideBlock=true if they explicitly accept it`);
      }
      if (settings.approvalMode === "auto") need(run.critique?.[a.gate]?.verdict !== "block", "auto mode never overrides a critic block — ask the user");
      const approval = { by: settings.approvalMode === "auto" ? `auto mode (${me(run)?.email || "signed-in user"})` : me(run)?.email || "the signed-in Azure DevOps user", mode: settings.approvalMode, at: new Date().toISOString(), summary: a.summary };
      if (a.gate === "plan") {
        run.approvals.plan = approval;
        run.plannedBranch = run.kind === "pr_fix" && run.prBranch ? run.prBranch : `${policy.branch_prefix}${run.workItemId}-${G.slugify(run.title)}`;
        store.save(run);
        store.transition(run, "preparing_workspace", { actor: "user", reason: "plan approved", force: true });
        const repo = run.repo ? sessionRepo(run.repo.name) : null;
        return {
          state: "preparing_workspace", plannedBranch: run.plannedBranch,
          next: !repo ? ["set the repository first"] : repo.defaultBranch ? [
            run.kind === "pr_fix" ? "the PR branch already exists" : `ado repo_create_branch: repositoryId ${repo.id || repo.name}, branchName ${run.plannedBranch}, sourceBranchName ${G.stripRef(repo.defaultBranch)}`,
            run.kind === "ticket"
              ? (me(run) ? `ado wit_work_item_write update #${run.workItemId}: in-progress state of its type, add tag claude-active, AssignedTo ${me(run).email}`
                : `ado wit_work_item_write update #${run.workItemId}: in-progress state of its type, add tag claude-active; then a second update setting AssignedTo to the System.ChangedBy uniqueName from that response (= the signed-in user)`)
              : "no ticket move needed",
            "then factory workspace_prepare",
          ] : ["repository is empty: factory repo_initialize first (plan.initializeRepo), then create the branch"],
        };
      }
      run.approvals.delivery = approval;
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
      if (run.kind === "ticket") need(ticketUpdatedDuring(run, ["preparing_workspace"]), `ticket #${run.workItemId} has not been moved to in progress yet — update it with the ado tool first`);
      const ws = G.createScratch({ settings, run, repo: repo.name, branch: run.plannedBranch });
      run.workspace = ws;
      store.save(run);
      store.audit(run.id, { actor: "factory", event: "workspace_created", worktree: ws.worktree, reused: ws.reused });
      return {
        state: run.state, editHere: ws.worktree,
        next: [
          `ado repo_file list_directory: repositoryId ${repo.name}, path "/", recursive true, recursionDepth 10, version ${run.plannedBranch}, versionType Branch (repeat for deeper folders if needed)`,
          `ado repo_file get_content for each listed file (version ${run.plannedBranch}, versionType Branch) — the plugin writes each one into the folder; skip binaries (images, archives)`,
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
      const max = policy.workspace?.max_files || 400;
      need(tree.files.length <= max, `the repository has ${tree.files.length} files; the MCP-only workspace allows ${max} (policy workspace.max_files)`);
      const skipped = new Set(a.skipped || []);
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
    schema: { runId: { type: "string" }, decision: { type: "string", enum: ["approved", "changes_requested", "needs_human_review"] }, findings: { type: "array" }, acceptance: { type: "array" }, summary: { type: "string" }, required: ["runId", "decision", "summary"] },
    run(a) {
      const run = store.get(a.runId);
      need(run.state === "reviewing", "review is recorded in state reviewing (after checks passed)");
      const current = hashDiff(run);
      // An approval must be of exactly the checked code; "changes requested" sends the run back to be fixed,
      // re-checked and re-reviewed anyway, so it is accepted even if the code moved.
      if (a.decision !== "changes_requested") need(current === run.checkedDiff, "code changed after the last checks — run checks again before review");
      run.review = { ...run.review, decision: a.decision, findings: a.findings || [], acceptance: a.acceptance || [], summary: a.summary, reviewedDiff: current, at: new Date().toISOString() };
      store.save(run);
      store.audit(run.id, { actor: "reviewer", event: "review", decision: a.decision, findings: (a.findings || []).length });
      if (a.decision === "approved") store.transition(run, "awaiting_delivery_approval", { actor: "reviewer", reason: a.summary, force: true });
      else if (a.decision === "needs_human_review") store.transition(run, "blocked", { actor: "reviewer", reason: `needs human review: ${a.summary}` });
      else {
        run.review.cycles += 1;
        store.save(run);
        if (run.review.cycles > policy.review.max_fix_cycles) store.transition(run, "blocked", { actor: "factory", reason: `review not approved after ${policy.review.max_fix_cycles} fix cycles — human review needed` });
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
      if (!G.git(["status", "--porcelain"], { cwd: ws.worktree }).out) return { committed: false, reason: "nothing to commit", sha: run.commit?.sha };
      const msg = a.message.includes(`AB#${run.workItemId}`) ? a.message : `${a.message}\n\nAB#${run.workItemId}`;
      const sha = G.commitAll(ws.worktree, msg, me(run));
      run.commit = { sha, message: msg, at: new Date().toISOString() };
      store.save(run);
      store.audit(run.id, { actor: "factory", event: "commit", sha });
      return { committed: true, sha };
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
      if (run.state === "awaiting_delivery_approval") {
        need(hashDiff(run) === run.review.reviewedDiff, "code changed after review — run checks and review again");
        if (policy.ledger?.enabled !== false) {
          run.ledgerDate = run.ledgerDate || new Date().toISOString();
          run.ledger = writeLedger(run, LEDGER_DIR, G.changedFiles(run).filter((f) => !f.startsWith(`${LEDGER_DIR}/`)));
        }
        const list = G.changes(run);
        const outside = G.outsidePaths(list.map((c) => c.path), ws.paths, LEDGER_DIR);
        need(!outside.length, `changes outside the project folder(s) ${JSON.stringify(ws.paths)} (repo .ipayout.json paths): ${outside.join(", ")}`);
        const bad = list.filter((c) => c.status !== "A" && c.status !== "M");
        need(!bad.length, `the MCP can only create or update files; these need a human: ${bad.map((c) => `${c.status} ${c.path}`).join(", ")}`);
        const files = list.map((c) => {
          need(G.isPlainFile(join(ws.worktree, c.path)), `only plain files can be delivered; ${c.path} is a link or special file — remove it, then run checks and review again`);
          const buf = readFileSync(join(ws.worktree, c.path));
          need(!G.isProbablyBinary(buf), `binary file cannot be delivered through the MCP: ${c.path}`);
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
    description: "Cancel a run (safe stop). Keeps the worktree and branch for inspection; nothing remote is changed.",
    schema: { runId: { type: "string" }, reason: { type: "string" }, required: ["runId"] },
    run(a) {
      const run = store.get(a.runId);
      need(!TERMINAL.includes(run.state), `run is already ${run.state}`);
      store.transition(run, "cancelled", { actor: "user", reason: a.reason || "cancelled by user" });
      return { state: "cancelled", worktree: run.workspace?.worktree || null };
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
    if (method === "initialize") return send({ id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ipayout-factory", version: "4.0.0" } } });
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
