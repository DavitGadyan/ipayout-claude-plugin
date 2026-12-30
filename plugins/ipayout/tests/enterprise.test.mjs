// 5.9.0 — enterprise readiness: claims and their release, one branch per run, the shared audit trail (record on the
// ticket, history from Azure Repos), payout code, line endings/BOM, cleanup, pipelines (read only), version drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { secrets } from "./samples.mjs";

const tmp = mkdtempSync(join(tmpdir(), "ipayout-ent-"));
const DATA = join(tmp, "data");
Object.assign(process.env, { IPAYOUT_DATA_DIR: DATA, IPAYOUT_WORKSPACE: join(tmp, "ws"), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });

const { TOOLS, PLUGIN_VERSION } = await import("../scripts/factory-mcp.mjs");
const { checkGates, checkAdoGate, fillAuditUpload, gateRuns } = await import("../scripts/guard.mjs");
const { handlePostToolUse } = await import("../scripts/audit.mjs");
const { RunStore } = await import("../scripts/lib/runs.mjs");
const { loadConfig, loadSettings } = await import("../scripts/lib/settings.mjs");
const { readSession } = await import("../scripts/lib/session.mjs");
const { renderLedger, ledgerEntry } = await import("../scripts/lib/ledger.mjs");
const G = await import("../scripts/lib/git.mjs");
const { checkContent } = await import("../scripts/lib/content.mjs");

const SID = "ent-1";
const CTX = { org: "contoso", project: "Payments", user: { name: "Dev", email: "dev@contoso.com" }, repos: [{ name: "demo", id: "r1", defaultBranch: "refs/heads/main" }] };
const store = new RunStore(DATA);
const policy = loadConfig();
const call = (n, a) => TOOLS[n].run(a);
const ado = (n) => `mcp__plugin_ipayout_ado__${n}`;
const fac = (n) => `mcp__plugin_ipayout_factory__${n}`;
const text = (o) => [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o) }];
const hook = (tool, input, response) => handlePostToolUse({ session_id: SID, tool_name: tool, tool_input: input, tool_response: response }, loadSettings());
const session = () => readSession(DATA, SID);
const gate = (tool, input) => checkGates({ tool, input, session: session() }, store, policy);
const wi = (id, state, extra = {}) => ({ id, rev: 1, fields: { "System.TeamProject": "Payments", "System.WorkItemType": "Issue", "System.State": state, "System.Title": `item ${id}`, ...extra } });
const ISSUE = { name: "Issue", states: [{ name: "To Do", category: "Proposed" }, { name: "Doing", category: "InProgress" }, { name: "Done", category: "Completed" }] };

function startRun(id) {
  hook(ado("wit_work_item"), { action: "get", id, project: "Payments" }, text(wi(id, "To Do")));
  const out = call("run_start", { workItemId: id, title: "Add page", requestedBy: { name: "Ann", email: "ann@contoso.com" }, previousAssignee: "" });
  hook(fac("run_start"), {}, text({ run: { id: out.run.id } }));
  return out;
}
function approvePlan(runId) {
  call("run_update", { runId, to: "discovering_repository" });
  call("research_record", { runId: runId, summary: "add a page", questions: [], recommendation: "proceed" });
  call("run_update", { runId, repo: { name: "demo" }, to: "planning" });
  call("run_update", { runId, plan: { summary: "add page", acceptanceCriteria: ["page"], changes: ["web/hi.html"], checks: [] }, to: "awaiting_plan_approval" });
  call("critique_record", { runId, stage: "plan", verdict: "pass", summary: "ok" });
  return call("run_approve", { runId, gate: "plan", summary: "ok" });
}

test("setup", () => {
  call("session_set", CTX);
  hook(fac("session_set"), CTX, text({ ok: true }));
  hook(ado("wit_work_item"), { action: "get_type", project: "Payments", workItemType: "Issue" }, text(ISSUE));
  assert.equal(session().project, "Payments");
});

