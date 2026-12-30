// Tickets in one board project, code in other projects (6.0): the repository index built only from Azure DevOps'
// answers, the ticket's "Code location", Open-only start, moves only along the board, and one ticket changing two
// repositories in two projects — one plan click, one delivery click, one draft PR per repository, each linked to the
// ticket. Azure DevOps answers are fed through the real PostToolUse hook, exactly as Claude Code would.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmp = mkdtempSync(join(tmpdir(), "ipayout-projects-"));
const DATA = join(tmp, "data");
Object.assign(process.env, {
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  IPAYOUT_DATA_DIR: DATA, IPAYOUT_WORKSPACE: join(tmp, "ws"), IPAYOUT_ADO_ORG: "contoso",
});

const { TOOLS } = await import("../scripts/factory-mcp.mjs");
const { checkGates } = await import("../scripts/guard.mjs");
const { handlePostToolUse } = await import("../scripts/audit.mjs");
const { RunStore } = await import("../scripts/lib/runs.mjs");
const { loadConfig, loadSettings, boardPolicy } = await import("../scripts/lib/settings.mjs");
const { readSession } = await import("../scripts/lib/session.mjs");
const { parseCodeLocation, resolveCodeLocation } = await import("../scripts/lib/code-location.mjs");
const { readIndex, resolveRepo } = await import("../scripts/lib/repo-index.mjs");

const store = new RunStore(DATA);
const policy = loadConfig();
const SID = "projects-1";
const call = (name, args) => TOOLS[name].run(args);
const ado = (n) => `mcp__plugin_ipayout_ado__${n}`;
const fac = (n) => `mcp__plugin_ipayout_factory__${n}`;
const text = (o) => [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o) }];
const hook = (tool, input, response) => handlePostToolUse({ session_id: SID, tool_name: tool, tool_input: input, tool_response: response }, loadSettings());
const session = () => readSession(DATA, SID);
const gate = (tool, input, cwd) => checkGates({ tool, input, cwd, session: session() }, store, policy);

// the organization: tickets in "Board", code in "Payments" and "Core" — both have a repository named "api"
const P = { board: "11111111-1111-1111-1111-111111111111", pay: "22222222-2222-2222-2222-222222222222", core: "33333333-3333-3333-3333-333333333333" };
const R = { payApi: "aaaaaaaa-0000-0000-0000-000000000001", coreApi: "aaaaaaaa-0000-0000-0000-000000000002", web: "aaaaaaaa-0000-0000-0000-000000000003" };
const repoList = (rows) => text(rows.map(([id, name, size = 100]) => ({ id, name, isDisabled: false, isFork: false, webUrl: `https://dev.azure.com/contoso/x/_git/${name}`, size })));
const repoGet = (id, name, projectId, project) => text({ id, name, defaultBranch: "refs/heads/main", project: { id: projectId, name: project }, size: 100, remoteUrl: `https://contoso@dev.azure.com/contoso/${project}/_git/${name}` });
const ISSUE = { name: "Issue", states: [{ name: "Open", category: "Proposed" }, { name: "Development", category: "InProgress" }, { name: "Code Review", category: "InProgress" }, { name: "DEV Testing", category: "InProgress" }, { name: "QA Testing", category: "InProgress" }, { name: "Production Testing Done", category: "Completed" }] };
const TARGETS = (review) => ({ kind: "ipayout-board-targets", project: "Board", team: "Board Team", board: { id: "b", name: "Issues" },
  targets: { Issue: { incoming: { state: "Open", column: "Open" }, active: { state: "Development", column: "Development" }, review, done: { state: "Production Testing Done", column: "Production Testing Done" }, ...(review ? {} : { reviewCandidates: ["Code Review", "DEV Testing", "QA Testing"] }) } },
  ...(review ? {} : { reviewCandidates: ["Code Review", "DEV Testing", "QA Testing"] }) });
