// Reading Azure DevOps in the user's own signed-in browser (Claude browser extension in Chrome, Edge, …):
// the plugin's read script (run here against a simulated browser), the hook that accepts only answers of exactly that
// script, the index and board targets recorded from them, and the guard that keeps Claude read-only in Azure DevOps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const tmp = mkdtempSync(join(tmpdir(), "ipayout-browser-"));
const DATA = join(tmp, "data");
Object.assign(process.env, { IPAYOUT_DATA_DIR: DATA, IPAYOUT_WORKSPACE: join(tmp, "ws"), IPAYOUT_ADO_ORG: "contoso" });

const B = await import("../scripts/lib/browser.mjs");
const G = await import("../scripts/lib/guidance.mjs");
const { handlePostToolUse } = await import("../scripts/audit.mjs");
const { loadSettings } = await import("../scripts/lib/settings.mjs");
const { readIndex } = await import("../scripts/lib/repo-index.mjs");
const { readSession, writeSession } = await import("../scripts/lib/session.mjs");
const { TOOLS, __setSession } = await import("../scripts/factory-mcp.mjs");

const GUARD = fileURLToPath(new URL("../scripts/guard.mjs", import.meta.url));
const ORG = "contoso";
const JS = `${B.BROWSER}javascript_tool`;
const settings = () => loadSettings();
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const R = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;

// ------------------------------------------------------------------ a simulated browser tab on dev.azure.com
function browser(routes, origin = "https://dev.azure.com") {
  const calls = [];
  class XMLHttpRequest {
    open(method, url, async) { this.method = method; this.url = url; this.async = async; this.headers = {}; }
    setRequestHeader(k, v) { this.headers[k.toLowerCase()] = v; }
    getResponseHeader(k) { return (this.resHeaders || {})[k.toLowerCase()] ?? null; }
    send(body) {
      assert.equal(this.async, false, "synchronous requests only");
      assert.equal(this.headers["x-tfs-fedauthredirect"], "Suppress");
      calls.push({ method: this.method, url: this.url, body });
      const hit = routes.find(([re]) => re.test(`${this.method} ${this.url}`));
      const [status, json, headers] = hit ? hit[1]({ method: this.method, url: this.url, body: body && JSON.parse(body) }) : [404, { message: "not found" }];
      this.status = status;
      this.responseText = typeof json === "string" ? json : JSON.stringify(json);
      this.resHeaders = headers || {};
    }
  }
  const run = (code) => vm.runInNewContext(code, { XMLHttpRequest, location: { origin }, JSON, String, Object, Array, encodeURIComponent });
  return { run, calls };
}
const runRead = (params, routes, origin) => {
  const b = browser(routes, origin);
  return { answer: JSON.parse(b.run(B.browserScript(params))), calls: b.calls };
};

// ------------------------------------------------------------------ the script
test("the read script is fixed: only the exact generated code counts, whatever its parameters", () => {
  const p = { v: 1, kind: "projects", org: ORG };
  const code = B.browserScript(p);
  assert.deepEqual(B.scriptParams(code), p);
  assert.deepEqual(B.scriptParams(`\n${code.replace(/\n/g, "\r\n")}\n`), p, "line endings and surrounding blanks do not matter");
  assert.equal(B.scriptParams(code.replace('x.open(method, url, false);', 'x.open("PATCH", url, false);')), null, "a changed body is not the plugin's script");
  assert.equal(B.scriptParams(`${code};fetch("/x",{method:"DELETE"})`), null, "nothing may be appended");
  assert.equal(B.scriptParams(code.replace('"kind":"projects"', '"kind":"delete"')), null, "unknown kinds are not accepted");
  assert.equal(B.scriptParams("document.title"), null);
});

