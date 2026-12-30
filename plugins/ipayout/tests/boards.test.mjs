// Board columns (/ipayout:board-setup): the plan keeps every existing column, the tools run inside Microsoft's Azure
// DevOps MCP server with its own sign-in (hook + wrapper), only the plugin's own plan is saved — after the user's click
// — and the result is verified and audited.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const tmp = mkdtempSync(join(tmpdir(), "ipayout-boards-"));
const DATA = join(tmp, "data");
Object.assign(process.env, { IPAYOUT_DATA_DIR: DATA, IPAYOUT_WORKSPACE: join(tmp, "ws") });

const { planColumns, verifyColumns, describeColumns, targetState, boardTargets } = await import("../scripts/lib/board-columns.mjs");
const { registerBoardTools, withBoardTools } = await import("../scripts/lib/ado-boards.mjs");
const { checkGates, confirmColumns } = await import("../scripts/guard.mjs");
const { handlePostToolUse } = await import("../scripts/audit.mjs");
const { RunStore } = await import("../scripts/lib/runs.mjs");
const { loadConfig, loadSettings } = await import("../scripts/lib/settings.mjs");
const { readSession, writeSession } = await import("../scripts/lib/session.mjs");

const ISSUE = [
  { name: "Open", category: "Proposed" }, { name: "Development", category: "InProgress" }, { name: "Code Review", category: "InProgress" },
  { name: "QA Testing", category: "InProgress" }, { name: "Done", category: "Completed" },
];
const col = (id, name, type, state, columnType = "inProgress", extra = {}) => ({ id, name, itemLimit: 5, stateMappings: { [type]: state }, isSplit: false, description: "", columnType, ...extra });
const OPEN_DONE = [col("c1", "Open", "Issue", "Open", "incoming"), col("c9", "Done", "Issue", "Done", "outgoing")];

// a zod stand-in: every call returns something chainable (the real server's zod is used in production)
const chain = new Proxy(function () {}, { get: (_, p) => (p === "then" ? undefined : chain), apply: () => chain });

test("plan: a board with only Open and Done gets Doing and PR, like i-payout's; existing columns stay exactly as they are", () => {
  const p = planColumns({ columns: OPEN_DONE, statesByType: { Issue: ISSUE }, policy: {} });
  assert.deepEqual(p.problems, []);
  assert.equal(describeColumns(p.after), "Open (Issue: Open) | Doing (Issue: Development) | PR (Issue: Code Review) | Done (Issue: Done)", "Code Review: the state named like review");
  assert.deepEqual(p.after[1], { name: "Doing", itemLimit: 0, stateMappings: { Issue: "Development" }, isSplit: false, description: "", columnType: "inProgress" });
  assert.deepEqual(p.after[0], OPEN_DONE[0], "untouched");
  assert.deepEqual(p.after[3], OPEN_DONE[1], "untouched");
  // a process without any review state (Basic: To Do, Doing, Done) gets no PR column
  const BASIC = [{ name: "To Do", category: "Proposed" }, { name: "Doing", category: "InProgress" }, { name: "Done", category: "Completed" }];
  const basic = [col("c1", "To Do", "Issue", "To Do", "incoming"), col("c9", "Done", "Issue", "Done", "outgoing")];
  assert.deepEqual(planColumns({ columns: basic, statesByType: { Issue: BASIC } }).after.map((c) => c.name), ["To Do", "Doing", "Done"]);
  // names from config.json board.columns
  assert.deepEqual(planColumns({ columns: OPEN_DONE, statesByType: { Issue: ISSUE }, policy: { board: { columns: { active: "In Progress", review: "In Review" } } } }).after.map((c) => c.name), ["Open", "In Progress", "In Review", "Done"]);
  // the board as i-payout has it now → nothing to do; more columns → nothing to do either (the board decides)
  const full = [OPEN_DONE[0], col("c2", "Doing", "Issue", "Development"), col("c3", "PR", "Issue", "Code Review"), OPEN_DONE[1]];
  assert.deepEqual(planColumns({ columns: full, statesByType: { Issue: ISSUE }, policy: {} }).changes, []);
  const more = [OPEN_DONE[0], col("c2", "Dev", "Issue", "Development"), col("c3", "QA", "Issue", "QA Testing"), col("c4", "Code Review", "Issue", "Code Review"), OPEN_DONE[1]];
  assert.deepEqual(planColumns({ columns: more, statesByType: { Issue: ISSUE }, policy: {} }).changes, []);
  // the numeric column types of azure-devops-node-api are understood and kept
  const numeric = OPEN_DONE.map((c, i) => ({ ...c, columnType: i === 0 ? 0 : 2 }));
  assert.equal(planColumns({ columns: numeric, statesByType: { Issue: ISSUE } }).after[1].columnType, 1);
  assert.equal(targetState(ISSUE, "active", "InProgress", "Issue", { states: { active: { Issue: "QA Testing" } } }), "QA Testing");
});