const ticket = (id, state, description) => text({ id, rev: 3, fields: { "System.TeamProject": "Board", "System.WorkItemType": "Issue", "System.State": state, "System.Title": `Fees page ${id}`, "System.CreatedBy": { uniqueName: "ann@contoso.com", displayName: "Ann" }, ...(description ? { "System.Description": description } : {}) } });
const importRepo = (run, files) => {
  const base = { repositoryId: run.repo.id, project: run.repo.project, version: run.plannedBranch, versionType: "Branch" };
  hook(ado("repo_file"), { ...base, action: "list_directory", path: "/", recursive: true }, text({ count: 2, items: Object.keys(files).map((p) => ({ path: p, gitObjectType: 3, commitId: "c0" })) }));
  for (const [p, c] of Object.entries(files)) hook(ado("repo_file"), { ...base, action: "get_content", path: p }, text(c));
};

test("Code location: parsed from HTML or Markdown, checked against the index — names repeat across projects", () => {
  assert.deepEqual(parseCodeLocation("<div><b>Code location</b></div><ul><li>Payments / api</li><li>Core/api — fee rules</li></ul><div><b>Acceptance criteria</b></div><ol><li>a / b</li></ol>").map((l) => [l.project, l.repo]), [["Payments", "api"], ["Core", "api"]]);
  assert.deepEqual(parseCodeLocation("## Code location\n- Payments / web\n\n## Notes\nsee a/b").map((l) => l.repo), ["web"]);
  assert.deepEqual(parseCodeLocation("Repository: Payments / web").map((l) => l.repo), ["web"]);
  assert.deepEqual(parseCodeLocation("## Goal\nfees in web/fees.html"), [], "a path elsewhere in the ticket is not a Code location");
  const repos = [{ id: R.payApi, name: "api", project: "Payments" }, { id: R.coreApi, name: "api", project: "Core" }];
  const lines = resolveCodeLocation([{ project: null, repo: "api", raw: "api" }, { project: "Core", repo: "api", raw: "Core / api" }, { project: "Core", repo: "nope", raw: "Core / nope" }], repos);
  assert.deepEqual(lines.map((l) => l.status), ["ambiguous", "resolved", "unknown"]);
  assert.deepEqual(lines[0].candidates, ["Payments/api", "Core/api"]);
  assert.ok(resolveRepo(repos, "api").ambiguous, "a bare name in two projects is never picked");
  assert.equal(resolveRepo(repos, R.coreApi).repo.project, "Core");
});