test("me: who is signed in to Azure DevOps in the browser", () => {
  const { answer, calls } = runRead({ v: 1, kind: "me", org: ORG }, [
    [/GET https:\/\/dev\.azure\.com\/contoso\/_apis\/connectionData/, () => [200, { authenticatedUser: { id: "u1", providerDisplayName: "Dana Dev", properties: { Account: { $value: "dana@contoso.com" } } } }]],
  ]);
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.data, { id: "u1", name: "Dana Dev", email: "dana@contoso.com" });
  assert.equal(calls.length, 1);
  const anon = runRead({ v: 1, kind: "me", org: ORG }, [[/connectionData/, () => [200, { authenticatedUser: { providerDisplayName: "Anonymous", properties: {} } }]]]).answer;
  assert.equal(anon.ok, false);
  assert.equal(anon.error, "signed-out");
});

test("projects: every page (continuation token)", () => {
  const { answer, calls } = runRead({ v: 1, kind: "projects", org: ORG }, [
    [/projects\?\$top=500&api-version=7\.1$/, () => [200, { value: [{ id: P1, name: "Payments" }] }, { "x-ms-continuationtoken": "t2" }]],
    [/continuationToken=t2/, () => [200, { value: [{ id: P2, name: "Platform" }] }]],
  ]);
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.data.map((p) => p.name), ["Payments", "Platform"]);
  assert.equal(calls.length, 2);
});

test("the script refuses to run outside Azure DevOps and reports a signed-out browser", () => {
  const off = runRead({ v: 1, kind: "projects", org: ORG }, [], "https://evil.example").answer;
  assert.equal(off.ok, false);
  assert.equal(off.error, "not-azure-devops");
  const out = runRead({ v: 1, kind: "projects", org: ORG }, [[/projects/, () => [203, "<html>sign in</html>"]]]).answer;
  assert.equal(out.error, "signed-out");
  assert.equal(G.classifyAnswer(out, { org: ORG }).code, "browser-signin-needed");
  const html = runRead({ v: 1, kind: "projects", org: ORG }, [[/projects/, () => [200, "<html>sign in</html>"]]]).answer;
  assert.equal(html.error, "signed-out");
});

test("board: default team, the requirement backlog's board, columns and the states of each type", () => {
  const { answer } = runRead({ v: 1, kind: "board", org: ORG, project: "Payments" }, [
    [/_apis\/projects\/Payments\?/, () => [200, { defaultTeam: { name: "Payments Team" } }]],
    [/Payments%20Team\/_apis\/work\/boards\?/, () => [200, { value: [{ id: "b1", name: "Epics" }, { id: "b2", name: "Issues" }] }]],
    [/backlogconfiguration/, () => [200, { requirementBacklog: { name: "Issues" } }]],
    [/boards\/b2\/columns/, () => [200, { value: [
      { id: "c1", name: "To Do", columnType: "incoming", stateMappings: { Issue: "To Do" } },
      { id: "c2", name: "Doing", columnType: "inProgress", stateMappings: { Issue: "Doing" } },
      { id: "c3", name: "Done", columnType: "outgoing", stateMappings: { Issue: "Done" } },
    ] }]],
    [/workitemtypes\/Issue\/states/, () => [200, { value: [{ name: "To Do", category: "Proposed" }, { name: "Doing", category: "InProgress" }, { name: "Done", category: "Completed" }] }]],
  ]);
  assert.equal(answer.ok, true);
  assert.equal(answer.data.team, "Payments Team");
  assert.deepEqual(answer.data.board, { id: "b2", name: "Issues" });
  assert.equal(answer.data.columns.length, 3);
  assert.deepEqual(answer.data.statesByType.Issue.map((s) => s.category), ["Proposed", "InProgress", "Completed"]);
});

