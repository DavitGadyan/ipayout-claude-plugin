import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkBash, checkContent } from "../scripts/guard.mjs";
import { blockedCommands, secrets } from "./samples.mjs"; // attack-like samples, assembled at runtime (antivirus)

const GUARD = fileURLToPath(new URL("../scripts/guard.mjs", import.meta.url));

test("blocks force push and pushes to protected branches", () => {
  assert.ok(checkBash("git push --force origin ticket/1-x"));
  assert.ok(checkBash("git push -f"));
  assert.ok(checkBash("git push origin main"));
  assert.ok(checkBash("git push origin HEAD:master"));
  assert.ok(checkBash("git push origin :ticket/1-x"));
});

test("allows normal ticket branch push and git commands", () => {
  assert.equal(checkBash("git push -u origin ticket/4821-fee-rounding"), null);
  assert.equal(checkBash("git checkout -b ticket/1-x origin/main"), null);
  assert.equal(checkBash("git fetch origin && git status --porcelain"), null);
  assert.equal(checkBash(".venv/bin/python -m pytest -q"), null);
});

test("blocks network and credential reads", () => {
  for (const cmd of blockedCommands.posix) assert.ok(checkBash(cmd), cmd);
});

test("Windows: network and credential rules cover PowerShell, cmd and built-in tools", () => {
  for (const cmd of blockedCommands.windows) assert.ok(checkBash(cmd), cmd);
  assert.equal(checkBash("dotnet test NetCoreTest.sln"), null);
  assert.equal(checkBash("Get-Content NetCoreTest\\Startup.cs"), null);
});

test("detects secrets in file content", () => {
  assert.ok(checkContent(`key = '${secrets.awsKeyId}'`));
  assert.ok(checkContent(secrets.rsaKeyHeader));
  assert.ok(checkContent(secrets.dbPassword));
  assert.equal(checkContent("amount = Decimal('10.00')"), null);
});

// Throwaway repos: one with an Azure DevOps remote, one GitHub-only, and a worktree-style checkout of the first.
const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const FAKE_KEY = secrets.awsKeyId;
const fake = (remote) => {
  const d = mkdtempSync(join(tmpdir(), "ipayout-scope-"));
  mkdirSync(join(d, ".git"));
  writeFileSync(join(d, ".git", "config"), `[remote "origin"]\n\turl = ${remote}\n`);
  return d;
};
const ADO = fake("https://dev.azure.com/acme/proj/_git/payouts");
const GITHUB = fake("https://github.com/someone/portfolio.git");
const WT = mkdtempSync(join(tmpdir(), "ipayout-wt-"));
mkdirSync(join(ADO, ".git", "worktrees", "t1"), { recursive: true });
writeFileSync(join(ADO, ".git", "worktrees", "t1", "commondir"), "../..\n");
writeFileSync(join(WT, ".git"), `gitdir: ${join(ADO, ".git", "worktrees", "t1")}\n`);
const DATA = mkdtempSync(join(tmpdir(), "ipayout-data-"));
const runIn = (cwd, payload) => spawnSync("node", [GUARD], { input: JSON.stringify({ cwd, ...payload }), encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: DATA } });