test("claim at the start; a cancelled run releases its claim within 15 minutes, never its state", () => {
  const out = startRun(50);
  assert.match(out.next, /claim it now/);
  const claim = { action: "update", id: 50, project: "Payments", updates: [{ op: "add", path: "/fields/System.AssignedTo", value: "dev@contoso.com" }, { op: "add", path: "/fields/System.Tags", value: "claude-active" }] };
  assert.equal(gate(ado("wit_work_item_write"), claim), null, "the claim right after run_start");
  const cancelled = call("run_cancel", { runId: out.run.id, reason: "changed my mind" });
  assert.match(cancelled.release.join(" "), /remove the tag claude-active.*AssignedTo empty/);
  const release = { action: "update", id: 50, project: "Payments", updates: [{ op: "add", path: "/fields/System.Tags", value: "" }, { op: "add", path: "/fields/System.AssignedTo", value: "" }] };
  assert.equal(gate(ado("wit_work_item_write"), release), null, "release within the window");
  assert.match(gate(ado("wit_work_item_write"), { ...release, updates: [{ op: "add", path: "/fields/System.State", value: "Doing" }] }), /only its tag and assignment/);
  assert.equal(gate(ado("wit_work_item_comment_write"), { workItemId: 50, project: "Payments", comment: "cancelled" }), null);
  const run = store.get(out.run.id);
  run.releaseUntil = new Date(Date.now() - 1000).toISOString();
  store.save(run);
  assert.match(gate(ado("wit_work_item_write"), release), /no active run/, "after the window the ticket is no longer the plugin's");
});

test("one branch per run: a ticket with an earlier run gets -r2", () => {
  const first = startRun(60);
  assert.equal(approvePlan(first.run.id).plannedBranch, "ticket/60-add-page");
  call("run_cancel", { runId: first.run.id });
  const second = startRun(60);
  assert.notEqual(second.run.id, first.run.id);
  assert.equal(approvePlan(second.run.id).plannedBranch, "ticket/60-add-page-r2");
});