test("index: projects and repositories only from Azure DevOps' answers; the guard reads code in any indexed project", () => {
  call("session_set", { org: "contoso", project: "Board", user: { name: "Dev", email: "dev@contoso.com" } });
  hook(fac("session_set"), { org: "contoso", project: "Board", user: { name: "Dev", email: "dev@contoso.com" } }, text({}));
  assert.match(gate(ado("repo_file"), { action: "get_content", repositoryId: "api", project: "Payments", path: "/README.md" }), /project "Payments" is not in your repository index/, "nothing is known before the index");
  hook(ado("core_list_projects"), {}, text([{ id: P.board, name: "Board", state: "wellFormed" }, { id: P.pay, name: "Payments", state: "wellFormed" }, { id: P.core, name: "Core", state: "wellFormed" }]));
  hook(ado("repo_repository"), { action: "list", project: "Payments" }, repoList([[R.payApi, "api"], [R.web, "web"]]));
  hook(ado("repo_repository"), { action: "list", project: "Core" }, repoList([[R.coreApi, "api"]]));
  const idx = readIndex(DATA, "contoso");
  assert.equal(Object.keys(idx.projects).length, 3);
  assert.deepEqual(Object.values(idx.repos).map((r) => `${r.project}/${r.name}`).sort(), ["Core/api", "Payments/api", "Payments/web"]);
  // Claude's text never adds a repository: a list for a project the index does not know is still recorded by name only
  assert.equal(gate(ado("repo_file"), { action: "get_content", repositoryId: "api", project: "Core", path: "/README.md" }), null, "reading code in another project is fine");
  assert.match(gate(ado("repo_file"), { action: "get_content", repositoryId: "api", path: "/README.md" }), /pass project together with the repository name "api"/, "a name alone is never enough");
  assert.equal(gate(ado("repo_file"), { action: "get_content", repositoryId: R.coreApi, path: "/README.md" }), null, "an id is exact");
  assert.match(gate(ado("wit_work_item"), { action: "get", id: 5, project: "Payments" }), /only in the board project "Board"/, "tickets only from the board project");
  // summaries: only for indexed repositories, no secrets
  const sum = call("index_summaries", { entries: [{ id: R.payApi, summary: "Payments API (.NET): fees, payouts" }, { id: "nope", summary: "x" }, { id: R.web, summary: "password: hunter2" }] });
  assert.equal(sum.recorded, 1);
  assert.equal(sum.skipped.length, 2);
  const table = call("index_get", {}).repositories;
  assert.equal(table.find((r) => r.id === R.payApi).about, "Payments API (.NET): fees, payouts");
  assert.ok(call("index_status", {}).withoutSummaryCount >= 1, "missing summaries are reported");
  // default branches come from repo_repository get
  hook(ado("repo_repository"), { action: "get", repositoryNameOrId: R.payApi, project: "Payments" }, repoGet(R.payApi, "api", P.pay, "Payments"));
  hook(ado("repo_repository"), { action: "get", repositoryNameOrId: R.coreApi, project: "Core" }, repoGet(R.coreApi, "api", P.core, "Core"));
  assert.equal(readIndex(DATA, "contoso").repos[R.coreApi].defaultBranch, "refs/heads/main");
});