test("plan: a column with the wanted name gets the mapping; a taken name or an impossible board is reported, never forced", () => {
  const prEmpty = [OPEN_DONE[0], col("c2", "Doing", "Issue", "Development"), { id: "c3", name: "PR", itemLimit: 5, stateMappings: {}, isSplit: true, description: "x", columnType: "inProgress" }, OPEN_DONE[1]];
  const mapped = planColumns({ columns: prEmpty, statesByType: { Issue: ISSUE } });
  assert.deepEqual(mapped.changes, [{ kind: "map", column: "PR", mappings: { Issue: "Code Review" } }]);
  assert.deepEqual({ ...mapped.after[2], stateMappings: {} }, prEmpty[2], "id, limit, split and description kept");
  // the review state already shown by another column: the board decides — no change
  const reviewElsewhere = [OPEN_DONE[0], col("c2", "Doing", "Issue", "Development"), col("c3", "Waiting", "Issue", "Code Review"), OPEN_DONE[1]];
  assert.deepEqual(planColumns({ columns: reviewElsewhere, statesByType: { Issue: ISSUE } }).changes, [], "Code Review already has a column");
  // two types on the board: the new column maps a state for each (the second type's own start state)
  const two = [{ ...OPEN_DONE[0], stateMappings: { Issue: "Open", Bug: "New" } }, { ...OPEN_DONE[1], stateMappings: { Issue: "Done", Bug: "Closed" } }];
  const BUG = [{ name: "New", category: "Proposed" }, { name: "Active", category: "InProgress" }, { name: "Closed", category: "Completed" }];
  const twoPlan = planColumns({ columns: two, statesByType: { Issue: ISSUE, Bug: BUG } });
  assert.deepEqual(twoPlan.after[1].stateMappings, { Issue: "Development", Bug: "Active" });
  assert.deepEqual(twoPlan.after.map((c) => c.name), ["Open", "Doing", "Done"], "PR skipped (Bug has no state left for it); Doing still added");
  assert.match(twoPlan.skipped[0], /"PR" not added/);
  // a board without an incoming/outgoing frame is not touched
  const odd = planColumns({ columns: [col("c2", "Doing", "Issue", "Development")], statesByType: { Issue: ISSUE } });
  assert.equal(odd.changes.length, 0);
  assert.match(odd.problems[0], /by hand/);
});