test("audit record to the ticket: exact record inserted, URL from Azure DevOps, linked only to the run's ticket", () => {
  const run = store.list().find((r) => r.workItemId === 60 && r.state !== "cancelled");
  const exp = call("audit_export", { runId: run.id });
  assert.equal(exp.upload.input.content, "@ipayout:audit");
  const record = readFileSync(store.get(run.id).auditExport.file, "utf8");
  assert.match(record, /## Timeline[\s\S]*plan approved/);
  assert.equal(gate(ado("wit_work_item_attachment_upload"), exp.upload.input), null);
  const filled = fillAuditUpload({ tool: ado("wit_work_item_attachment_upload"), input: exp.upload.input }, store);
  assert.equal(Buffer.from(filled.input.content, "base64").toString("utf8"), record, "the exact record");
  writeFileSync(store.get(run.id).auditExport.file, `${record}\nforged line`);
  assert.match(fillAuditUpload({ tool: ado("wit_work_item_attachment_upload"), input: exp.upload.input }, store).block, /changed after it was exported/);
  writeFileSync(store.get(run.id).auditExport.file, record);
  assert.match(gate(ado("wit_work_item_attachment_upload"), { ...exp.upload.input, fileName: "evil.md" }), /only a run's audit record/);
  const url = "https://dev.azure.com/contoso/_apis/wit/attachments/abc?fileName=x";
  const r = hook(ado("wit_work_item_attachment_upload"), exp.upload.input, text({ id: "abc", url }));
  assert.match(r.notes.join(" "), /now link it/);
  assert.equal(gate(ado("wit_work_item_attachment_link"), { project: "Payments", workItemId: 60, attachmentUrl: url }), null);
  assert.match(gate(ado("wit_work_item_attachment_link"), { project: "Payments", workItemId: 61, attachmentUrl: url }), /only a run's own audit record/);
  assert.match(gate(ado("wit_work_item_attachment_link"), { project: "Payments", workItemId: 60, attachmentUrl: "https://evil.example/x" }), /only a run's own audit record/);
  assert.match(gate(ado("wit_work_item_attachment_upload"), exp.upload.input), /already uploaded/);
  hook(ado("wit_work_item_attachment_link"), { project: "Payments", workItemId: 60, attachmentUrl: url }, text({ ok: true }));
  assert.ok(store.get(run.id).evidence.auditAttachment.linked);
});

test("history: change records read from Azure Repos are shared with everyone through ledger_list", () => {
  const run = store.list().find((r) => r.workItemId === 60 && r.state !== "cancelled");
  const md = renderLedger(ledgerEntry({ ...run, request: { requestedBy: { name: "Zoe", email: "zoe@contoso.com" } } }, ["web/hi.html"]));
  hook(ado("repo_file"), { action: "get_content", repositoryId: "demo", project: "Payments", path: "/changes/zoe/2026-12-29-wi60.md" }, text(md));
  const list = call("ledger_list", { requester: "zoe" });
  assert.equal(list.length, 1);
  assert.match(list[0].checkout, /Azure Repos: demo/);
  assert.ok(list[0].timeline.length > 0, "with its timeline");
});

test("payout code: files from the baseline .ipayout.json; the PR must carry the label; plan prompt from Azure Repos config", () => {
  const ws = mkdtempSync(join(tmp, "pay-"));
  execFileSync("git", ["init", "-q", "-b", "ticket/70-x", ws]);
  mkdirSync(join(ws, "src", "Payouts"), { recursive: true });
  writeFileSync(join(ws, ".ipayout.json"), JSON.stringify({ sensitive: { paths: ["src/Payouts/"], reviewers: ["lead@contoso.com"] } }));
  writeFileSync(join(ws, "src", "Payouts", "Fee.cs"), "class Fee {}\r\n");
  writeFileSync(join(ws, "README.md"), "x\n");
  const baseRef = G.commitAll(ws, "baseline", null);
  writeFileSync(join(ws, "src", "Payouts", "Fee.cs"), "class Fee { int x; }\r\n");
  writeFileSync(join(ws, "README.md"), "y\n");
  store.save({ id: "wi70-20260101000000", kind: "ticket", workItemId: 70, title: "fees", org: "contoso", project: "Payments", state: "implementing", repo: { name: "demo" }, plan: { changes: ["src/Payouts/Fee.cs"] }, approvals: {}, checks: [], review: { cycles: 0, findings: [] }, history: [], workspace: { worktree: ws, baseRef, branch: "ticket/70-x", repo: "demo" }, plannedBranch: "ticket/70-x" });
  const c = call("git_commit", { runId: "wi70-20260101000000", message: "fees" });
  assert.deepEqual(c.payoutCode, ["src/Payouts/Fee.cs"]);
  assert.deepEqual(c.payoutReviewers, ["lead@contoso.com"]);
  const run = store.get("wi70-20260101000000");
  run.state = "creating_pull_request";
  store.save(run);
  const pr = { action: "create", repositoryId: "demo", project: "Payments", sourceRefName: "refs/heads/ticket/70-x", targetRefName: "refs/heads/main", isDraft: true };
  assert.match(gate(ado("repo_pull_request_write"), pr), /changes payout code.*labels \["payout-code"\]/);
  assert.equal(gate(ado("repo_pull_request_write"), { ...pr, labels: ["payout-code"] }), null);
  run.evidence = { pr: { id: 9 } };
  store.save(run);
  assert.match(gate(ado("repo_pull_request_write"), { ...pr, labels: ["payout-code"] }), /already opened PR !9/, "never a second PR");
  // the plan prompt knows payout paths from the .ipayout.json as Azure Repos returned it
  hook(ado("repo_file"), { action: "get_content", repositoryId: "demo", project: "Payments", path: "/.ipayout.json" }, text(JSON.stringify({ sensitive: { paths: ["src/Payouts/"] } })));
  assert.deepEqual(session().repoConfig.r1.sensitive.paths, ["src/Payouts/"], "kept per repository id (names repeat across projects)");
});

test("line endings and BOM: a silent change is caught before delivery", () => {
  const crlf = Buffer.from("a\r\nb\r\n");
  assert.match(G.encodingChange(crlf, Buffer.from("a\nb\nc\n")), /CRLF to LF/);
  assert.equal(G.encodingChange(crlf, Buffer.from("a\r\nb2\r\nc\r\n")), null, "same style is fine");
  assert.match(G.encodingChange(Buffer.from("﻿x\n"), Buffer.from("x\n")), /BOM was removed/);
  assert.equal(G.encodingChange(null, Buffer.from("x\n")), null, "a new file has no baseline");
});

test("runs_cleanup removes workspaces of old finished runs only", () => {
  const root = join(tmp, "ws", ".ipayout", "w");
  const old = join(root, "wi80-1");
  const live = join(root, "wi81-1");
  const outside = join(tmp, "not-a-workspace");
  mkdirSync(old, { recursive: true }); mkdirSync(live, { recursive: true }); mkdirSync(outside);
  store.save({ id: "wi82-1", workItemId: 82, state: "completed", workspace: { worktree: outside }, history: [] });
  const forged = store.get("wi82-1"); forged.updated = "2026-01-01T00:00:00.000Z"; writeFileSync(store.file("wi82-1"), JSON.stringify(forged));
  store.save({ id: "wi80-1", workItemId: 80, state: "completed", workspace: { worktree: old }, history: [] });
  store.save({ id: "wi81-1", workItemId: 81, state: "implementing", workspace: { worktree: live }, history: [] });
  const finished = store.get("wi80-1");
  finished.updated = "2026-01-01T00:00:00.000Z";
  writeFileSync(store.file("wi80-1"), JSON.stringify(finished)); // keep the old timestamp
  const out = call("runs_cleanup", { olderThanDays: 7 });
  assert.deepEqual(out.removed.map((r) => r.run), ["wi80-1"]);
  assert.ok(!existsSync(old) && existsSync(live));
  assert.ok(existsSync(outside), "never a folder outside the plugin's workspaces");
});

test("pipelines: builds and logs can be read for /pr-fix; nothing can be run, changed or downloaded", () => {
  const runs = gateRuns(store);
  const s = session();
  assert.equal(checkAdoGate(ado("pipelines_build"), { action: "list", project: "Payments" }, s, runs), null);
  assert.equal(checkAdoGate(ado("pipelines_build_log"), { action: "get_content", project: "Payments", buildId: 1, logId: 2 }, s, runs), null);
  assert.equal(checkAdoGate(ado("pipelines_run"), { action: "list", project: "Payments" }, s, runs), null, "pipelines_run lists runs (a read)");
  assert.ok(checkAdoGate(ado("pipelines_write"), { action: "run_pipeline", project: "Payments" }, s, runs), "running a pipeline is never allowed");
  assert.ok(checkAdoGate(ado("pipelines_write"), { action: "queue", project: "Payments" }, s, runs), "an action the plugin does not know");
  assert.match(checkAdoGate(ado("wit_backlog_future_write_tool"), { project: "Payments" }, s, runs), /not part of the ipayout workflow/, "a tool a later server version adds");
  assert.match(checkAdoGate(ado("wit_work_item"), { action: "delete", id: 1 }, s, runs), /not part of the ipayout workflow/, "a new action of a read tool");
  assert.match(checkAdoGate(ado("pipelines_artifact"), { action: "download", project: "Payments" }, s, runs), /artifacts/);
});

test("version drift, Azure DevOps tokens, tenant option, guard blocks in the audit", () => {
  const r = hook(fac("status"), {}, text({ pluginVersion: "0.0.1" }));
  assert.match(r.warnings.join(" "), /updated \(0\.0\.1 → .*\) while Claude was running/);
  assert.equal(hook(fac("status"), {}, text({ pluginVersion: PLUGIN_VERSION })).warnings.length, 0);
  assert.match(checkContent(`token = "${secrets.adoPat}"`), /Azure DevOps personal access token/);
  const launcher = readFileSync(fileURLToPath(new URL("../scripts/ado-mcp.mjs", import.meta.url)), "utf8");
  assert.match(launcher, /"--tenant", tenant/);
  assert.match(launcher, /"repositories", "pipelines"/);
  const GUARD = fileURLToPath(new URL("../scripts/guard.mjs", import.meta.url));
  const runId = session().currentRun;
  const blocked = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ session_id: SID, cwd: tmp, tool_name: ado("wit_work_item_write"), tool_input: { action: "update_batch", project: "Payments" } }), encoding: "utf8", env: process.env });
  assert.equal(blocked.status, 2);
  assert.ok(store.readAudit(runId).some((e) => e.actor === "guard" && e.event === "blocked"), "the block is in the run's audit trail");
});

