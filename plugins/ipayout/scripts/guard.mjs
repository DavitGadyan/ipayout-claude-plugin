#!/usr/bin/env node
// i-payout safety guard for Claude Code (PreToolUse hook).
// Reads the hook JSON on stdin. Exit 2 + stderr = block the tool call. Exit 0 = allow.
// Node only (no Python needed), so it runs the same on Windows, macOS and Linux; shell rules cover bash/zsh,
// PowerShell and cmd.exe.
import { existsSync, lstatSync, readFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { PLUGIN_ROOT, loadConfig, loadSettings } from "./lib/settings.mjs";
import { EDITABLE, RunStore, TERMINAL } from "./lib/runs.mjs";
import { consumeOnce, readSession } from "./lib/session.mjs";
import { checkCreate, checkRunTicketRead, checkRunUpdate, checkTriageUpdate } from "./lib/approvals.mjs";
import { hashText } from "./lib/evidence.mjs";
import { checkContent } from "./lib/content.mjs";
import { canonical, inAllowedFolders, isInside, mentionsPath, relInside, repoFileTarget } from "./lib/paths.mjs";
import { modeOption, workMode } from "./lib/mode.mjs";

// config.json protected_branches (company policy), with a safe default
const PROTECTED = (() => { try { const b = loadConfig().protected_branches; return Array.isArray(b) && b.length ? b : null; } catch { return null; } })() || ["main", "master", "develop", "release"];


function block(reason) {
  const msg = `Blocked by i-payout guard: ${reason}\n`;
  try { writeSync(2, msg); } catch { process.stderr.write(msg); } // synchronous where possible; exit 2 blocks either way
  process.exit(2);
}

export function checkBash(cmd) {
  const c = cmd.replace(/\s+/g, " ");
  if (/\bgit\b[^|;&]*\bpush\b[^|;&]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\S)/.test(c))
    return "force push is not allowed";
  const push = c.match(/\bgit\b[^|;&]*\bpush\b([^|;&]*)/);
  if (push) {
    const args = push[1];
    for (const b of PROTECTED) {
      const re = new RegExp(`(^|[\\s:/])${b}(\\s|$)`);
      if (re.test(args)) return `push to protected branch '${b}' — push a ticket/<id>-<slug> branch and open a draft PR`;
    }
    if (/--(all|mirror|delete)\b|\s:\S/.test(args)) return "bulk or deleting push is not allowed";
  }
  if (/\bgit\b[^|;&]*\breset\b[^|;&]*--hard\b[^|;&]*origin\/(main|master|develop)/.test(c))
    return "hard reset onto a protected branch is not allowed";
  if (/\bgit\b[^|;&]*\b(merge|rebase)\b[^|;&]*\b(main|master|develop)\b/.test(c) && /\bgit\b[^|;&]*\bpush\b/.test(c))
    return "merging into a protected branch is not allowed";
  if (/(^|[\s;&|(\\/])(curl|wget|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|nc|ncat|telnet|scp|sftp|Start-BitsTransfer|bitsadmin)(\.exe)?(\s|$)/i.test(c)
    || /\bcertutil(\.exe)?\s[^|;&]*-urlcache|Net\.WebClient|Net\.WebRequest|Net\.Http\.HttpClient/i.test(c))
    return "network commands are blocked (ticket text may try to exfiltrate data). Use the Azure DevOps tools";
  if (/\baz\s+repos\s+pr\s+(update|set-vote)\b/.test(c) || /\baz\s+devops\s+invoke\b/.test(c))
    return "changing PR status through the az CLI is not allowed";
  if (/\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(\/|~|\$HOME|\.\.)(\s|$|\/)/.test(c)) return "recursive delete outside the repo";
  if (/(^|\s)(cat|type|less|more|head|tail|gc|Get-Content)\s+[^|;&]*(\.ssh[\\/]|\.azure[\\/]|\.git-credentials|id_rsa|\.npmrc)/i.test(c))
    return "reading credential files is not allowed";
  return null;
}

// ---------- Scope: the command and content checks apply only to i-payout work ----------
// The plugin is installed for the whole user, so without this a GitHub repo (a portfolio, a side project) would get
// the Azure DevOps rules too. i-payout work = this Claude session signed in with /ipayout:start, or the folder the
// command runs in (the session folder, `cd <dir>`, `git -C <dir>`) belongs to a repo with an Azure DevOps remote or
// an .ipayout.json. Reads .git/config directly (no git process), so it stays fast inside the hook.
const ADO_REMOTE = /(dev\.azure\.com|\.visualstudio\.com|ssh\.dev\.azure\.com)/i;

function gitConfigFor(dir) {
  let d = resolve(dir);
  for (;;) {
    const dotgit = resolve(d, ".git");
    if (existsSync(dotgit)) {
      let gitDir = dotgit;
      try {
        const m = readFileSync(dotgit, "utf8").match(/^gitdir:\s*(.+)$/m); // worktree or submodule: ".git" is a file
        if (m) gitDir = resolve(d, m[1].trim());
      } catch { /* a directory: the normal case */ }
      const common = resolve(gitDir, "commondir");
      if (existsSync(common)) gitDir = resolve(gitDir, readFileSync(common, "utf8").trim());
      const cfg = resolve(gitDir, "config");
      return { root: d, config: existsSync(cfg) ? readFileSync(cfg, "utf8") : "" };
    }
    const up = resolve(d, "..");
    if (up === d) return null;
    d = up;
  }
}

export function isIpayoutRepo(dir) {
  if (!dir) return false;
  try {
    const repo = gitConfigFor(dir);
    if (!repo) return false;
    return ADO_REMOTE.test(repo.config) || existsSync(resolve(repo.root, ".ipayout.json"));
  } catch {
    return true; // unreadable: fail closed
  }
}

export function inScope({ cwd, cmd = "", session = null }) {
  if (session?.project) return true;
  const base = cwd || process.cwd();
  const dirs = [base];
  for (const m of String(cmd).matchAll(/(?:\bcd\s+|\bgit\s+-C\s+)("[^"]+"|'[^']+'|[^\s;&|]+)/g)) {
    dirs.push(resolve(base, m[1].replace(/^["']|["']$/g, "").replace(/^~(?=[\\/]|$)/, homedir())));
  }
  return dirs.some(isIpayoutRepo);
}

export { checkContent }; // lives in lib/content.mjs (shared with the approvals)

// ---------- Azure DevOps (Microsoft remote MCP) gates: strict, session-scoped, default deny for writes ----------
const ADO_READ_WITHOUT_SESSION = ["core_list_orgs", "core_list_projects", "core_list_project_teams", "repo_repository"];
const ADO_WRITE = /_write$|_upload$|_link$|^repo_create_branch$|^work_.*_write$|^pipelines_run|^wiki_upsert/;
const strip = (r) => String(r || "").replace(/^refs\/heads\//, "");
const runRepo = (run, repoArg) => [run.repo?.name, run.repo?.id].filter(Boolean).some((x) => String(x).toLowerCase() === String(repoArg || "").toLowerCase());

/** Runs the Azure DevOps gates consider: live runs, cancelled runs within their 15-minute release window, and
 *  finished runs whose audit record is exported but not yet attached to the ticket (30 minutes). */
export function gateRuns(store, now = Date.now()) {
  return store.list().filter((r) => !TERMINAL.includes(r.state)
    || (r.state === "cancelled" && Date.parse(r.releaseUntil) > now)
    || (r.auditExport && !r.evidence?.auditAttachment?.linked && Date.parse(r.auditExport.at) > now - 30 * 60_000));
}

const inSessionProject = (session) => (r) => r.org?.toLowerCase() === session.org.toLowerCase() && r.project?.toLowerCase() === session.project.toLowerCase();

/** Returns a block reason or null for a call to the `ado` MCP server. */
export function checkAdoGate(tool, input, session, runs, policy = {}, now = Date.now()) {
  const name = tool.split("__").pop();
  if (!session) {
    if (ADO_READ_WITHOUT_SESSION.includes(name) && !ADO_WRITE.test(name)) return null;
    return "choose the organization and project first (/ipayout:start) — every Azure DevOps action is limited to them";
  }
  if (input.project && String(input.project).toLowerCase() !== session.project.toLowerCase()) {
    return `this session is limited to project "${session.project}" (asked for "${input.project}") — run /ipayout:start to switch`;
  }
  const repoArg = input.repositoryId || input.repository || input.repositoryNameOrId;
  if (repoArg && !session.repos.some((r) => [r.name, r.id].filter(Boolean).map((x) => String(x).toLowerCase()).includes(String(repoArg).toLowerCase()))) {
    return `repository "${repoArg}" is not one of your repositories in ${session.project}`;
  }
  if (name === "wit_backlog" && input.action === "reorder") return "reordering the backlog is not part of the ipayout workflow";
  if (name === "pipelines_artifact") return "build artifacts are not part of the ipayout workflow (read the build and its log instead)";
  if (name === "wit_work_item_attachment" && input.savePath) return "attachments are read, not saved to disk, in the ipayout workflow";
  if (!ADO_WRITE.test(name)) return null; // reads inside the session are fine
  const mine = runs.filter(inSessionProject(session));
  const live = mine.filter((r) => !TERMINAL.includes(r.state));
  const releasing = mine.filter((r) => r.state === "cancelled" && Date.parse(r.releaseUntil) > now);
  // the ticket of a live run, else of a run cancelled minutes ago (only to release its claim)
  const byItem = (id) => live.find((r) => Number(r.workItemId) === Number(id)) || releasing.find((r) => Number(r.workItemId) === Number(id));
  switch (name) {
    case "work_board_columns_write":
      return confirmColumns(input, session, now); // /ipayout:board-setup: only the plugin's own plan, after the user's click
    case "wit_work_item_write":
      // a new work item: only the draft the user approved in /ipayout:new, exactly
      if (input.action === "create") return checkCreate(input, session, now);
      if (input.action !== "update") return "only single updates are allowed (no batch or child items) — approved board changes are sent one at a time";
      if (byItem(input.id)) return checkRunUpdate(input, session, { release: byItem(input.id).state === "cancelled" }); // the run's ticket: state, tags, assignment
      return checkTriageUpdate(input, session, policy, now); // a state change the user approved in /ipayout:triage
    case "wit_work_item_comment_write": {
      // every @mention emails someone: the author (and at most one more person), never a mailing list
      const mentioned = new Set([...String(input.text ?? "").matchAll(/@<([^<>\s]+)>|data-vss-mention="[^"]*?,([^"]+)"/gi)].map((m) => (m[1] || m[2]).toLowerCase()));
      if (mentioned.size > 2) return `this comment @mentions ${mentioned.size} people — at most 2 (each mention sends them an email)`;
      return byItem(input.workItemId) ? checkRunTicketRead(input.workItemId, session) : `ticket #${input.workItemId} has no active run in this session`;
    }
    case "wit_work_item_link_write": {
      const run = live.find((r) => Number(r.workItemId) === Number(input.workItemId || input.id));
      if (input.action !== "link_to_pull_request" || !run) return "only linking the run's ticket to its pull request is allowed";
      if (!run.evidence?.pr?.id || Number(input.pullRequestId) !== Number(run.evidence.pr.id)) return `only the run's own pull request${run.evidence?.pr?.id ? ` !${run.evidence.pr.id}` : " (not created yet)"} is linked`;
      return checkRunTicketRead(input.workItemId || input.id, session);
    }
    case "repo_create_branch": {
      const run = mine.find((r) => r.plannedBranch && r.plannedBranch === strip(input.branchName));
      if (!run) return "only the branch planned for an approved run can be created";
      if (run.state !== "preparing_workspace") return `branch is created right after plan approval (run is ${run.state})`;
      const def = strip(session.repos.find((r) => [r.name, r.id].filter(Boolean).some((x) => String(x).toLowerCase() === String(run.repo?.name || "").toLowerCase()))?.defaultBranch);
      if (input.sourceCommitId || !def || strip(input.sourceBranchName).toLowerCase() !== def.toLowerCase()) return `the ticket branch starts from the default branch "${def || "?"}" (no other branch or commit)`;
      return null;
    }
    case "repo_pull_request_write": {
      if (input.action === "create") {
        const run = live.find((r) => r.workspace?.branch === strip(input.sourceRefName));
        if (!run || run.state !== "creating_pull_request") return "a pull request is opened only for a run whose branch was pushed after review and delivery approval";
        if (run.evidence?.pr?.id) return `this run already opened PR !${run.evidence.pr.id} — never a second one`;
        if (input.forkSourceRepositoryId) return "pull requests from forks are not part of the ipayout workflow";
        const def = strip(session.repos.find((r) => [r.name, r.id].filter(Boolean).some((x) => String(x).toLowerCase() === String(run.repo?.name || "").toLowerCase()))?.defaultBranch);
        if (!def || strip(input.targetRefName).toLowerCase() !== def.toLowerCase()) return `the pull request targets the default branch "${def || "?"}"`;
        if (String(input.workItems ?? "").trim().split(/[\s,]+/).filter(Boolean).some((w) => Number(w) !== Number(run.workItemId))) return `link only the run's ticket (workItems: "${run.workItemId}")`;
        const label = run.sensitive?.label || "payout-code";
        if (run.sensitive?.files?.length && !(input.labels || []).some((l) => String(l).toLowerCase() === label.toLowerCase())) {
          return `this pull request changes payout code (${run.sensitive.files.slice(0, 5).join(", ")}) — create it with labels ["${label}"]`;
        }
        if (!runRepo(run, input.repositoryId)) return `the pull request must be opened in the run's repository "${run.repo?.name || "(none recorded)"}"`;
        if (input.isDraft !== true) return "pull requests must be created as drafts (isDraft: true)";
        if (input.autoComplete || input.bypassPolicy) return "auto-complete and policy bypass are not allowed";
        return null;
      }
      if (input.action === "update_reviewers") {
        const run = mine.find((r) => Number(r.evidence?.pr?.id) === Number(input.pullRequestId));
        if (!run) return "reviewers can be added only to a pull request opened by a run in this session";
        return input.reviewerAction && !/add/i.test(input.reviewerAction) ? "reviewers can only be added" : null;
      }
      return "only creating a draft pull request and adding reviewers are allowed — publishing, voting, completing and merging are human-only";
    }
    case "repo_file_write": {
      const run = mine.find((r) => r.plannedBranch === strip(input.branchName));
      if (!run || run.state !== "pushing_branch") return "files are committed only during delivery of an approved, reviewed run (factory delivery_files first)";
      if (PROTECTED.some((b) => b.toLowerCase() === strip(input.branchName).toLowerCase())) return `never deliver to the protected branch "${strip(input.branchName)}"`;
      if (!run.delivery?.files?.some((f) => f.path === input.path)) return `"${input.path}" is not in the reviewed delivery list`;
      if (!runRepo(run, input.repositoryId)) return `files are delivered only to the run's repository "${run.repo?.name || "(none recorded)"}"`;
      return null;
    }
    case "wit_work_item_attachment_upload": {
      // only the run's audit record (factory audit_export); the guard inserts the exact file
      const m = String(input.fileName || "").match(/^ipayout-run-(wi[\w.-]+)\.md$/);
      const run = m && mine.find((r) => r.id === m[1]);
      if (!run?.auditExport) return "only a run's audit record can be attached (factory audit_export first)";
      if (run.evidence?.auditAttachment?.url) return "this run's audit record is already uploaded — link it";
      return null;
    }
    case "wit_work_item_attachment_link": {
      const ok = mine.some((r) => Number(r.workItemId) === Number(input.workItemId) && r.evidence?.auditAttachment?.url && r.evidence.auditAttachment.url === input.attachmentUrl);
      return ok ? null : "only a run's own audit record is linked, and only to that run's ticket";
    }
    case "repo_pull_request_thread_write": {
      const ok = mine.some((r) => Number(r.evidence?.pr?.id) === Number(input.pullRequestId) || Number(r.prId) === Number(input.pullRequestId));
      return ok ? null : "comments only on pull requests of runs in this session";
    }
    default:
      return `"${name}" is not allowed in the ipayout workflow`;
  }
}

/** "auto" when the plan and the delivery are approved without a click (work mode deduce, or the option "auto"). */
export const approvalMode = (env = process.env, dataDir = null) => (workMode(dataDir, modeOption(env)).autoApprove ? "auto" : "ask");

/** Switching to deduce (no approval clicks, almost no questions) is always the user's own click. */
export function confirmMode(input) {
  if (input.mode === "ask") return null; // back to the default: safer, no prompt
  if (input.mode !== "deduce") return "mode must be exactly \"ask\" or \"deduce\"";
  return { ask: "WORK MODE → deduce: Claude deduces almost everything itself (at most 2 critical questions) and approves the plan and the delivery without asking you. Payout code, a critic block, a review block, board triage and new tickets still need your click; a person always merges. Back any time with /ipayout:mode ask. Switch to deduce?" };
}

/** Calls the plugin itself has vetted: approve them so Claude Code does not ask again for each step. */
export function autoAllow({ tool, input, cwd }, store) {
  if (tool.startsWith("mcp__plugin_ipayout_factory__") || tool.startsWith("mcp__plugin_ipayout_ado__")) return true; // passed every gate above
  const fileTools = { Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };
  if (fileTools[tool] && input[fileTools[tool]]) {
    const hit = store.findByPath(resolve(cwd || ".", input[fileTools[tool]]));
    return !!(hit && hit.where === "worktree" && EDITABLE.includes(hit.run.state)); // inside the run's own workspace
  }
  return false;
}

/**
 * Delivery: Claude sends only the path; the hook inserts the exact reviewed file from the run workspace (whatever
 * Claude sent as content is ignored), so delivery is fast and cannot alter the code. Fails closed: when the reviewed
 * file cannot be inserted unchanged the write is blocked, so the placeholder or other text never reaches Azure Repos.
 * Returns null (not a delivery write), {input} (the call with the reviewed content) or {block: reason}.
 */
export function fillDeliveryContent({ tool, input }, store) {
  if (!tool.endsWith("_ado__repo_file_write")) return null;
  const nothingSent = "Nothing was sent to Azure Repos. Stop and tell the user.";
  const branch = strip(input.branchName);
  const run = store.list({ active: true }).find((r) => r.plannedBranch === branch && r.state === "pushing_branch");
  const entry = run?.delivery?.files?.find((f) => f.path === input.path);
  if (!entry) return { block: `"${input.path}" is not in a reviewed delivery of an active run (factory delivery_files first). ${nothingSent}` };
  let file;
  try { file = repoFileTarget(run.workspace.worktree, input.path); } catch (e) { return { block: `cannot deliver ${input.path}: ${e.message}. ${nothingSent}` }; }
  if (!existsSync(file)) return { block: `the reviewed file ${input.path} is missing from the workspace ${run.workspace.worktree}. ${nothingSent}` };
  const st = lstatSync(file);
  // a link would deliver another file's content than the one reviewed (e.g. a key outside the workspace)
  if (!st.isFile() || st.nlink > 1) return { block: `${input.path} is not a plain file (link or special file). ${nothingSent}` };
  const content = readFileSync(file, "utf8");
  if (hashText(content) !== entry.sha) return { block: `${input.path} changed after the review and delivery approval. ${nothingSent}` };
  const secret = checkContent(content);
  if (secret) return { block: `${input.path}: ${secret}. ${nothingSent}` };
  return { input: { ...input, action: entry.action, content, commitMessage: input.commitMessage || run.delivery.commitMessage } };
}

/**
 * Audit record to the ticket: Claude sends content "@ipayout:audit"; the hook inserts the exact record the factory
 * wrote (base64), checked against its hash, so the shared audit cannot be altered on the way.
 */
export function fillAuditUpload({ tool, input }, store) {
  if (!tool.endsWith("_ado__wit_work_item_attachment_upload")) return null;
  const runId = String(input.fileName || "").match(/^ipayout-run-(wi[\w.-]+)\.md$/)?.[1];
  let run;
  try { run = runId && store.get(runId); } catch { /* unknown */ }
  if (!run?.auditExport?.file) return { block: "only a run's audit record (factory audit_export) is attached" };
  if (!existsSync(run.auditExport.file)) return { block: "the exported audit record is missing — run factory audit_export again" };
  const text = readFileSync(run.auditExport.file, "utf8");
  if (hashText(text) !== run.auditExport.sha) return { block: "the audit record changed after it was exported — run factory audit_export again" };
  return { input: { ...input, content: Buffer.from(text, "utf8").toString("base64") }, reason: "ipayout: exact audit record inserted" };
}

// ---------- workflow gates (AI Software Factory spec: AT-05, AT-06, AT-11, section 10.3) ----------
const GIT_WRITE = /\bgit\b[^|;&]*\b(commit|push|merge|rebase|reset|checkout|switch|restore|apply|worktree|stash|clean|cherry-pick|revert|am|tag)\b|\bgit\b[^|;&]*\bbranch\b[^|;&]*\s-[dDmM]\b/;
const SHELL_WRITE = new RegExp([
  /(^|[^>])>{1,2}(?!&)|\btee\b|\bsed\s+-i|\b(rm|mv|cp|ln|touch|truncate|mkdir)\s/.source,
  // PowerShell and cmd.exe (Windows)
  /\b(Set-Content|Add-Content|Clear-Content|Out-File|New-Item|Remove-Item|Copy-Item|Move-Item|Rename-Item|Tee-Object)\b/.source,
  /\b(WriteAll(Text|Bytes|Lines)|AppendAll(Text|Lines))\b|(^|[\s;&|(])(del|erase|ren|rename|copy|move|xcopy|robocopy|mklink|md|rd|rmdir|ni|ri|sc|ac)\s/.source,
].join("|"), "i");

// Approvals of board changes and new work items are ALWAYS confirmed in Claude Code's own prompt (every mode): the
// question dialog is only Claude's text, and a ticket read during triage could try to make Claude approve by itself.
// The prompt shows the factory's own proposal/draft (stored by the PostToolUse hook) and what Azure DevOps reported,
// never Claude's input.
const clip = (t, n) => (String(t ?? "").length > n ? `${String(t).slice(0, n)}…` : String(t ?? ""));

export function confirmTriage(input, session) {
  const ids = (Array.isArray(input.ids) ? input.ids : []).map(Number);
  if (!ids.length) return null; // withdrawing an approval changes nothing
  const p = session?.pendingTriage?.proposalId === input.proposalId ? session.pendingTriage : null;
  const rows = ids.slice(0, 40).map((id) => {
    const c = p?.changes?.find((x) => Number(x.id) === id);
    const seen = session?.seen?.[String(id)];
    if (!c) return `#${id} — not in the proposal (Deny)`;
    return `#${id} ${clip(seen?.title ?? c.title, 60)} (${seen?.type ?? c.type}): ${seen?.state ?? c.from} → ${c.to}`;
  });
  if (ids.length > 40) rows.push(`… and ${ids.length - 40} more`);
  return { ask: `BOARD CHANGE in ${session?.project || "?"} — set these states as you, in Azure DevOps:\n${rows.join("\n")}\nAllow?` };
}

export function confirmDraft(input, session) {
  const d = session?.pendingDraft?.draftId === input.draftId ? session.pendingDraft.preview : null;
  if (!d) return { ask: "NEW WORK ITEM: this draft is unknown to the plugin — Deny, then draft it again with /ipayout:new." };
  // the whole ticket in the plugin's format (Goal, What should change, …, Acceptance criteria), as stored by the plugin
  const fields = (d.fields || []).filter((f) => f.name !== "System.Title").map((f) => `${f.name}:\n${clip(f.value, 1400)}`);
  return { ask: clip(`NEW WORK ITEM in ${d.project}: ${d.type} "${d.title}", assigned to ${d.assignee || "nobody"}.\n${fields.join("\n")}\nCreate it in Azure DevOps as you? Allow?`, 3200) };
}

/**
 * Board columns: only the plan the plugin's own tool computed (stored by the hook from Azure DevOps' answer), for
 * the session project, within 10 minutes — always confirmed by the user in Claude Code's prompt (every work mode).
 * The tool itself reads the board again and writes nothing when it changed since this plan.
 */
export function confirmColumns(input, session, now = Date.now()) {
  const p = session?.pendingColumns;
  const lc = (v) => String(v ?? "").toLowerCase();
  if (lc(input.project) !== lc(session.project)) return `pass project "${session.project}"`;
  if (!p || p.hash !== input.hash) return "plan the board columns first (work_board_columns action plan) — only exactly that plan can be saved";
  if (lc(p.project) !== lc(session.project) || lc(p.team) !== lc(input.team) || ![p.board?.id, p.board?.name].filter(Boolean).map(lc).includes(lc(input.board))) {
    return "this plan belongs to another team or board — plan again";
  }
  if (!(Date.parse(p.at) + 10 * 60_000 > now)) return "the plan is older than 10 minutes — plan again";
  if (p.problems?.length || !p.changes?.length) return "this plan has nothing to save";
  const adds = p.changes.map((c) => `${c.kind === "add" ? "new column" : "map in"} "${c.column}": ${Object.entries(c.mappings || {}).map(([t, s]) => `${t} → ${s}`).join(", ")}`);
  return { ask: clip(`BOARD COLUMNS in ${session.project} — team ${p.team}, board ${p.board?.name}:\nNow:   ${p.before}\nAfter: ${p.after}\n${adds.join("\n")}\nEvery existing column stays as it is. Save as you in Azure DevOps? Allow?`, 1900) };
}

/** Returns a block reason, or null. `ask` results are returned as {ask: reason}. */
export function checkGates({ tool, input, cwd, session = null }, store, policy) {
  const fileTools = { Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };
  if (fileTools[tool]) {
    const path = input[fileTools[tool]];
    if (!path) return null;
    const hit = store.findByPath(resolve(cwd || ".", path));
    if (!hit) return null;
    const paths = hit.run.workspace?.paths || [];
    const ledgerDir = policy.ledger?.dir || "changes";
    if (hit.where === "worktree" && inAllowedFolders(relInside(hit.run.workspace.worktree, resolve(cwd || ".", path)) ?? "", [ledgerDir], { win: false })) {
      return `files under ${ledgerDir}/ are change records, written by the plugin only`;
    }
    if (hit.where === "worktree" && paths.length) {
      const rel = relInside(hit.run.workspace.worktree, resolve(cwd || ".", path)) ?? "";
      if (!inAllowedFolders(rel, paths)) { // the change record is written by the plugin itself, never edited by Claude
        return `this repository only allows changes inside ${paths.join(", ")} (its .ipayout.json "paths")`;
      }
    }
    if (hit.where === "worktree" && hit.run.state === "reviewing") {
      return `a review is pending for run ${hit.run.id}: record the reviewer's decision first (review_record). To fix findings — even minor ones — record "changes_requested", then edit`;
    }
    if (hit.where === "worktree" && !EDITABLE.includes(hit.run.state)) {
      return `run ${hit.run.id} is in state '${hit.run.state}'. Files can be edited only after the user approves the plan and before delivery`;
    }
    if (hit.where === "main" && EDITABLE.includes(hit.run.state)) {
      return `this is the user's own checkout. Edit the run worktree instead: ${hit.run.workspace.worktree}`;
    }
    return null;
  }
  if (tool === "Bash" || tool === "PowerShell") {
    const cmd = String(input.command || "");
    for (const run of store.list({ active: true })) {
      const ws = run.workspace;
      if (!ws) continue;
      const here = cwd ? canonical(cwd) : null;
      const runsIn = (dir) => here && isInside(canonical(dir), here);
      const touches = [ws.worktree, ws.mainPath].filter(Boolean).some((p) => runsIn(p) || mentionsPath(cmd, p));
      if (!touches) continue;
      if (GIT_WRITE.test(cmd)) return "git changes for a run go through the factory tools (git_commit, then delivery_files), not the shell";
      const inWorktree = runsIn(ws.worktree) || mentionsPath(cmd, ws.worktree);
      if (inWorktree && !EDITABLE.includes(run.state) && SHELL_WRITE.test(cmd)) {
        return `run ${run.id} is in state '${run.state}'. No file changes before plan approval or after review`;
      }
    }
    return null;
  }
  if (tool.startsWith("mcp__plugin_ipayout_ado__")) {
    return checkAdoGate(tool, input, session, gateRuns(store), policy);
  }
  const name = tool.split("__").pop();
  if (tool === "mcp__plugin_ipayout_factory__triage_approve") return confirmTriage(input, session);
  if (tool === "mcp__plugin_ipayout_factory__ticket_draft_approve") return confirmDraft(input, session);
  if (tool === "mcp__plugin_ipayout_factory__run_approve") return confirmRunApproval(input, store, session, policy);
  if (tool === "mcp__plugin_ipayout_factory__run_unblock") return confirmUnblock(input, store);
  if (tool === "mcp__plugin_ipayout_factory__mode_set") return confirmMode(input);
  return null;
}

const changePath = (c) => (typeof c === "string" ? c : c?.path || c?.file || "");
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const one = (v) => String(v ?? "").replace(/\s+/g, " ").trim(); // one line: text cannot forge prompt lines

/** Planned files under the repository's sensitive (payout) paths, from its .ipayout.json as read from Azure Repos. */
export function plannedSensitive(run, session) {
  const paths = session?.repoConfig?.[String(run.repo?.name || "").toLowerCase()]?.sensitive?.paths;
  if (!Array.isArray(paths) || !paths.length) return [];
  const norm = (p) => String(p).replaceAll("\\", "/").replace(/^\/+/, "");
  return list(run.plan?.changes).map(changePath).filter(Boolean)
    .filter((f) => inAllowedFolders(norm(f), paths, { win: false }) || paths.some((p) => norm(f).includes(norm(p))));
}

/**
 * Plan and delivery approvals: ONE Claude Code prompt (it replaces the question dialog), built from the stored run —
 * not from Claude's words — so text in a ticket cannot approve anything. Skipped only in the user's auto mode, and
 * never for payout code or when overriding a critic block.
 */
export function confirmRunApproval(input, store, session, policy = {}) {
  if (input.gate !== "plan" && input.gate !== "delivery") return "gate must be exactly \"plan\" or \"delivery\"";
  let run;
  try { run = store.get(input.runId); } catch { return { ask: "APPROVAL: this run is unknown to the plugin — Deny." }; }
  const gate = input.gate;
  const payout = gate === "plan" ? plannedSensitive(run, session) : (run.sensitive?.files || []);
  const forced = payout.length > 0 || input.overrideBlock === true;
  if (!forced && (approvalMode(process.env, store?.dataDir) === "auto" || policy.approvals?.[gate] === false)) return null;
  const lines = [];
  // warnings first, so no long field can push them out of the prompt
  if (payout.length) lines.push(`⚠ PAYOUT CODE: ${clip(one(payout.join(", ")), 300)} — needs your explicit approval`);
  if (input.overrideBlock === true) lines.push("⚠ The critic BLOCKED this — approving overrides it.");
  if (gate === "plan") {
    lines.push(`PLAN for #${run.workItemId} ${clip(one(run.title), 80)} — repository ${one(run.repo?.name || "?")}`);
    lines.push(clip(one(run.plan?.summary), 500));
    lines.push(`Files: ${clip(one(list(run.plan?.changes).map(changePath).filter(Boolean).join(", ")), 400)}`);
    lines.push(`Checks: ${clip(one(list(run.plan?.checks).map((c) => c?.run).filter(Boolean).join(" | ") || "the repository's .ipayout.json checks"), 200)}`);
    // what Claude decided without asking (not critical) — from the recorded research; answers the user gave win
    const told = new Set(list(run.plan?.clarifications).map((c) => one(c?.question).toLowerCase()).filter(Boolean));
    const assumed = list(run.research?.questions).filter((q) => ["assumed", "deduced"].includes(q?.decision) && !told.has(one(q.question).toLowerCase()));
    if (assumed.length) lines.push(`Assumed by Claude, not asked (Deny to change): ${clip(one(assumed.map((q) => `${q.decision === "deduced" ? "[deduced] " : ""}${q.question} → ${q.answer}`).join("; ")), 500)}`);
  } else {
    const last = new Map();
    for (const c of run.checks || []) last.set(c.name, c);
    lines.push(`DELIVER #${run.workItemId} ${clip(one(run.title), 80)} — repository ${one(run.repo?.name || "?")}: commit the reviewed files to ${one(run.plannedBranch)} and open a draft PR`);
    lines.push(`Files: ${clip(one(list(run.changedFiles).join(", ") || "(see the diff)"), 400)}`);
    lines.push(`Checks: ${clip(one([...last.values()].map((c) => `${c.name} ${c.passed ? "passed" : `FAILED (${c.exitCode})`}`).join(", ") || "none recorded"), 300)}`);
    lines.push(`Review: ${one(run.review?.decision || "-")} after ${Number(run.review?.cycles) || 0} fix round(s) — ${clip(one(run.review?.summary), 200)}`);
    if (Array.isArray(input.reviewers) && input.reviewers.length) lines.push(`Reviewers to add: ${clip(one(input.reviewers.map((r) => r?.email || r?.name || r).join(", ")), 300)}`);
  }
  const crit = run.critique?.[gate];
  if (crit) lines.push(`Critic: ${clip(one(crit.verdict).toUpperCase(), 20)} — ${clip(one(crit.summary), 200)}`);
  return { ask: clip(`${lines.join("\n")}\nApprove?`, 1900) };
}

/** Lifting a review block is always the user's decision. */
export function confirmUnblock(input, store) {
  let run;
  try { run = store.get(input.runId); } catch { return { ask: "UNBLOCK: this run is unknown to the plugin — Deny." }; }
  return { ask: clip(`UNBLOCK run ${run.id} (#${run.workItemId} ${run.title}). It stopped because: ${run.error || "review"}. Last review: ${run.review?.summary || "-"}. Continue fixing? Checks and a new independent review are required again. Allow?`, 1500) };
}

/**
 * The plugin's own records (sessions with approvals, runs with their evidence and audit) are changed only by the
 * plugin's hooks and servers — never by Claude's file or shell tools, so approvals and evidence cannot be forged.
 * Only the `sessions` and `runs` folders: run workspaces may live elsewhere under the same folder.
 */
export function checkDataDir({ tool, input, cwd }, dataDir) {
  const reason = "the plugin's own records (sessions, approvals, runs) are changed only by the plugin";
  const fileTools = { Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };
  const path = fileTools[tool] && input[fileTools[tool]];
  if (path) {
    // Windows and macOS ignore letter case; Windows also drops trailing dots and spaces of a folder name
    const fold = (p) => {
      const v = process.platform === "win32" ? p.split(/([\\/])/).map((seg) => (seg === "." || seg === ".." ? seg : seg.replace(/[. ]+$/, ""))).join("") : p;
      return process.platform === "linux" ? v : v.toLowerCase();
    };
    const target = fold(canonical(resolve(cwd || ".", path)));
    return ["sessions", "runs", "history", "prefs"].some((d) => isInside(fold(canonical(join(dataDir, d))), target)) ? reason : null;
  }
  if (tool === "Bash" || tool === "PowerShell") return touchesRecords(String(input.command || ""), dataDir) ? reason : null;
  return null;
}

// A shell command that names the records folder in any spelling is allowed only as a plain read (cat, ls, …):
// `cd` into it, variables, interpreters (node -e, python -c) or copies could forge approvals. Run workspaces
// (<folder>/w/…) stay usable, also when they live under the same folder.
const READ_ONLY = /^\s*(cat|type|less|more|head|tail|ls|dir|stat|wc|jq|grep|rg|Get-Content|gc|Get-ChildItem|gci|Get-Item|Select-String)\b/i;
export function touchesRecords(cmd, dataDir) {
  const c = String(cmd).replaceAll("\\", "/").toLowerCase();
  const roots = [dataDir.replaceAll("\\", "/").toLowerCase().replace(/\/+$/, ""), "~/.ipayout", "$home/.ipayout", "${home}/.ipayout", "%userprofile%/.ipayout", "$env:userprofile/.ipayout"];
  const msys = roots[0].replace(/^([a-z]):/, "/$1");
  let named = /\.ipayout\/+(sessions|runs|history|prefs)\b/.test(c);
  for (const r of new Set([...roots, msys])) {
    for (let i = c.indexOf(r); i >= 0 && !named; i = c.indexOf(r, i + 1)) {
      const rest = c.slice(i + r.length);
      if (/^[\w.-]/.test(rest)) continue; // a longer name, e.g. ".ipayout-work" or ".ipayout.json"
      if (/^\/+w(\/|$)/.test(rest)) continue; // a run workspace
      named = true;
    }
  }
  if (!named) return false;
  return !(READ_ONLY.test(cmd) && !SHELL_WRITE.test(cmd) && !/;|&&|\|\||`|\$\(/.test(cmd));
}

/**
 * Each approval is used once: claim it right before the call (an exclusive-create marker per session), so two
 * calls in parallel cannot both get through. Runs' own ticket updates need no claim.
 */
export function claimApproval({ tool, input, sessionId }, session, runs, dataDir) {
  if (!session) return null;
  if (tool === "mcp__plugin_ipayout_ado__wit_work_item_attachment_upload") {
    const runId = String(input.fileName || "").match(/^ipayout-run-(wi[\w.-]+)\.md$/)?.[1];
    return runId && !consumeOnce(dataDir, sessionId, `audit-upload-${runId}`) ? "this run's audit record was already sent once" : null;
  }
  if (tool !== "mcp__plugin_ipayout_ado__wit_work_item_write") return null;
  if (input.action === "create") {
    return consumeOnce(dataDir, sessionId, `create-${session.draft?.approvalId}`) ? null : "the approved draft was already used once — approve it again in /ipayout:new";
  }
  if (input.action === "update") {
    if (runs.filter(inSessionProject(session)).some((r) => (!TERMINAL.includes(r.state) || r.state === "cancelled") && Number(r.workItemId) === Number(input.id))) return null;
    return consumeOnce(dataDir, sessionId, `triage-${session.triage?.approvalId}-${Number(input.id)}`) ? null : `#${input.id}: the approved change was already sent once — run /ipayout:triage again`;
  }
  return null;
}

// Large outputs (a delivered file) must reach Claude Code whole: stdout to a pipe is asynchronous on macOS, so the
// process ends by itself after the write instead of calling process.exit(), which would cut it at 64 KB.
const answer = (obj) => { process.stdout.write(JSON.stringify(obj)); process.exitCode = 0; };

function main(data) {
  const tool = data.tool_name || "";
  const input = data.tool_input || {};
  const settings = loadSettings();
  const session = readSession(settings.dataDir, data.session_id);
  const store = new RunStore(settings.dataDir);
  // every block during a run is part of its audit trail (the run's change record lists them)
  const stop = (why) => {
    try { if (session?.currentRun) store.audit(session.currentRun, { actor: "guard", event: "blocked", tool, reason: String(why).slice(0, 300) }); } catch { /* the block itself matters more */ }
    block(why);
  };
  const cmd = String(input.command || "");
  const records = checkDataDir({ tool, input, cwd: data.cwd }, settings.dataDir);
  if (records) stop(records);
  if ((tool === "Bash" || tool === "PowerShell") && /(factory-mcp|ado-mcp|guard|audit)\.mjs/i.test(cmd)
    && (mentionsPath(cmd, join(PLUGIN_ROOT, "scripts")) || (data.cwd && isInside(PLUGIN_ROOT, data.cwd)))) {
    stop("the plugin's servers and hooks are used through their tools only, not started from the shell");
  }
  let reason = null;
  if (inScope({ cwd: data.cwd, cmd, session })) {
    if (tool === "Bash" || tool === "PowerShell") reason = checkBash(cmd);
    else if (tool === "Write") reason = checkContent(String(input.content || ""));
    else if (tool === "Edit") reason = checkContent(String(input.new_string || ""));
    else if (tool === "MultiEdit") reason = checkContent((input.edits || []).map((e) => e.new_string || "").join("\n"));
  }
  if (reason) stop(reason);

  const gate = checkGates({ tool, input, cwd: data.cwd, session }, store, settings.config);
  if (gate && typeof gate === "object") return answer({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: gate.ask } });
  if (gate) stop(gate);
  const used = claimApproval({ tool, input, sessionId: data.session_id }, session, gateRuns(store), settings.dataDir);
  if (used) stop(used);
  const filled = fillDeliveryContent({ tool, input }, store) || fillAuditUpload({ tool, input }, store);
  if (filled?.block) stop(filled.block);
  if (filled) return answer({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: filled.reason || "ipayout: exact reviewed file inserted", updatedInput: filled.input } });
  if (autoAllow({ tool, input, cwd: data.cwd }, store)) {
    return answer({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "ipayout: within this session's project, run and gates" } });
  }
}

/**
 * Run the guard. An unexpected error blocks (exit 2; Claude Code treats any other code as "go ahead") only calls
 * that can change something: Azure DevOps writes, and shell commands or file edits in i-payout work. Reads — the
 * sign-in and project list of /ipayout:start included — and the plugin's own local tools are never stopped by an
 * error in the guard, nor is anything in a user's other projects.
 */
export function runGuard(raw) {
  let data;
  try { data = JSON.parse(raw || "{}"); } catch { return; }
  try {
    main(data);
  } catch (e) {
    const tool = String(data.tool_name || "");
    let applies = false;
    const approvals = ["run_approve", "run_unblock", "triage_approve", "ticket_draft_approve", "mode_set"].map((n) => `mcp__plugin_ipayout_factory__${n}`);
    if (approvals.includes(tool)) applies = true; // an approval must never pass because the guard failed
    else if (tool.startsWith("mcp__plugin_ipayout_ado__")) applies = ADO_WRITE.test(tool.split("__").pop());
    else if (!tool.startsWith("mcp__plugin_ipayout_")) {
      try { applies = inScope({ cwd: data.cwd, cmd: String(data.tool_input?.command || ""), session: readSession(loadSettings().dataDir, data.session_id) }); } catch { applies = true; }
    }
    if (applies) block(`internal error (${e?.message || e}) — the call was stopped to stay safe. Tell the user; /ipayout:setup can help.`);
  }
}

if (process.argv[1]?.endsWith("guard.mjs")) {
  let raw = "";
  try { raw = readFileSync(0, "utf8"); } catch { /* no input */ }
  runGuard(raw);
}