test("targets: the board decides the state for start, PR and done — more columns and states are followed", () => {
  const ipayout = [OPEN_DONE[0], col("c2", "Doing", "Issue", "Development"), col("c3", "PR", "Issue", "Code Review"), OPEN_DONE[1]];
  assert.deepEqual(boardTargets({ columns: ipayout, statesByType: { Issue: ISSUE } }).Issue, {
    incoming: { state: "Open", column: "Open" }, active: { state: "Development", column: "Doing" }, review: { state: "Code Review", column: "PR" }, done: { state: "Done", column: "Done" },
  });
  // more columns: the first in-progress column starts the work; which later column means "PR opened" is NOT guessed
  // (Code Review or QA?) — the user is asked once, or the plugin option names it
  const more = [OPEN_DONE[0], col("c2", "Dev", "Issue", "Development"), col("c3", "QA", "Issue", "QA Testing"), col("c4", "Code Review", "Issue", "Code Review"), OPEN_DONE[1]];
  const t = boardTargets({ columns: more, statesByType: { Issue: ISSUE } }).Issue;
  assert.deepEqual([t.active, t.review, t.reviewCandidates], [{ state: "Development", column: "Dev" }, null, ["QA", "Code Review"]]);
  const chosen = boardTargets({ columns: more, statesByType: { Issue: ISSUE }, policy: { board: { columns: { review: "QA", reviewExplicit: true } } } }).Issue;
  assert.deepEqual(chosen.review, { state: "QA Testing", column: "QA" }, "the configured PR column (e.g. DEV Testing), not the one named like review");
  const missing = boardTargets({ columns: more, statesByType: { Issue: ISSUE }, policy: { board: { columns: { review: "DEV Testing", reviewExplicit: true } } } }).Issue;
  assert.equal(missing.review, null);
  assert.match(missing.problem, /"DEV Testing" is not on this board/);
  // one column after the work column: that is the PR column
  const one = [OPEN_DONE[0], col("c2", "Development", "Issue", "Development"), col("c3", "Review", "Issue", "Code Review"), OPEN_DONE[1]];
  assert.deepEqual(boardTargets({ columns: one, statesByType: { Issue: ISSUE } }).Issue.review, { state: "Code Review", column: "Review" });
  // a board whose Doing column shows another state: Claude follows the board
  const qaDoing = [OPEN_DONE[0], col("c2", "Doing", "Issue", "QA Testing"), OPEN_DONE[1]];
  assert.deepEqual(boardTargets({ columns: qaDoing, statesByType: { Issue: ISSUE } }).Issue.active, { state: "QA Testing", column: "Doing" });
  // no column yet: the category/name rule, shown as hidden (column null) — /ipayout:board-setup adds it
  assert.deepEqual(boardTargets({ columns: OPEN_DONE, statesByType: { Issue: ISSUE } }).Issue.review, { state: "Code Review", column: null });
  // the company setting wins
  assert.equal(boardTargets({ columns: ipayout, statesByType: { Issue: ISSUE }, policy: { states: { review: "QA Testing" } } }).Issue.review.state, "QA Testing");
});

test("verify: every old column and every planned change must be in Azure DevOps' answer", () => {
  const planned = [{ name: "Doing", stateMappings: { Issue: "Development" } }];
  const ok = [OPEN_DONE[0], { id: "n1", name: "Doing", stateMappings: { Issue: "Development" } }, OPEN_DONE[1]];
  assert.deepEqual(verifyColumns(OPEN_DONE, planned, ok), []);
  assert.match(verifyColumns(OPEN_DONE, planned, [OPEN_DONE[0], ok[1]]).join(), /"Done" is missing/);
  assert.match(verifyColumns(OPEN_DONE, planned, [OPEN_DONE[0], OPEN_DONE[1]]).join(), /"Doing" was not created/);
});

// a fake Azure DevOps (the connection the server would pass in)
function fakeAdo(columns, states = { Issue: ISSUE }) {
  const ado = { columns: structuredClone(columns), writes: [] };
  ado.connection = {
    getWorkApi: async () => ({
      getBoards: async () => [{ id: "b1", name: "Issues" }],
      getBoardColumns: async () => structuredClone(ado.columns),
      updateBoardColumns: async (cols) => { ado.writes.push(structuredClone(cols)); ado.columns = cols.map((c, i) => ({ ...c, id: c.id || `new${i}` })); return structuredClone(ado.columns); },
    }),
    getWorkItemTrackingApi: async () => ({ getWorkItemTypeStates: async (_, t) => states[t] }),
  };
  return ado;
}
function tools(ado) {
  const handlers = {};
  const server = { tool: (name, _d, _s, h) => { handlers[name] = h; } };
  registerBoardTools(server, async () => ado.connection, chain);
  return handlers;
}
const body = (r) => { assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text); };