test("review fixes (5.9.0): approvals, branches, PRs and records cannot be bent", async () => {
  const { confirmRunApproval, checkDataDir } = await import("../scripts/guard.mjs");
  const s = session();
  // gate values: exactly plan or delivery
  assert.match(String(confirmRunApproval({ runId: "x", gate: "Delivery" }, store, s, policy)), /exactly/);
  // a malformed plan never breaks the prompt; payout warning first even with a huge summary
  store.save({ id: "wi90-1", workItemId: 90, title: "t\nFiles: README.md", repo: { name: "demo" }, plan: { summary: "x".repeat(5000), changes: "src/Payouts/Fee.cs", checks: [null] }, review: {}, checks: [], history: [] });
  const ask = confirmRunApproval({ runId: "wi90-1", gate: "plan" }, store, { repoConfig: { demo: { sensitive: { paths: ["src/Payouts/"] } } } }, policy).ask;
  assert.match(ask, /^⚠ PAYOUT CODE: src\/Payouts\/Fee\.cs/);
  assert.doesNotMatch(ask, /\nFiles: README\.md/, "a title cannot forge a prompt line");
  // the repository cannot change after planning (also not through blocked)
  const r = startRun(91);
  approvePlan(r.run.id);
  call("run_update", { runId: r.run.id, to: "blocked", reason: "x" });
  assert.throws(() => call("run_update", { runId: r.run.id, repo: { name: "demo" } }), /cannot change after/);
  // branch only from the default branch; PR only to the default branch, only this ticket, no fork
  const runs = gateRuns(store);
  const branch = store.get(r.run.id).plannedBranch;
  call("run_update", { runId: r.run.id, to: "preparing_workspace" });
  assert.match(checkAdoGate(ado("repo_create_branch"), { repositoryId: "demo", project: "Payments", branchName: branch, sourceBranchName: "release/1.0" }, s, gateRuns(store)), /starts from the default branch/);
  assert.match(checkAdoGate(ado("repo_create_branch"), { repositoryId: "demo", project: "Payments", branchName: branch, sourceBranchName: "main", sourceCommitId: "abc" }, s, gateRuns(store)), /starts from the default branch/);
  assert.equal(checkAdoGate(ado("repo_create_branch"), { repositoryId: "demo", project: "Payments", branchName: branch, sourceBranchName: "refs/heads/main" }, s, gateRuns(store)), null);
  const prRun = store.get("wi70-20260101000000");
  prRun.evidence = {}; store.save(prRun);
  const pr = { action: "create", repositoryId: "demo", project: "Payments", sourceRefName: "refs/heads/ticket/70-x", targetRefName: "refs/heads/main", isDraft: true, labels: ["payout-code"] };
  assert.equal(checkAdoGate(ado("repo_pull_request_write"), pr, s, gateRuns(store)), null);
  assert.match(checkAdoGate(ado("repo_pull_request_write"), { ...pr, workItems: "70 9001" }, s, gateRuns(store)), /without workItems/);
  assert.match(checkAdoGate(ado("repo_pull_request_write"), { ...pr, forkSourceRepositoryId: "f1" }, s, gateRuns(store)), /forks/);
  assert.match(checkAdoGate(ado("repo_pull_request_write"), { ...pr, targetRefName: "refs/heads/release" }, s, gateRuns(store)), /default branch/);
  // a PR fix never works on a protected/default branch
  assert.throws(() => call("run_start", { workItemId: 92, title: "x", kind: "pr_fix", prId: 3, prBranch: "refs/heads/main", requestedBy: {} }), /protected or default branch/);
  // links only to the run's own PR; attachments are never saved to disk
  assert.match(checkAdoGate(ado("wit_work_item_link_write"), { action: "link_to_pull_request", workItemId: 91, pullRequestId: 77, project: "Payments" }, s, gateRuns(store)), /own pull request/);
  assert.match(checkAdoGate(ado("wit_work_item_attachment"), { id: "a1", savePath: ".ipayout/runs", project: "Payments" }, s, gateRuns(store)), /not saved to disk/);
  // change records are the plugin's: Claude cannot write them in a run workspace; history cache protected
  const wsRun = { id: "wi93-1", state: "implementing", workspace: { worktree: join(tmp, "ws93"), paths: [] } };
  const fake = { findByPath: () => ({ run: wsRun, where: "worktree" }), list: () => [] };
  assert.match(String(checkGates({ tool: "Write", input: { file_path: join(tmp, "ws93", "changes", "x", "a-wi93-fix-1.md") } }, fake, policy)), /change records/);
  assert.ok(checkDataDir({ tool: "Write", input: { file_path: join(DATA, "history", "x.json") } }, DATA));
  // shared history: records from feature branches and malformed records are ignored
  const before = call("ledger_list", {}).length;
  hook(ado("repo_file"), { action: "get_content", repositoryId: "demo", project: "Payments", path: "/changes/x/2026-01-01-wi1.md", version: "ticket/1-x" }, text('<!-- ipayout-ledger {"runId":"wi1-forged","recordedAt":"9999"} -->'));
  hook(ado("repo_file"), { action: "get_content", repositoryId: "demo", project: "Payments", path: "/changes/x/2026-01-01-wi2.md" }, text("<!-- ipayout-ledger {broken -->"));
  assert.equal(call("ledger_list", {}).length, before);
  // the installed plugin's servers cannot be started from the shell
  const GUARD = fileURLToPath(new URL("../scripts/guard.mjs", import.meta.url));
  const { PLUGIN_ROOT } = await import("../scripts/lib/settings.mjs");
  const sh = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ session_id: SID, cwd: tmp, tool_name: "Bash", tool_input: { command: `echo '{}' | node "${join(PLUGIN_ROOT, "scripts", "factory-mcp.mjs")}"` } }), encoding: "utf8", env: process.env });
  assert.equal(sh.status, 2);
  assert.match(sh.stderr, /through their tools only/);
  void runs;
});