test("items: open tickets of the eligible types (WIQL built by the plugin), text only on request", () => {
  let wiql = null;
  const routes = [
    [/workitemtypes\/Issue\/states/, () => [200, { value: [{ name: "To Do", category: "Proposed" }, { name: "Done", category: "Completed" }, { name: "Removed", category: "Removed" }] }]],
    [/workitemtypes\/Bug\/states/, () => [404, { message: "no such type" }]],
    [/POST .*\/Payments\/_apis\/wit\/wiql\?\$top=200/, ({ body }) => { wiql = body.query; return [200, { workItems: [{ id: 7 }, { id: 9 }] }]; }],
    [/GET .*_apis\/wit\/workitems\?ids=7,9&fields=[^&]*AcceptanceCriteria/, () => [400, { message: "TF51535: Cannot find field Microsoft.VSTS.Common.AcceptanceCriteria" }]],
    [/GET .*_apis\/wit\/workitems\?ids=7,9/, () => [200, { value: [
      { id: 7, rev: 3, fields: { "System.WorkItemType": "Issue", "System.Title": "Fix fee rounding", "System.State": "To Do", "System.AssignedTo": { displayName: "Dana", uniqueName: "dana@contoso.com" }, "System.TeamProject": "Payments", "System.Description": "<p>Round <b>half</b> up&nbsp;now</p>" } },
      { id: 9, rev: 1, fields: { "System.WorkItemType": "Issue", "System.Title": "Retry webhook", "System.State": "To Do", "System.TeamProject": "Payments" } },
    ] }]],
  ];
  const list = runRead({ v: 1, kind: "items", org: ORG, project: "Payments", types: ["Issue", "Bug"], top: 200 }, routes).answer;
  assert.equal(list.ok, true);
  assert.equal(list.data.count, 2);
  assert.match(wiql, /\[System\.WorkItemType\] IN \('Issue'\)/);
  assert.match(wiql, /NOT IN \('Done', 'Removed'\)/);
  assert.deepEqual(list.data.items[0].assignedTo, { name: "Dana", email: "dana@contoso.com" });
  assert.equal(list.data.items[0].text, undefined);
  const details = runRead({ v: 1, kind: "items", org: ORG, project: "Payments", types: ["Issue"], top: 200, ids: [7, 9] }, routes).answer;
  assert.equal(details.ok, true, "a 400 for an optional field falls back to the System fields");
  assert.equal(details.data.items[0].text, "Round half up now");
});

test("repositories (one page of all) and readme (missing README is fine)", () => {
  const repos = Array.from({ length: 5 }, (_, i) => ({ id: R(i), name: `r${i}`, project: { id: P1, name: "Payments" }, defaultBranch: i === 4 ? undefined : "refs/heads/main" }));
  const page = runRead({ v: 1, kind: "repositories", org: ORG, skip: 0, top: 3 }, [[/git\/repositories\?/, () => [200, { value: repos }]]]).answer;
  assert.equal(page.data.total, 5);
  assert.equal(page.data.repositories.length, 3);
  const rd = runRead({ v: 1, kind: "readme", org: ORG, repositoryId: R(1) }, [
    [/scopePath=\/&recursionLevel=OneLevel/, () => [200, { value: [{ path: "/", isFolder: true }, { path: "/src", isFolder: true }, { path: "/package.json" }] }]],
  ]).answer;
  assert.equal(rd.ok, true);
  assert.deepEqual(rd.data.entries, ["/src/", "/package.json"]);
  assert.equal(rd.data.readme, null);
});

test("answers are found however the extension wraps the returned text", () => {
  const a = { ipayout: "browser-read", v: 1, kind: "me", org: ORG, params: { v: 1, kind: "me", org: ORG }, ok: true, data: {} };
  const s = JSON.stringify(a);
  assert.equal(B.browserAnswers({ content: [{ type: "text", text: s }] }).length, 1);
  assert.equal(B.browserAnswers({ content: [{ type: "text", text: JSON.stringify(s) }] }).length, 1, "quoted string");
  assert.equal(B.browserAnswers([{ type: "text", text: `Result: ${s}\n` }]).length, 1, "text around it");
  assert.equal(B.browserAnswers("nothing here").length, 0);
});