test("tools: plan, then save exactly that plan — read again first; a changed board or another hash writes nothing", async () => {
  const ado = fakeAdo(OPEN_DONE);
  const t = tools(ado);
  const args = { project: "Payments", team: "Payments Team", board: "Issues" };
  const plan = body(await t.work_board_columns({ action: "plan", ...args }));
  assert.equal(plan.kind, "ipayout-columns-plan");
  assert.match(plan.hash, /^[0-9a-f]{16}$/);
  assert.equal(plan.after, "Open (Issue: Open) | Doing (Issue: Development) | PR (Issue: Code Review) | Done (Issue: Done)");
  const targets = body(await t.work_board_columns({ action: "targets", ...args }));
  assert.deepEqual(targets.targets.Issue.review, { state: "Code Review", column: null });
  assert.match(targets.next, /Cards would disappear.*\/ipayout:board-setup/);
  assert.match((await t.work_board_columns_write({ ...args, hash: "0000000000000000" })).content[0].text, /changed since the plan/);
  assert.equal(ado.writes.length, 0);
  ado.columns[0].name = "Backlog"; // someone edits the board meanwhile
  assert.match((await t.work_board_columns_write({ ...args, hash: plan.hash })).content[0].text, /changed since the plan/);
  assert.equal(ado.writes.length, 0, "nothing written");
  ado.columns[0].name = "Open";
  const saved = body(await t.work_board_columns_write({ ...args, hash: plan.hash }));
  assert.equal(ado.writes.length, 1);
  assert.deepEqual(ado.writes[0][0], OPEN_DONE[0], "the full list is sent, existing columns unchanged");
  assert.deepEqual([saved.kind, saved.verified], ["ipayout-columns-saved", true]);
  assert.match((await t.work_board_columns_write({ ...args, hash: plan.hash })).content[0].text, /changed since the plan|nothing to change/, "a second save does nothing");
  assert.equal(ado.writes.length, 1);
  // Azure DevOps refuses (no admin rights): the error comes back, no token in it
  ado.connection.getWorkApi = async () => ({ getBoards: async () => { throw new Error("TF400409: You do not have permissions. Authorization: Bearer eyJabc.def"); } });
  const denied = await t.work_board_columns({ action: "plan", ...args });
  assert.equal(denied.isError, true);
  assert.doesNotMatch(denied.content[0].text, /eyJabc/);
});

test("wrapper: the server's own tools are configured unchanged; the board tools only join the work domain", () => {
  const calls = [];
  const configure = withBoardTools((...a) => calls.push(a.length), chain);
  const names = [];
  const server = { tool: (n) => names.push(n) };
  configure(server, 1, async () => ({}), 3, new Set(["core", "work"]));
  assert.deepEqual([calls, names], [[5], ["core_whoami", "work_board_columns", "work_board_columns_write"]]);
  const none = [];
  withBoardTools(() => {}, chain)({ tool: (n) => none.push(n) }, 1, 2, 3, new Set(["core"]));
  withBoardTools(() => {}, null)({ tool: (n) => none.push(n) }, 1, 2, 3, new Set(["work"]));
  assert.deepEqual(none, [], "no work domain or no zod → only the server's own tools");
});

test("hook process: the server's ./tools.js is wrapped (also through its import cycle); nothing else changes", () => {
  // a miniature of the server: dist/index.js imports ./tools.js, which imports ./index.js back (as the real one does)
  const root = join(tmp, "srv");
  const dist = join(root, "node_modules", "@azure-devops", "mcp", "dist");
  mkdirSync(dist, { recursive: true });
  mkdirSync(join(root, "node_modules", "zod"), { recursive: true });
  writeFileSync(join(root, "node_modules", "zod", "package.json"), JSON.stringify({ name: "zod", type: "module", exports: "./index.js" }));
  writeFileSync(join(root, "node_modules", "zod", "index.js"), "const c = new Proxy(function(){}, { get: (_, p) => p === 'then' ? undefined : c, apply: () => c }); export const z = c;\n");
  writeFileSync(join(dist, "tools.js"), 'import { orgName } from "./index.js";\nexport function configureAllTools(server) { server.tool("server_tool"); }\n');
  writeFileSync(join(dist, "index.js"), 'import { configureAllTools } from "./tools.js";\nexport const orgName = "x";\nconst names = [];\nconfigureAllTools({ tool: (n) => names.push(n) }, null, async () => ({}), null, new Set(["work"]));\nconsole.log("TOOLS " + names.join(","));\n');
  writeFileSync(join(root, "other.mjs"), 'import { configureAllTools } from "./node_modules/@azure-devops/mcp/dist/tools.js";\nconst n = []; configureAllTools({ tool: (x) => n.push(x) });\nconsole.log("OTHER " + n.join(","));\n');
  const hook = new URL("../scripts/lib/ado-hook.mjs", import.meta.url).href;
  const broker = new URL("../scripts/lib/no-broker.mjs", import.meta.url).href;
  const run = (args) => spawnSync(process.execPath, args, { encoding: "utf8", cwd: root });
  const r = run([`--import=${broker}`, `--import=${hook}`, join(dist, "index.js")]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^TOOLS server_tool,core_whoami,work_board_columns,work_board_columns_write$/m);
  const other = run([`--import=${hook}`, join(root, "other.mjs")]);
  assert.match(other.stdout, /^OTHER server_tool$/m, "another importer of tools.js is not changed");
  assert.match(run([join(dist, "index.js")]).stdout, /^TOOLS server_tool$/m, "without the hook: the server as it is");
});