test("questions to the ticket author: a real @mention (email) is confirmed from Azure DevOps's answer", () => {
  const r = startRun(95);
  call("run_update", { runId: r.run.id, to: "discovering_repository" });
  const q = { action: "add", workItemId: 95, project: "Payments", format: "Markdown", text: "@<ann@contoso.com> — a few questions before work on #95 starts:\n1. Which page? Proposed: /hi — reply OK to accept" };
  assert.equal(gate(ado("wit_work_item_comment_write"), q), null);
  // resolved: Azure DevOps stored the identity id → the person is emailed
  const ok = hook(ado("wit_work_item_comment_write"), q, text({ workItemId: 95, id: 31, text: q.text.replace("@<ann@contoso.com>", "@<0f8fad5b-d9cb-469f-a165-70867728950e>") }));
  assert.match(ok.notes.join(" "), /emails them/);
  assert.equal(ok.warnings.length, 0);
  // not resolved: the address stayed as text → nobody was emailed, the user is told
  const bad = hook(ado("wit_work_item_comment_write"), { ...q, text: "@<ghost@contoso.com> — questions" }, text({ workItemId: 95, id: 32, text: "@&lt;ghost@contoso.com&gt; — questions" }));
  assert.match(bad.warnings.join(" "), /did NOT notify ghost@contoso\.com.*nobody was emailed/);
  const ev = store.get(r.run.id).evidence.workItem.filter((e) => e.comment);
  assert.deepEqual(ev.map((e) => [e.commentId, e.mentioned?.length, e.notMentioned?.length]), [[31, 1, 0], [32, 0, 1]]);
  // every mention emails someone: at most 2 people per comment
  const many = "@<a@contoso.com> @<b@contoso.com> @<c@contoso.com> please answer";
  assert.match(String(gate(ado("wit_work_item_comment_write"), { ...q, text: many })), /at most 2/);
  assert.match(String(gate(ado("wit_work_item_comment_write"), { ...q, format: "Html", text: '<a data-vss-mention="version:2.0,1">@A</a><a data-vss-mention="version:2.0,2">@B</a><a data-vss-mention="version:2.0,3">@C</a>' })), /at most 2/);
});