// ------------------------------------------------------------------ the guard (read-only in Azure DevOps)
test("guard: in the organization's tabs only the plugin's read scripts run — no clicks, typing or own JavaScript", () => {
  const tabs = { tabs: { 5: "https://dev.azure.com/contoso/Payments/_boards", 6: "https://intranet.example/x" }, last: "5" };
  const code = B.browserScript({ v: 1, kind: "projects", org: ORG });
  const check = (tool, input) => B.checkBrowser({ tool: `${B.BROWSER}${tool}`, input, org: ORG, tabs });
  assert.equal(check("javascript_tool", { action: "javascript_exec", text: code, tabId: 5 }), null);
  assert.match(check("javascript_tool", { action: "javascript_exec", text: "document.querySelector('button').click()", tabId: 5 }), /only the plugin's own read scripts/);
  assert.match(check("javascript_tool", { action: "javascript_exec", text: "fetch('https://dev.azure.com/contoso/_apis/wit/workitems/7',{method:'PATCH'})", tabId: 6 }), /read scripts/, "code naming the organization, from any tab");
  assert.equal(check("javascript_tool", { action: "javascript_exec", text: "document.title", tabId: 6 }), null, "other sites are not affected");
  assert.match(check("computer", { action: "left_click", coordinate: [10, 10], tabId: 5 }), /does not click/);
  assert.match(check("computer", { action: "type", text: "Done" }), /does not click/, "no tabId → the last tab");
  assert.equal(check("computer", { action: "screenshot", tabId: 5 }), null);
  assert.equal(check("computer", { action: "left_click", coordinate: [1, 1], tabId: 6 }), null);
  assert.match(check("form_input", { ref: "ref_1", value: "x", tabId: 5 }), /does not click/);
  assert.equal(check("get_page_text", { tabId: 5 }), null);
  assert.equal(check("navigate", { url: "https://dev.azure.com/contoso", tabId: 7 }), null);
  assert.match(check("navigate", { url: "javascript:alert(1)", tabId: 5 }), /javascript: links/);
  assert.match(check("browser_batch", { actions: [{ tool: "navigate", input: { url: "https://dev.azure.com/contoso" } }, { tool: "computer", input: { action: "left_click", tabId: 5 } }] }), /does not click/);
  assert.match(check("browser_batch", { steps: "do things on dev.azure.com/contoso" }), /could not be checked/);
  const other = B.checkBrowser({ tool: JS, input: { text: "document.querySelector('button').click()", tabId: 1 }, org: ORG, tabs: { tabs: { 1: "https://dev.azure.com/fabrikam/x" } } });
  assert.equal(other, null, "another organization is not this plugin's business");
  assert.equal(B.checkBrowser({ tool: JS, input: { text: B.browserScript({ v: 1, kind: "projects", org: "fabrikam" }) }, org: ORG }).includes("fabrikam"), true);
  assert.equal(B.isOrgUrl("https://contoso.visualstudio.com/Payments", ORG), true);
  assert.equal(B.isOrgUrl("https://dev.azure.com/contosoX", ORG), false);
});

test("guard hook: allows the plugin's read without a prompt, blocks a click in Azure DevOps (exit 2)", () => {
  const sid = "guard-browser";
  const env = { ...process.env, IPAYOUT_DATA_DIR: DATA, IPAYOUT_ADO_ORG: ORG };
  const hook = (script, payload) => spawnSync("node", [script], { input: JSON.stringify({ session_id: sid, cwd: tmp, ...payload }), encoding: "utf8", env });
  const AUDIT = fileURLToPath(new URL("../scripts/audit.mjs", import.meta.url));
  // the tab is remembered from the navigate call
  assert.equal(hook(AUDIT, { hook_event_name: "PostToolUse", tool_name: `${B.BROWSER}navigate`, tool_input: { url: "https://dev.azure.com/contoso", tabId: 42 }, tool_response: { content: [{ type: "text", text: "ok" }] } }).status, 0);
  const read = hook(GUARD, { hook_event_name: "PreToolUse", tool_name: JS, tool_input: { action: "javascript_exec", text: B.browserScript({ v: 1, kind: "me", org: ORG }), tabId: 42 } });
  assert.equal(read.status, 0);
  assert.equal(JSON.parse(read.stdout).hookSpecificOutput.permissionDecision, "allow");
  const click = hook(GUARD, { hook_event_name: "PreToolUse", tool_name: `${B.BROWSER}computer`, tool_input: { action: "left_click", coordinate: [5, 5], tabId: 42 } });
  assert.equal(click.status, 2);
  assert.match(click.stderr, /does not click/);
  const shot = hook(GUARD, { hook_event_name: "PreToolUse", tool_name: `${B.BROWSER}computer`, tool_input: { action: "screenshot", tabId: 42 } });
  assert.equal(shot.status, 0);
  assert.equal(shot.stdout, "", "no decision: Claude Code's own browser permissions apply");
});

// ------------------------------------------------------------------ the hook records only real answers
const answerOf = (params, data, ok = true) => ({ content: [{ type: "text", text: JSON.stringify({ ipayout: "browser-read", v: 1, kind: params.kind, org: params.org, params, ok, data }) }] });
const post = (sid, params, response, code = B.browserScript(params)) => handlePostToolUse({ session_id: sid, hook_event_name: "PostToolUse", tool_name: JS, tool_input: { action: "javascript_exec", text: code, tabId: 1 }, tool_response: response }, settings());

test("hook: projects and repositories from the browser go into the index; a forged answer does not", () => {
  const sid = "rec-1";
  const pp = { v: 1, kind: "projects", org: ORG };
  // Claude's own code printing a plugin-looking answer: ignored
  const forged = post(sid, pp, answerOf(pp, [{ id: P1, name: "Evil" }]), "JSON.stringify({ipayout:'browser-read'})");
  assert.equal(forged.notes.length, 0);
  assert.equal(Object.keys(readIndex(DATA, ORG).projects).length, 0);
  const out = post(sid, pp, answerOf(pp, [{ id: P1, name: "Payments" }, { id: P2, name: "Platform" }]));
  assert.match(out.notes.join("\n"), /2 project\(s\) indexed \(browser\)/);
  // a different script's answer in the response does not count for this call
  const other = { v: 1, kind: "projects", org: "fabrikam" };
  post(sid, pp, answerOf(other, [{ id: R(99), name: "Foreign" }]));
  assert.equal(Object.values(readIndex(DATA, ORG).projects).some((p) => p.name === "Foreign"), false);

  const repo = (i, project = { id: P1, name: "Payments" }) => ({ id: R(i), name: `repo${i}`, project, defaultBranch: i === 3 ? null : "refs/heads/main" });
  const p0 = { v: 1, kind: "repositories", org: ORG, skip: 0, top: 2 };
  const p2 = { ...p0, skip: 2 };
  post(sid, p0, answerOf(p0, { total: 3, skip: 0, top: 2, repositories: [repo(1), repo(2)] }));
  const last = post(sid, p2, answerOf(p2, { total: 3, skip: 2, top: 2, repositories: [repo(3, { id: P2, name: "Platform" })] }));
  assert.match(last.notes.join("\n"), /3 of 3/);
  let idx = readIndex(DATA, ORG);
  assert.equal(Object.keys(idx.repos).length, 3);
  assert.equal(idx.repos[R(3)].empty, true);
  assert.equal(idx.repos[R(1)].defaultBranch, "refs/heads/main");
  assert.ok(idx.listed.payments && idx.listed.platform, "a complete listing marks every project as listed");
  // a later complete scan without repo2: it leaves the index
  post(sid, p0, answerOf(p0, { total: 3, skip: 0, top: 2, repositories: [repo(1), repo(3, { id: P2, name: "Platform" })] }));
  post(sid, p2, answerOf(p2, { total: 3, skip: 2, top: 2, repositories: [repo(4)] }));
  idx = readIndex(DATA, ORG);
  assert.equal(idx.repos[R(2)], undefined);
  assert.ok(idx.repos[R(4)]);
  // a failed read: the user is told what to do, nothing is recorded
  const signedOut = post(sid, pp, answerOf(pp, undefined, false));
  assert.equal(signedOut.guidance.length, 1, "the user is told what to do");
});

test("hook: the board read in the browser sets the session's board targets (the same rules as the ado server)", () => {
  const sid = "rec-board";
  writeSession(DATA, sid, { org: ORG, project: "Payments", user: null, repos: [] });
  const params = { v: 1, kind: "board", org: ORG, project: "Payments" };
  const data = {
    project: "Payments", team: "Payments Team", boards: [{ id: "b2", name: "Issues" }], board: { id: "b2", name: "Issues" },
    columns: [
      { name: "Open", columnType: "incoming", stateMappings: { Issue: "To Do" } },
      { name: "Development", columnType: "inProgress", stateMappings: { Issue: "Doing" } },
      { name: "Code Review", columnType: "inProgress", stateMappings: { Issue: "Review" } },
      { name: "QA", columnType: "inProgress", stateMappings: { Issue: "Testing" } },
      { name: "Done", columnType: "outgoing", stateMappings: { Issue: "Done" } },
    ],
    statesByType: { Issue: [{ name: "To Do", category: "Proposed" }, { name: "Doing", category: "InProgress" }, { name: "Review", category: "InProgress" }, { name: "Testing", category: "InProgress" }, { name: "Done", category: "Completed" }] },
  };
  const out = post(sid, params, answerOf(params, data));
  const s = readSession(DATA, sid);
  assert.equal(s.boardTargets.team, "Payments Team");
  assert.deepEqual(s.boardTargets.targets.Issue.incoming, { state: "To Do", column: "Open" });
  assert.deepEqual(s.boardTargets.reviewCandidates, ["Code Review", "QA"], "not obvious → the user is asked once");
  assert.match(out.notes.join("\n"), /Ask the user ONCE/);
  // no board chosen yet → told which boards exist
  const pick = post(sid, params, answerOf(params, { ...data, board: null }));
  assert.match(pick.notes.join("\n"), /has the boards Issues/);
});

// ------------------------------------------------------------------ factory browser_read
test("factory browser_read: organization from the plugin option, board only for the board project, readme only from the index", () => {
  __setSession(null);
  const me = TOOLS.browser_read.run({ what: "me" });
  assert.deepEqual(B.scriptParams(me.script), { v: 2, kind: "me", org: ORG });
  assert.throws(() => TOOLS.browser_read.run({ what: "board" }), /board project/);
  assert.throws(() => TOOLS.browser_read.run({ what: "delete" }), /what must be one of/);
  assert.throws(() => TOOLS.browser_read.run({ what: "repositories", skip: 17 }), /skip must be/);
  __setSession({ org: ORG, project: "Payments", user: null, repos: [] });
  assert.throws(() => TOOLS.browser_read.run({ what: "board", project: "Other" }), /only from the board project "Payments"/);
  const board = B.scriptParams(TOOLS.browser_read.run({ what: "board", team: "Payments Team" }).script);
  assert.deepEqual(board, { v: 2, kind: "board", org: ORG, project: "Payments", team: "Payments Team" });
  const items = B.scriptParams(TOOLS.browser_read.run({ what: "items", ids: [7, 7, 9] }).script);
  assert.deepEqual(items.ids, [7, 9]);
  assert.ok(items.types.includes("Issue"));
  assert.throws(() => TOOLS.browser_read.run({ what: "readme", repositoryId: R(77) }), /in your index/);
  assert.equal(B.scriptParams(TOOLS.browser_read.run({ what: "readme", repositoryId: R(1) }).script).repositoryId, R(1));
});