test("guard + hook: only the plan from Azure DevOps' answer, for this project, within 10 minutes, after the user's click", () => {
  const SID = "b1";
  const CTX = { org: "contoso", project: "Payments", user: { name: "Dev", email: "dev@contoso.com" }, repos: [{ name: "demo", id: "r1" }] };
  const settings = loadSettings();
  const hook = (tool, input, response) => handlePostToolUse({ session_id: SID, tool_name: `mcp__plugin_ipayout_ado__${tool}`, tool_input: input, tool_response: response }, settings);
  handlePostToolUse({ session_id: SID, tool_name: "mcp__plugin_ipayout_factory__session_set", tool_input: CTX, tool_response: [{ type: "text", text: "{}" }] }, settings);
  const store = new RunStore(DATA);
  const session = () => readSession(DATA, SID);
  const gate = (input) => checkGates({ tool: "mcp__plugin_ipayout_ado__work_board_columns_write", input, session: session() }, store, loadConfig());
  const args = { project: "Payments", team: "Payments Team", board: "Issues" };
  assert.match(gate({ ...args, hash: "aaaaaaaaaaaaaaaa" }), /plan the board columns first/);
  const plan = { kind: "ipayout-columns-plan", ...args, board: { id: "b1", name: "Issues" }, hash: "aaaaaaaaaaaaaaaa", changes: [{ kind: "add", column: "Doing", mappings: { Issue: "Development" } }], problems: [], before: "Open (Issue: Open) | Done (Issue: Done)", after: "Open (Issue: Open) | Doing (Issue: Development) | Done (Issue: Done)" };
  hook("work_board_columns", { action: "plan", ...args }, [{ type: "text", text: JSON.stringify({ ...plan, project: "Other" }) }]);
  assert.ok(!session().pendingColumns, "a plan for another project is ignored");
  hook("work_board_columns", { action: "plan", ...args }, [{ type: "text", text: JSON.stringify(plan) }]);
  hook("work_board_columns", { action: "targets", ...args }, [{ type: "text", text: JSON.stringify({ kind: "ipayout-board-targets", ...args, board: { name: "Issues" }, targets: { Issue: { active: { state: "Development", column: "Doing" } } } }) }]);
  assert.equal(session().boardTargets.targets.Issue.active.column, "Doing", "the board's stages are kept for the session");
  const ask = gate({ ...args, hash: plan.hash }).ask;
  assert.match(ask, /BOARD COLUMNS in Payments — team Payments Team, board Issues:\nNow: {3}Open \(Issue: Open\) \| Done[\s\S]*new column "Doing": Issue → Development[\s\S]*Every existing column stays/);
  assert.match(gate({ ...args, hash: "bbbbbbbbbbbbbbbb" }), /plan the board columns first/);
  assert.match(gate({ ...args, team: "Other Team", hash: plan.hash }), /another team or board/);
  assert.match(gate({ ...args, project: "Other", hash: plan.hash }), /only in the board project "Payments"/);
  const later = Date.now() + 11 * 60_000;
  assert.match(String(confirmColumns({ ...args, hash: plan.hash }, session(), later)), /older than 10 minutes/);
  // the result: audited, the plan used up; a refusal is explained
  hook("work_board_columns_write", { ...args, hash: plan.hash }, [{ type: "text", text: "Error: TF400409: You do not have permissions to change the board" }]);
  assert.ok(store.readAudit(`board-${plan.hash}`).some((e) => e.event === "columns_failed"));
  const out = hook("work_board_columns_write", { ...args, hash: plan.hash }, [{ type: "text", text: JSON.stringify({ kind: "ipayout-columns-saved", ...args, board: { name: "Issues" }, verified: true, problems: [], after: plan.after, before: plan.before }) }]);
  assert.match(out.notes.join(" "), /saved the board columns of Issues/);
  assert.equal(session().pendingColumns, null, "a plan is saved once");
  assert.ok(store.readAudit(`board-${plan.hash}`).some((e) => e.event === "columns_saved" && e.approvedBy === "dev@contoso.com"));
  writeSession(DATA, SID, { pendingColumns: null });
});