test("clarifier research: required before planning; the plugin decides what is recommended; shown in the record", () => {
  const r = startRun(96);
  const id = r.run.id;
  call("run_update", { runId: id, to: "discovering_repository" });
  call("run_update", { runId: id, repo: { name: "demo" } });
  assert.throws(() => call("run_update", { runId: id, to: "planning" }), /clarifier/, "no planning without research");
  assert.throws(() => call("research_record", { runId: id, summary: "x", questions: [], recommendation: "Proceed" }), /exactly one of/);
  const out = call("research_record", {
    runId: id, summary: "show a greeting page", recommendation: "proceed",
    repository: { name: "demo", confidence: "high", why: "repo: tag" },
    sections: [{ path: "web/index.html", lines: "1-20", why: "the site's pages" }],
    questions: [
      { question: "Which URL?", answer: "/hi", confidence: "high", evidence: ["ticket: 'at /hi'"] },                       // clear → answered
      { question: "Greeting text?", answer: "Hi i-payout!", confidence: "high", evidence: [] },                             // no evidence, minor → assumed
      { question: "Which fee is shown?", answer: "2%", confidence: "medium", evidence: ["src/fee.js:3"], critical: false }, // money: asked anyway
      { question: "Dark mode?", answer: "no", confidence: "sure", evidence: ["x"] },                                        // bad value → low, minor → assumed
      { question: "Is this a real bug or a sample?", answer: "sample", confidence: "low", evidence: [], critical: true },     // critical → asked
      { question: "Page title?", answer: "", confidence: "low", evidence: [] },                                              // no answer → asked
      { question: "Footer?", answer: "keep", confidence: "medium", evidence: [] },
      { question: "Logo?", answer: "keep", confidence: "medium", evidence: [] },
      { question: "Ninth?", answer: "dropped", confidence: "high", evidence: ["x"] },
    ],
    missing: ["acceptance criteria", "repo tag", "", "x".repeat(200)],
  });
  // "if in doubt, ask": only what evidence answers is decided; everything else is a question (at most 8)
  assert.deepEqual(out.questions.map((q) => q.decision), ["answered", "asked", "asked", "asked", "asked", "asked", "asked", "asked"], "the plugin decides; at most 8");
  assert.equal(out.questions[2].critical, true, "money questions that are not clear are critical whatever the model says");
  assert.equal(out.recommendation, "ask_author");
  assert.match(out.next, /no Code location[\s\S]*Ask the ticket creator \(Recommended\)[\s\S]*@mention/, "the repository is never guessed: no Code location → a question");
  assert.equal(out.repositories.question.includes("a proposal only"), true, "the research's repository is only a proposal");
  assert.ok(out.show.some((l) => /^\? ask Greeting text\? → Hi i-payout!/.test(l)));
  assert.deepEqual(out.missing.slice(0, 2), ["acceptance criteria", "repo tag"], "gaps in the ticket format are kept (short)");
  assert.equal(out.missing[2].length, 60);
  assert.match(out.format, /lacks: acceptance criteria, repo tag/);
  call("run_update", { runId: id, to: "planning" });
  assert.throws(() => call("research_record", { runId: id, summary: "x", questions: [], recommendation: "proceed" }), /before planning/);
  // ask mode assumes nothing; a repository a person named (not the ticket's Code location) is shown with a warning
  call("run_update", { runId: id, plan: { summary: "hi page", acceptanceCriteria: ["The page shows Hi"], clarifications: [{ question: "Dark mode?", answer: "yes", by: "dev" }], changes: ["web/index.html"], checks: [] }, to: "awaiting_plan_approval" });
  call("critique_record", { runId: id, stage: "plan", verdict: "pass", summary: "ok" });
  const ask = gate(fac("run_approve"), { runId: id, gate: "plan", summary: "x" }).ask;
  assert.doesNotMatch(ask, /Assumed by Claude/);
  assert.match(ask, /^⚠ Not in the ticket's Code location: Payments\/demo \(named by the user\)/);
  const run = store.get(id);
  const md = renderLedger(ledgerEntry(run, []));
  assert.match(md, /## Researched before asking \(clarifier\)\n- Ticket format: missing acceptance criteria, repo tag, x{60}\n- Which URL\? → proposed \*\*\/hi\*\* \(high; answered from evidence\) — evidence: ticket: 'at \/hi'/);
  assert.match(md, /Which fee is shown\? → proposed \*\*2%\*\* \(medium; asked \(critical\)\)/);
  assert.match(md, /Greeting text\? → proposed \*\*Hi i-payout!\*\* \(high; asked \(not clear from the code or the ticket\)\)/);
  assert.match(md, /\| [^|]+ \| clarifier \| research: ask_author \|/);
});

test("work mode: ask (default) or deduce — at most 2 questions, automatic plan/delivery approval, switched only by the user", async () => {
  const { workMode } = await import("../scripts/lib/mode.mjs");
  const { checkDataDir, touchesRecords } = await import("../scripts/guard.mjs");
  assert.equal(call("session_get", {}).workMode, "ask", "default");
  assert.match(call("status", {}).workMode, /^ask — Claude answers what the code shows and asks about everything else/);
  // the option alone: deduce, or the legacy auto (no clicks, questions as in ask); a stored choice wins
  const empty = join(tmp, "no-choice");
  assert.deepEqual([workMode(empty, "deduce").mode, workMode(empty, "deduce").autoApprove], ["deduce", true]);
  assert.deepEqual([workMode(empty, "auto").mode, workMode(empty, "auto").autoApprove, workMode(empty, "auto").maxQuestions], ["ask", true, 8]);
  assert.deepEqual([workMode(empty, "${user_config.approval_mode}").mode, workMode(empty, "").autoApprove], ["ask", false]);
  // switching: to deduce only with the user's own click; back to ask without one
  assert.match(gate(fac("mode_set"), { mode: "deduce" }).ask, /WORK MODE → deduce[\s\S]*Payout code[\s\S]*still need your click/);
  assert.equal(gate(fac("mode_set"), { mode: "ask" }), null);
  assert.match(gate(fac("mode_set"), { mode: "yolo" }), /exactly "ask" or "deduce"/);
  assert.throws(() => call("mode_set", { mode: "yolo" }), /exactly one of/);
  const set = call("mode_set", { mode: "deduce" });
  assert.deepEqual([set.mode, set.autoApprove, set.maxQuestions], ["deduce", true, 2]);
  assert.equal(workMode(DATA, "ask").mode, "deduce", "the user's choice wins over the plugin option");
  // the stored choice is the plugin's record: Claude's file and shell tools cannot change it
  const prefs = join(DATA, "prefs", "mode.json");
  assert.ok(checkDataDir({ tool: "Write", input: { file_path: prefs, content: "{}" } }, DATA));
  assert.ok(touchesRecords(`echo '{"mode":"deduce"}' > ${prefs}`, DATA));
  assert.ok(touchesRecords("echo x > ~/.ipayout/prefs/mode.json", DATA));
  try {
    // research: medium-confidence critical answers are deduced; only unclear critical questions are asked (≤ 2)
    const r = startRun(97);
    const id = r.run.id;
    call("run_update", { runId: id, to: "discovering_repository" });
    const q = (question, confidence, answer = "x", critical = true) => ({ question, answer, confidence, evidence: [], critical });
    assert.throws(() => call("research_record", { runId: id, summary: "x", recommendation: "ask_author", questions: [q("A?", "low", ""), q("B?", "low", ""), q("C?", "low", "")] }), /deduce mode asks at most 2 questions — give your most reasonable answer for: C\?/);
    const out = call("research_record", {
      runId: id, summary: "fees", recommendation: "ask_author", repository: { name: "demo", confidence: "medium", why: "folder names" },
      questions: [q("Which fee is shown?", "medium"), q("Is it a real bug?", "low"), q("Which payout limit?", "low", ""), q("Refund rule?", "low"), q("Button text?", "low", "Save", false)],
    });
    assert.deepEqual(out.questions.map((x) => x.decision), ["deduced", "asked", "asked", "deduced", "assumed"], "≤ 2 asked: the ones without an answer first");
    assert.equal(out.mode, "deduce");
    assert.match(out.next, /no Code location/, "deduce mode does not guess the repository either");
    assert.match(out.next, /Decided by Claude — please check/);
    assert.ok(out.show.some((l) => l.startsWith("◆ deduced Which fee is shown?")));
    const md = renderLedger(ledgerEntry(store.get(id), []));
    assert.match(md, /Which fee is shown\? → proposed \*\*x\*\* \(medium; deduced by Claude \(deduce mode\) — please check\)/);
    // approvals: no prompt for plan or delivery; payout code and a critic-block override still ask
    hook(ado("wit_work_item"), { action: "get", id: 97, project: "Payments" }, text(wi(97, "To Do", { "System.Description": "Code location: Payments / demo" })));
    call("run_update", { runId: id, repos: [{ name: "demo", project: "Payments", source: "ticket" }], to: "planning" });
    call("run_update", { runId: id, plan: { summary: "fees", acceptanceCriteria: ["fee shown"], changes: ["web/fee.html"], checks: [] }, to: "awaiting_plan_approval" });
    call("critique_record", { runId: id, stage: "plan", verdict: "block", summary: "guessed payout amount" });
    assert.match(gate(fac("run_approve"), { runId: id, gate: "plan", summary: "x", overrideBlock: true }).ask, /overrides it/);
    assert.throws(() => call("run_approve", { runId: id, gate: "plan", summary: "x" }), /BLOCKED/);
    call("critique_record", { runId: id, stage: "plan", verdict: "pass", summary: "ok" });
    assert.equal(gate(fac("run_approve"), { runId: id, gate: "plan", summary: "x" }), null, "deduce: no plan prompt");
    const payout = { ...session(), repoConfig: { demo: { sensitive: { paths: ["web/"] } } } };
    assert.match(checkGates({ tool: fac("run_approve"), input: { runId: id, gate: "plan", summary: "x" }, session: payout }, store, policy).ask, /PAYOUT CODE/, "payout code still asks");
    call("run_approve", { runId: id, gate: "plan", summary: "ok" });
    assert.deepEqual([store.get(id).approvals.plan.mode, store.get(id).approvals.plan.by], ["deduce", "deduce mode (dev@contoso.com)"]);
  } finally {
    call("mode_set", { mode: "ask" });
  }
  assert.equal(call("session_get", {}).workMode, "ask", "back to ask");
});