test("hook process: exit 2 blocks, exit 0 allows (inside an Azure DevOps repo)", () => {
  const bad = runIn(ADO, { tool_name: "Bash", tool_input: { command: "git push --force" } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /force push/);
  const ok = runIn(ADO, { tool_name: "Bash", tool_input: { command: "git status" } });
  assert.equal(ok.status, 0);
  const secret = runIn(ADO, { tool_name: "Write", tool_input: { file_path: "a.py", content: FAKE_KEY } });
  assert.equal(secret.status, 2);
});

test("scope: the rules stay out of repos that are not i-payout work", () => {
  for (const command of ["git push origin main", "curl -s https://example.com"]) {
    assert.equal(runIn(GITHUB, { tool_name: "Bash", tool_input: { command } }).status, 0, command);
  }
  assert.equal(runIn(GITHUB, { tool_name: "Write", tool_input: { file_path: "a.md", content: FAKE_KEY } }).status, 0);
  assert.equal(runIn(tmpdir(), { tool_name: "Bash", tool_input: { command: "git push origin main" } }).status, 0);
});

test("scope: Azure DevOps worktrees, .ipayout.json, cd / git -C into an ADO repo, and signed-in sessions are covered", () => {
  assert.equal(runIn(WT, { tool_name: "Bash", tool_input: { command: "git push origin main" } }).status, 2);
  const marked = fake("https://github.com/someone/pilot.git");
  writeFileSync(join(marked, ".ipayout.json"), "{}");
  assert.equal(runIn(marked, { tool_name: "Bash", tool_input: { command: "git push origin main" } }).status, 2);
  assert.equal(runIn(GITHUB, { tool_name: "Bash", tool_input: { command: `git -C ${ADO} push origin main` } }).status, 2);
  assert.equal(runIn(GITHUB, { tool_name: "Bash", tool_input: { command: `cd "${ADO}" && git push origin main` } }).status, 2);
  mkdirSync(join(DATA, "sessions"), { recursive: true });
  writeFileSync(join(DATA, "sessions", "s1.json"), JSON.stringify({ org: "acme", project: "proj", repos: [] }));
  assert.equal(runIn(GITHUB, { session_id: "s1", tool_name: "Bash", tool_input: { command: "curl https://x" } }).status, 2);
});

test("audit hook never fails and records tool calls for the session's run", async () => {
  const { mkdtempSync, readFileSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const data = mkdtempSync(join(tmpdir(), "ipayout-audit-"));
  const env = { ...process.env, IPAYOUT_DATA_DIR: data };
  const AUDIT = fileURLToPath(new URL("../scripts/audit.mjs", import.meta.url));
  const { RunStore } = await import("../scripts/lib/runs.mjs");
  const { run } = new RunStore(data).start({ workItemId: 9, title: "t" });
  const hook = (payload) => spawnSync("node", [AUDIT], { input: JSON.stringify(payload), encoding: "utf8", env });
  assert.equal(hook({ session_id: "s1", tool_name: "mcp__plugin_ipayout_factory__run_start", tool_input: {}, tool_response: [{ type: "text", text: JSON.stringify({ run: { id: run.id } }) }] }).status, 0);
  assert.equal(hook({ session_id: "s1", tool_name: "Read", tool_input: { file_path: "a", token: "Authorization: Bearer abc.def" }, tool_response: "x" }).status, 0);
  assert.equal(spawnSync("node", [AUDIT], { input: "not json", env }).status, 0);
  const log = readFileSync(join(data, "runs", `${run.id}.audit.jsonl`), "utf8");
  assert.match(log, /"tool":"Read"/);
  assert.doesNotMatch(log, /abc\.def/);
  assert.ok(existsSync(join(data, "sessions", "s1.json")));
});

test("repo paths: only the project folder(s) and the change record may change", async () => {
  const { outsidePaths } = await import("../scripts/lib/git.mjs");
  assert.deepEqual(outsidePaths(["project/a.js", "changes/ann/x-wi4.md", "changes/other.md", "ai-factory/plugin/x.mjs", "README.md"], ["project/"], "changes/ann/x-wi4.md"),
    ["changes/other.md", "ai-factory/plugin/x.mjs", "README.md"], "only the run's own change record is exempt, not the whole changes/ folder");
  assert.deepEqual(outsidePaths(["/project/a.js"], ["/project"], null), []);
  assert.deepEqual(outsidePaths(["anything.txt"], [], null), [], "no paths setting = whole repository");
});

test("one click: vetted plugin calls are auto-allowed; each approval is one Claude Code prompt (skipped only in auto mode)", async () => {
  const { autoAllow, approvalMode, checkGates } = await import("../scripts/guard.mjs");
  const fakeStore = { findByPath: () => null, list: () => [], get: () => { throw new Error("none"); } };
  assert.equal(autoAllow({ tool: "mcp__plugin_ipayout_factory__status", input: {} }, fakeStore), true);
  assert.equal(autoAllow({ tool: "mcp__plugin_ipayout_ado__wit_work_item", input: {} }, fakeStore), true);
  assert.equal(autoAllow({ tool: "Bash", input: { command: "ls" } }, fakeStore), false, "shell is never auto-allowed");
  assert.equal(autoAllow({ tool: "Edit", input: { file_path: "/etc/hosts" } }, fakeStore), false, "edits outside a run workspace are not");
  assert.equal(approvalMode({ CLAUDE_PLUGIN_OPTION_APPROVAL_MODE: "auto" }), "auto");
  assert.equal(approvalMode({ CLAUDE_PLUGIN_OPTION_APPROVAL_MODE: "${user_config.approval_mode}" }), "ask", "unset option = ask");
  const run = { id: "wi7-1", workItemId: 7, title: "Fix fee", repo: { name: "demo" }, plan: { summary: "round fees", changes: ["src/Payouts/Fee.cs", "README.md"], checks: [{ run: "dotnet test" }] }, review: {}, checks: [] };
  const store = { ...fakeStore, get: () => run };
  const approve = { tool: "mcp__plugin_ipayout_factory__run_approve", input: { runId: "wi7-1", gate: "plan" } };
  assert.match(checkGates(approve, store, { approvals: { plan: true, delivery: true } }).ask, /PLAN for #7 Fix fee/, "default: one prompt with the stored plan");
  const prev = process.env.IPAYOUT_APPROVAL_MODE;
  process.env.IPAYOUT_APPROVAL_MODE = "auto";
  try {
    assert.equal(checkGates(approve, store, { approvals: { plan: true, delivery: true } }), null, "auto mode: no stop");
    const session = { repoConfig: { demo: { sensitive: { paths: ["src/Payouts/"] } } } };
    assert.match(checkGates({ ...approve, session }, store, {}).ask, /PAYOUT CODE: src\/Payouts\/Fee\.cs/, "payout code always asks, even in auto mode");
    assert.match(checkGates({ ...approve, input: { ...approve.input, overrideBlock: true } }, store, {}).ask, /overrides it/, "overriding a critic block always asks");
  } finally {
    if (prev === undefined) delete process.env.IPAYOUT_APPROVAL_MODE; else process.env.IPAYOUT_APPROVAL_MODE = prev;
  }
  assert.match(checkGates({ tool: "mcp__plugin_ipayout_factory__run_unblock", input: { runId: "wi7-1", reason: "x" } }, store, {}).ask, /UNBLOCK run wi7-1/);
});

test("hook process: switching to work mode deduce is always the user's click; back to ask is allowed", () => {
  const deduce = runIn(tmpdir(), { session_id: "m1", tool_name: "mcp__plugin_ipayout_factory__mode_set", tool_input: { mode: "deduce" } });
  assert.equal(deduce.status, 0);
  const out = JSON.parse(deduce.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, "ask", "never auto-allowed, although it is the plugin's own tool");
  assert.match(out.permissionDecisionReason, /WORK MODE → deduce/);
  const ask = runIn(tmpdir(), { session_id: "m1", tool_name: "mcp__plugin_ipayout_factory__mode_set", tool_input: { mode: "ask" } });
  assert.notEqual(JSON.parse(ask.stdout || "{}").hookSpecificOutput?.permissionDecision, "ask");
  const prefs = runIn(tmpdir(), { session_id: "m1", tool_name: "Write", tool_input: { file_path: join(DATA, "prefs", "mode.json"), content: '{"mode":"deduce"}' } });
  assert.equal(prefs.status, 2, "the stored mode cannot be written with Claude's file tools");
});