/** Start Microsoft's real server through the plugin's launcher and list its tools (no sign-in needed for that). */
function listTools(extraEnv = {}) {
  const launcher = fileURLToPath(new URL("../scripts/ado-mcp.mjs", import.meta.url));
  const child = spawn(process.execPath, [launcher], { env: { ...process.env, IPAYOUT_ADO_ORG: "contoso-ci-example", IPAYOUT_DATA_DIR: DATA, ...extraEnv }, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no tool list: ${err.replace(/npm (warn|notice)[^\n]*\n?/g, "").slice(-600)}`)), 150_000);
    child.on("exit", (code, signal) => { clearTimeout(timer); reject(new Error(`the server stopped (${signal || code}): ${err.replace(/npm (warn|notice)[^\n]*\n?/g, "").slice(-600)}`)); });
    const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
    let listed = false;
    child.stderr.on("data", (d) => { err += d; });
    child.stdout.on("data", (d) => {
      out += d;
      if (!listed && out.includes('"id":1')) {
        listed = true;
        send({ jsonrpc: "2.0", method: "notifications/initialized" });
        send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      }
      const line = out.split("\n").find((l) => l.includes('"id":2'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).result.tools); }
    });
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ci", version: "1" } } });
  }).finally(() => { child.removeAllListeners("exit"); child.kill(); });
}

test("live (CI): Microsoft's real server, started by the plugin's launcher, lists its tools and the board tools", { skip: process.env.CI !== "true" && process.env.IPAYOUT_LIVE_SERVER_TEST !== "1", timeout: 330_000 }, async (t) => {
  let tools;
  try {
    tools = await listTools();
  } catch (e) {
    // only a failure the plugin causes counts: does the server start here without the board tools?
    let plain = null;
    try { plain = await listTools({ IPAYOUT_ADO_BOARDS: "off" }); } catch (e2) { return t.skip(`Microsoft's server does not start on this machine at all (${String(e2.message).slice(0, 200)})`); }
    assert.fail(`the server starts without the board tools (${plain.length} tools) but not with them: ${e.message}`);
  }
  const names = tools.map((x) => x.name);
  for (const n of ["wit_work_item", "repo_file", "core_list_projects", "work_board_columns", "work_board_columns_write", "core_whoami"]) assert.ok(names.includes(n), `${n} in ${names.join(",")}`);
  assert.ok(names.length >= 30, `all tools: ${names.length}`);
  // the guard's allow-list knows every tool and action of the pinned server: a version bump forces a review
  const { classifyAdo } = await import("../scripts/lib/ado-tools.mjs");
  const unknown = [];
  for (const t of tools) {
    const a = t.inputSchema?.properties?.action;
    const actions = a?.enum || (a?.const ? [a.const] : [undefined]);
    for (const act of actions) if (classifyAdo(t.name, act) === "unknown") unknown.push(`${t.name}${act ? ` ${act}` : ""}`);
  }
  assert.deepEqual(unknown, [], "classify these in scripts/lib/ado-tools.mjs (read / write / never)");
});