test("board: the PR column is asked once (never guessed); a run starts only from Open; moves only Open → work → PR", () => {
  hook(ado("wit_work_item"), { action: "get_type", project: "Board", workItemType: "Issue" }, text(ISSUE));
  hook(ado("work_board_columns"), { action: "targets", project: "Board", team: "Board Team", board: "Issues" }, text(TARGETS(null)));
  assert.deepEqual(session().boardTargets.reviewCandidates, ["Code Review", "DEV Testing", "QA Testing"]);
  assert.match(gate(fac("board_choice_set"), { column: "Production" }), /not one of the board's columns/);
  assert.match(gate(fac("board_choice_set"), { column: "DEV Testing" }).ask, /PR COLUMN for Board[\s\S]*"DEV Testing"[\s\S]*never further/);
  call("board_choice_set", { column: "DEV Testing" });
  assert.equal(boardPolicy(loadSettings(), "Board").board.columns.review, "DEV Testing", "the choice is used for this board project");
  hook(ado("work_board_columns"), { action: "targets", project: "Board", team: "Board Team", board: "Issues" }, text(TARGETS({ state: "DEV Testing", column: "DEV Testing" })));
  // Open only
  assert.match(gate(fac("run_start"), { workItemId: 300, title: "x", requestedBy: {} }), /read #300 from Board first/);
  hook(ado("wit_work_item"), { action: "get", id: 300, project: "Board" }, ticket(300, "QA Testing"));
  assert.match(gate(fac("run_start"), { workItemId: 300, title: "x", requestedBy: {} }), /takes tickets only from "Open"/);
  hook(ado("wit_work_item"), { action: "get", id: 301, project: "Board" }, ticket(301, "Open"));
  assert.equal(gate(fac("run_start"), { workItemId: 301, title: "x", requestedBy: {} }), null);
});

test("one ticket, two repositories in two projects: one plan click, parts, one delivery click, a linked draft PR each", () => {
  const DESC = "<div><b>Goal</b></div><div>Show fees.</div><div><b>Code location</b></div><ul><li>Payments / api</li><li>Core / api</li></ul>";
  hook(ado("wit_work_item"), { action: "get", id: 310, project: "Board" }, ticket(310, "Open", DESC));
  const { run } = call("run_start", { workItemId: 310, title: "Fees page 310", requestedBy: { name: "Ann", email: "ann@contoso.com" }, previousAssignee: "" });
  const id = run.id;
  hook(fac("run_start"), {}, text({ run: { id } }));
  hook(ado("wit_work_item"), { action: "get", id: 310, project: "Board" }, ticket(310, "Open", DESC));
  assert.deepEqual(store.get(id).evidence.ticket.codeLocation.map((l) => `${l.project}/${l.repo}:${l.status}`), ["Payments/api:resolved", "Core/api:resolved"]);
  hook(ado("wit_work_item_write"), { action: "update", id: 310, project: "Board" }, ticket(310, "Open")); // the claim
  call("run_update", { runId: id, to: "discovering_repository" });
  const research = call("research_record", { runId: id, summary: "fees in both APIs", questions: [], recommendation: "proceed" });
  assert.match(research.next, /Code location: Payments\/api, Core\/api/, "settled by the ticket, not by Claude");
  assert.throws(() => call("run_update", { runId: id, repos: [{ id: R.web, source: "ticket" }] }), /not in the ticket's Code location/);
  call("run_update", { runId: id, repos: [{ id: R.payApi, source: "ticket" }, { id: R.coreApi, source: "ticket" }], to: "planning" });
  const plan = { summary: "fees in both", acceptanceCriteria: ["fee shown"], changes: ["Payments/api: fees.txt", "Core/api: fees.txt"], checks: [{ name: "ok", run: `node -e "process.exit(0)"` }] };
  assert.throws(() => call("run_update", { runId: id, plan }), /plan.parts needs exactly one entry/);
  call("run_update", { runId: id, plan: { ...plan, parts: [{ repoId: R.payApi, summary: "pay", changes: ["fees.txt"] }, { repoId: R.coreApi, summary: "core", changes: ["fees.txt"] }] }, to: "awaiting_plan_approval" });
  call("critique_record", { runId: id, stage: "plan", verdict: "pass", summary: "ok" });
  assert.match(gate(fac("run_approve"), { runId: id, gate: "plan", summary: "x" }).ask, /PLAN for #310 Fees page 310 — 2 repositories Payments\/api, Core\/api/);
  const ap = call("run_approve", { runId: id, gate: "plan", summary: "ok" });
  assert.equal(ap.state, "awaiting_parts");
  assert.equal(ap.parts.length, 2);
  const parts = store.partsOf(id);
  assert.deepEqual(parts.map((p) => p.plannedBranch), [parts[0].plannedBranch, parts[0].plannedBranch], "the same branch name in each repository");
  // the ticket: Open → Development now (only the parent moves it)
  const test = { op: "test", path: "/fields/System.State", value: "Open" };
  const move = (to) => ({ action: "update", id: 310, project: "Board", updates: [test, { op: "add", path: "/fields/System.State", value: to }] });
  assert.equal(gate(ado("wit_work_item_write"), move("Development")), null);
  assert.match(gate(ado("wit_work_item_write"), move("QA Testing")), /moved by people/, "never a later column");
  assert.match(gate(ado("wit_work_item_write"), move("DEV Testing")), /every pull request/, "the PR column only with all PRs");
  hook(ado("wit_work_item_write"), { action: "update", id: 310, project: "Board" }, ticket(310, "Development"));
  assert.match(gate(fac("run_approve"), { runId: parts[0].id, gate: "delivery", summary: "x" }), /approve on the ticket's run/, "one approval for all repositories");
  // each part: branch in its own repository (same name, other repository → no mix-up), import, checks, review
  for (const p of parts) {
    assert.match(gate(ado("repo_create_branch"), { repositoryId: "api", project: "Elsewhere", branchName: p.plannedBranch, sourceBranchName: "main" }), /not in your repository index/);
    assert.equal(gate(ado("repo_create_branch"), { repositoryId: p.repo.id, project: p.repo.project, branchName: p.plannedBranch, sourceBranchName: "main" }), null);
    hook(ado("repo_create_branch"), { repositoryId: p.repo.id, project: p.repo.project, branchName: p.plannedBranch }, text([{ success: true }]));
    assert.ok(store.get(p.id).evidence.branch.ok);
    const prep = call("workspace_prepare", { runId: p.id });
    importRepo(store.get(p.id), { "/fees.txt": `${p.repo.project} v1\n`, "/.ipayout.json": "{}\n" });
    call("workspace_ready", { runId: p.id });
    writeFileSync(join(prep.editHere, "fees.txt"), `${p.repo.project} v2\n`);
    assert.equal(call("run_checks", { runId: p.id }).state, "reviewing");
    call("review_record", { runId: p.id, decision: "approved", summary: "ok" });
    call("git_commit", { runId: p.id, message: "fees" });
  }
  assert.deepEqual(parts.map((p) => readFileSyncSafe(store.get(p.id).workspace.worktree, "fees.txt")), ["Payments v2\n", "Core v2\n"], "each part imported only its own repository's files");
  // one critique + one approval over every part
  assert.throws(() => call("critique_record", { runId: parts[0].id, stage: "delivery", verdict: "pass", summary: "x" }), /on the ticket's run/);
  call("critique_record", { runId: id, stage: "delivery", verdict: "pass", summary: "both fine" });
  const ask = gate(fac("run_approve"), { runId: id, gate: "delivery", summary: "x" }).ask;
  assert.match(ask, /open a draft PR in each of 2 repositories[\s\S]*\[Payments\/api\] Files: fees\.txt[\s\S]*\[Core\/api\] Files: fees\.txt[\s\S]*branch policy/);
  const dap = call("run_approve", { runId: id, gate: "delivery", summary: "ship" });
  assert.equal(dap.parts.length, 2);
  // each part: deliver, PR, link — the PR create without workItems; the link names both projects
  let n = 50;
  for (const p0 of parts) {
    const files = call("delivery_files", { runId: p0.id });
    assert.match(files.how, new RegExp(`repositoryId: "${p0.repo.id}", project: "${p0.repo.project}"`));
    for (const f of files.files) {
      const input = { action: f.action, repositoryId: p0.repo.id, project: p0.repo.project, branchName: p0.plannedBranch, path: f.path, content: "@ipayout:file" };
      assert.equal(gate(ado("repo_file_write"), input), null);
      const content = readFileSyncSafe(store.get(p0.id).workspace.worktree, f.path.slice(1));
      hook(ado("repo_file_write"), { ...input, content }, text({}));
    }
    const ver = call("delivery_verify", { runId: p0.id });
    assert.match(ver.next.join(" "), new RegExp(`pullRequestProjectId: "${p0.repo.projectId}"`));
    const pr = { action: "create", repositoryId: p0.repo.id, project: p0.repo.project, sourceRefName: `refs/heads/${p0.plannedBranch}`, targetRefName: "refs/heads/main", isDraft: true };
    assert.equal(gate(ado("repo_pull_request_write"), pr), null);
    hook(ado("repo_pull_request_write"), pr, text({ pullRequestId: ++n, isDraft: true, status: "active" }));
    const p = store.get(p0.id);
    assert.equal(p.evidence.pr.id, n, "the PR belongs to the part of that repository only");
    assert.match(p.evidence.pr.url, new RegExp(`/${p0.repo.project}/_git/api/pullrequest/${n}$`), "the PR lives in the code's project");
    const link = { action: "link_to_pull_request", workItemId: 310, pullRequestId: n, repositoryId: p0.repo.id, projectId: P.board, pullRequestProjectId: p0.repo.projectId };
    assert.match(gate(ado("wit_work_item_link_write"), { ...link, projectId: P.pay }), /board project's id/);
    assert.match(gate(ado("wit_work_item_link_write"), { ...link, pullRequestProjectId: P.board }), /where the pull request lives/);
    assert.equal(gate(ado("wit_work_item_link_write"), link), null);
    assert.throws(() => call("run_update", { runId: p0.id, to: "completed" }), /linked to the ticket/);
    hook(ado("wit_work_item_link_write"), link, text({ workItemId: 310, pullRequestId: n, success: true }));
    assert.equal(call("run_update", { runId: p0.id, to: "completed" }).state, "completed");
    if (p0 === parts[0]) {
      assert.throws(() => call("run_update", { runId: id, to: "updating_work_item" }), /done: 1\/2/, "the ticket waits for every repository");
      assert.match(gate(ado("wit_work_item_write"), { ...move("DEV Testing"), updates: [{ ...test, value: "Development" }, move("DEV Testing").updates[1]] }), /every pull request/);
    }
  }
  call("run_update", { runId: id, to: "updating_work_item" });
  const toPr = { action: "update", id: 310, project: "Board", updates: [{ op: "test", path: "/fields/System.State", value: "Development" }, { op: "add", path: "/fields/System.State", value: "DEV Testing" }] };
  assert.equal(gate(ado("wit_work_item_write"), toPr), null, "every PR open and linked → the PR column (DEV Testing)");
  hook(ado("wit_work_item_write"), { action: "update", id: 310, project: "Board" }, ticket(310, "DEV Testing"));
  call("run_update", { runId: id, to: "completed" });
  const got = call("run_get", { runId: id });
  assert.deepEqual(got.parts.map((x) => [x.repository, x.state, x.linked]), [["Payments/api", "completed", true], ["Core/api", "completed", true]], "the ticket run lists its parts (run ids for the critic)");
  assert.equal(call("run_get", { runId: got.parts[0].runId }).parentRunId, id);
  const rep = got.report;
  assert.match(rep, /part 1 Payments\/api: completed — PR !51 \(linked\)[\s\S]*part 2 Core\/api: completed — PR !52 \(linked\)/);
  const audit = call("audit_export", { runId: id });
  assert.ok(audit.bytes > 0);
});

function readFileSyncSafe(dir, rel) {
  return require_("node:fs").readFileSync(join(dir, rel), "utf8");
}
import { createRequire } from "node:module";
const require_ = createRequire(import.meta.url);

test("a PR create whose answer was lost: listing the pull requests records it, a second create is refused", () => {
  const branch = "ticket/320-lost-answer";
  store.save({ id: "wi320-20260101000000", kind: "ticket", workItemId: 320, title: "lost", org: "contoso", project: "Board", state: "creating_pull_request",
    repo: { id: R.web, name: "web", project: "Payments", defaultBranch: "refs/heads/main" }, repos: [], plan: { changes: [] }, approvals: {}, checks: [], review: { cycles: 0, findings: [] }, history: [],
    workspace: { worktree: join(tmp, "nowhere"), branch, repo: "web" }, plannedBranch: branch, evidence: { workItem: [], prComments: [] } });
  hook(ado("repo_pull_request_write"), { action: "create", repositoryId: R.web, project: "Payments", sourceRefName: `refs/heads/${branch}` }, [{ type: "text", text: "Error with pull request write operation: Request timeout" }]);
  assert.ok(!store.get("wi320-20260101000000").evidence.pr?.id, "a failed create records no PR");
  hook(ado("repo_pull_request"), { action: "list", repositoryId: R.web, project: "Payments" }, text([{ pullRequestId: 77, status: "active", isDraft: true, sourceRefName: `refs/heads/${branch}`, repository: { name: "web" } }, { pullRequestId: 78, status: "active", sourceRefName: "refs/heads/other" }]));
  const ev = store.get("wi320-20260101000000").evidence.pr;
  assert.deepEqual([ev.id, ev.recovered], [77, true]);
  assert.match(gate(ado("repo_pull_request_write"), { action: "create", repositoryId: R.web, project: "Payments", sourceRefName: `refs/heads/${branch}`, targetRefName: "refs/heads/main", isDraft: true }), /already opened PR !77/);
  store.save({ ...store.get("wi320-20260101000000"), state: "cancelled" });
});
