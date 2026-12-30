// Guiding the user through every slip (lib/guidance.mjs) and the hardening around it: the catalogue's rules, how
// browser answers, browser tool errors and Microsoft sign-in errors become ONE plain action the user sees, the
// environment where the browser extension cannot work, the organization option, the account comparison, the stuck
// sign-in hint, the guard's boot path and allow-list, and the factory's protocol answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { secrets } from "./samples.mjs"; // attack-like samples, assembled at runtime (antivirus)

const tmp = mkdtempSync(join(tmpdir(), "ipayout-guidance-"));
const DATA = join(tmp, "data");
Object.assign(process.env, { IPAYOUT_DATA_DIR: DATA, IPAYOUT_WORKSPACE: join(tmp, "ws"), IPAYOUT_ADO_ORG: "contoso" });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const G = await import("../scripts/lib/guidance.mjs");
const B = await import("../scripts/lib/browser.mjs");
const { handlePostToolUse, hookOutput } = await import("../scripts/audit.mjs");
const { loadSettings, normalizeOrg } = await import("../scripts/lib/settings.mjs");
const { writeSession, sweepSessions } = await import("../scripts/lib/session.mjs");
const { classifyAdo, ADO_TOOLS } = await import("../scripts/lib/ado-tools.mjs");
const { stuckSignIn } = await import("../scripts/prompt.mjs");
const { DAMAGED, mustBlock } = await import("../scripts/guard-boot.mjs");
const { TOOLS, toolList, negotiateProtocol, READ_ONLY_TOOLS } = await import("../scripts/factory-mcp.mjs");

const ORG = "contoso";
const JS = `${B.BROWSER}javascript_tool`;
const ado = (n) => `mcp__plugin_ipayout_ado__${n}`;
const post = (sid, tool, input, response, extra = {}) => handlePostToolUse({ session_id: sid, hook_event_name: "PostToolUse", tool_name: tool, tool_input: input, tool_response: response, ...extra }, loadSettings());
const failPost = (sid, tool, input, error) => handlePostToolUse({ session_id: sid, hook_event_name: "PostToolUseFailure", tool_name: tool, tool_input: input, error, is_interrupt: false }, loadSettings());
const answer = (params, fields) => ({ content: [{ type: "text", text: JSON.stringify({ ipayout: "browser-read", v: 2, kind: params.kind, org: params.org, params, ...fields }) }] });
const script = (kind, extra = {}) => { const p = { v: 2, kind, org: ORG, ...extra }; return { p, input: { action: "javascript_exec", text: B.browserScript(p), tabId: 7 } }; };
const userText = (out) => hookOutput("PostToolUse", out)?.systemMessage || "";

// ------------------------------------------------------------------ the catalogue
test("catalogue: every code renders; one plain action; the right kind of next step", () => {
  for (const [code, e] of Object.entries(G.CATALOGUE)) {
    const placeholders = [...e.say.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    for (const p of placeholders) assert.ok((e.vars || []).includes(p), `${code}: {${p}} is not in vars`);
    const g = G.guide(code, Object.fromEntries((e.vars || []).map((v) => [v, "x@y.com"])));
    assert.doesNotMatch(g.text, /\{\w+\}/, `${code}: unfilled placeholder`);
    assert.ok(["user", "claude"].includes(e.who), code);
    if (e.who === "user") {
      assert.ok(["outside", "inside", "info", "answer"].includes(e.where), `${code}: where`);
      if (code !== "node-missing") assert.ok(g.text.length <= 320, `${code}: keep it short (${g.text.length})`);
      assert.ok(e.retry, `${code}: what Claude does next`);
      if (e.where === "outside") {
        assert.ok(g.ask?.options?.length >= 2 && g.ask.options.length <= 4, `${code}: outside → a question with 2–4 options`);
        assert.ok(g.ask.options[0].label === "Done" || e.ask.options[0] === "done", `${code}: "Done" first`);
      } else if (e.where === "answer") {
        assert.ok(g.ask?.question && g.ask.options.length === 0, `${code}: answer → a question; the options are what Claude found`);
        assert.match(g.claude, /organizationCandidates[\s\S]*Never pick[\s\S]*org_set/, `${code}: offer what was found, the user decides, saved by org_set`);
      } else assert.equal(g.ask, null, `${code}: inside/info → no question (a dialog would block /chrome, /mcp …)`);
      assert.match(g.claude, /Do not rephrase/);
    } else {
      assert.equal(g.ask, null);
      assert.match(g.claude, /do this yourself/);
    }
    if (e.escalate) assert.ok(G.CATALOGUE[e.escalate.to], `${code}: escalates to a known code`);
    for (const o of e.ask?.options || []) assert.ok(G.OPTIONS[o], `${code}: option ${o}`);
  }
  assert.throws(() => G.guide("no-such-code"), /unknown guidance code/);
});

test("catalogue: values are cleaned before they reach a sentence; escalation after repeated slips", () => {
  const g = G.guide("browser-wrong-account", { account: "evil\n<script>alert(1)</script>@x.com", org: ORG });
  assert.doesNotMatch(g.text, /\n|\(1\)/);
  assert.equal(G.guide("browser-signin-needed", {}, { attempt: 1 }).code, "browser-signin-needed");
  assert.equal(G.guide("browser-signin-needed", {}, { attempt: 2 }).code, "browser-still-failing");
});

test("every guidance code named in a skill, CONVENTIONS or a script exists", () => {
  const files = [join(ROOT, "reference", "CONVENTIONS.md"), ...readdirSync(join(ROOT, "skills")).map((d) => join(ROOT, "skills", d, "SKILL.md")).filter(existsSync)];
  for (const f of files) {
    for (const [, code] of readFileSync(f, "utf8").matchAll(/guidance[`\s{:"]+(?:code[:\s"]+)?`?([a-z]+(?:-[a-z]+)+)`?/g)) assert.ok(G.CATALOGUE[code], `${f}: unknown guidance code ${code}`);
  }
  assert.equal(DAMAGED, G.guide("plugin-damaged").text, "guard-boot.mjs carries the same text (lib/guidance.mjs may be the missing file)");
});

// ------------------------------------------------------------------ classifiers
test("errors of the Microsoft sign-in, npm and Azure DevOps → the action that fixes them", () => {
  const cases = {
    "AADSTS65001: The user or administrator has not consented": "ado-admin-consent",
    "AADSTS50020: User account from identity provider does not exist in tenant": "ado-personal-account",
    "AADSTS50076: Due to a configuration change made by your administrator, you must use multi-factor": "ado-mfa",
    "AADSTS53003: Access has been blocked by Conditional Access policies": "ado-conditional-access",
    "AADSTS50058: A silent sign-in request was sent but no user is signed in": "ado-signin-cancelled",
    "TF400813: The user 'a@b.com' is not authorized to access this resource.": "ado-no-access",
    "Failed to fetch tenant for organization": "ado-org-unknown",
    "npm ERR! code SELF_SIGNED_CERT_IN_CHAIN": "net-certificate",
    "'npx' is not recognized as an internal or external command": "node-missing",
  };
  for (const [text, code] of Object.entries(cases)) assert.equal(G.classifyError(text), code, text);
  assert.equal(G.classifyError("all fine"), null);
});

test("a failed browser read → what the user does (login page, wrong or personal account, project, organization)", () => {
  const c = (a, known = {}) => G.classifyAnswer({ org: ORG, params: { kind: "projects" }, ...a }, { org: ORG, ...known });
  assert.equal(c({ error: "not-azure-devops", at: "https://login.microsoftonline.com" }).code, "browser-signin-needed", "no navigate loop on the sign-in page");
  assert.equal(c({ error: "not-azure-devops", at: "https://login.live.com" }).code, "browser-signin-needed");
  assert.equal(c({ error: "not-azure-devops", at: "https://contoso.visualstudio.com" }).code, "browser-tab-wrong-site", "Claude navigates itself");
  assert.equal(c({ error: "signed-out", message: "TF400813: The user 'dana@fabrikam.com' is not authorized to access this resource." }).code, "browser-wrong-account");
  assert.equal(c({ error: "signed-out", message: "TF400813: The user 'dana@fabrikam.com' is not authorized" }).vars.account, "dana@fabrikam.com");
  assert.equal(c({ error: "signed-out", message: "TF400813: The user 'dana@outlook.com' is not authorized" }).code, "browser-personal-account");
  assert.equal(c({ error: "signed-out", userData: "1234:dana@hotmail.com" }).code, "browser-personal-account");
  assert.equal(c({ error: "signed-out" }).code, "browser-signin-needed");
  assert.equal(c({ error: "no-access", params: { kind: "board", project: "Payments" } }).code, "project-not-visible");
  assert.equal(c({ error: "not-found" }).code, "org-not-found");
  assert.equal(c({ error: "no-eligible-types", params: { kind: "items", project: "Code" } }).code, "board-no-ticket-types");
  assert.equal(c({ error: "http", status: 429 }).code, "browser-busy");
  assert.equal(c({ error: "script" }).code, "browser-no-answer");
});

test("errors of the browser extension → codes (synonyms), unknown text → a per-tool fallback", () => {
  const cases = {
    "Browser extension is not connected. Please ensure the extension is installed": "browser-not-connected",
    "No browsers are connected": "browser-not-running",
    "Could not establish connection. Receiving end does not exist.": "browser-reconnect",
    "No tab with id: 123": "browser-tab-gone",
    "Tab 55 was closed": "browser-tab-gone",
    "Cannot access a chrome:// URL": "browser-tab-wrong-site",
    "Permission denied for this site": "browser-site-permission",
    "Claude in Chrome is disabled by your organization's policy": "browser-policy",
    "A dialog is blocking the page (alert)": "browser-dialog",
    "listen EADDRINUSE: address already in use \\\\.\\pipe\\claude-mcp-browser-bridge": "browser-not-connected",
    "Request timed out": "browser-no-answer",
  };
  for (const [text, code] of Object.entries(cases)) assert.deepEqual(G.classifyBrowserError(text), { code, known: true }, text);
  assert.deepEqual(G.classifyBrowserError("something odd", "mcp__claude-in-chrome__tabs_context_mcp"), { code: "browser-not-connected", known: false });
  assert.deepEqual(G.classifyBrowserError("something odd", JS), { code: "browser-no-answer", known: false });
});

test("environment: where the extension cannot work (WSL, API key, cloud providers, remote); never a false 'yes'", () => {
  const env = (e, platform = "linux", kernel = "") => G.browserEnvironment(e, { platform, readText: () => kernel });
  assert.equal(env({ WSL_DISTRO_NAME: "Ubuntu" }).code, "browser-unavailable-wsl");
  assert.equal(env({}, "linux", "5.15.0-microsoft-standard-WSL2").code, "browser-unavailable-wsl");
  assert.equal(env({}, "linux", "6.1.0-generic").supported, "unknown");
  assert.equal(env({ WSL_DISTRO_NAME: "Ubuntu" }, "win32").supported, "unknown", "WSL variables mean nothing on Windows itself");
  assert.equal(env({ CLAUDE_CODE_USE_BEDROCK: "1" }, "darwin").code, "browser-unavailable-provider");
  assert.equal(env({ CLAUDE_CODE_USE_FOUNDRY: "true" }, "win32").code, "browser-unavailable-provider");
  assert.equal(env({ ANTHROPIC_API_KEY: "x" }, "darwin").code, "browser-unavailable-apikey");
  assert.equal(env({ CLAUDE_CODE_REMOTE: "true" }, "linux").code, "browser-unavailable-remote");
  assert.equal(env({}, "win32").supported, "unknown");
  assert.equal(G.isPersonalAccount("a@outlook.com"), true);
  assert.equal(G.isPersonalAccount("a@contoso.com"), false);
  assert.equal(G.isLoginUrl("https://login.microsoftonline.com/common/oauth2"), true);
  assert.equal(G.isLoginUrl("https://dev.azure.com/contoso"), false);
});

test("organization option: URLs reduced to the name; anything else refused before it reaches a command line", async () => {
  const ok = { contoso: "contoso", "https://dev.azure.com/contoso/Payments/_boards": "contoso", "dev.azure.com/contoso/": "contoso", "contoso.visualstudio.com": "contoso", "https://user@dev.azure.com/contoso/p/_git/r": "contoso", " /contoso/ ": "contoso", "my-org-2": "my-org-2" };
  for (const [v, org] of Object.entries(ok)) assert.equal(normalizeOrg(v).org, org, v);
  assert.equal(normalizeOrg("https://dev.azure.com/contoso").corrected, true);
  assert.equal(normalizeOrg("contoso").corrected, false);
  for (const bad of ["con toso", "contoso&calc", "a|b", "-bad", "bad-", "x".repeat(51), "\"; rm -rf /"]) {
    assert.equal(normalizeOrg(bad).org, null, bad);
    assert.ok(normalizeOrg(bad).problem, bad);
  }
  assert.deepEqual(normalizeOrg("${user_config.ado_org}"), { org: null, raw: "", corrected: false, problem: null }, "never saved = unset");
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "ado-mcp.mjs")], { env: { ...process.env, IPAYOUT_ADO_ORG: "x & calc", IPAYOUT_DATA_DIR: DATA }, encoding: "utf8", input: "" });
  assert.equal(r.status, 1, "the launcher stops before starting anything");
  assert.match(r.stderr, /not an organization name/);
  const { checkPrereqs } = await import("../scripts/lib/prereqs.mjs");
  const item = checkPrereqs({ org: null, orgOption: normalizeOrg("x & y") }).find((c) => c.name === "Azure DevOps organization");
  assert.equal(item.code, "org-invalid");
});

// ------------------------------------------------------------------ the hook shows guidance to the user
test("hook: a browser tool error in ipayout work → the user sees one action; elsewhere → nothing", () => {
  const { input } = script("projects");
  const out = failPost("err-1", JS, input, "Browser extension is not connected");
  assert.match(userText(out), /Type \/chrome/);
  const json = hookOutput("PostToolUseFailure", out);
  assert.match(json.hookSpecificOutput.additionalContext, /End your turn now/);
  const other = failPost("err-2", JS, { action: "javascript_exec", text: "document.title", tabId: 1 }, "No tab with id: 1");
  assert.equal(other.guidance.length, 0, "Claude in Chrome on other sites is not ipayout's business");
  const unknown = failPost("err-3", JS, input, "zzz unheard-of failure");
  assert.equal(unknown.guidance[0].code, "browser-no-answer");
  assert.match(readFileSync(join(DATA, "diagnostics", "browser-errors.log"), "utf8"), /unheard-of/, "kept for the plugin owner");
});

test("hook: failed reads → wrong account / sign-in page; repeated slips escalate; a good read resets", () => {
  const sid = "ans-1";
  const { p, input } = script("projects");
  const wrong = post(sid, JS, input, answer(p, { ok: false, error: "signed-out", status: 401, message: "TF400813: The user 'dana@fabrikam.com' is not authorized to access this resource." }));
  assert.match(userText(wrong), /signed in to Azure DevOps as dana@fabrikam\.com/);
  const login = () => post(sid, JS, input, answer(p, { ok: false, error: "not-azure-devops", at: "https://login.microsoftonline.com" }));
  assert.match(userText(login()), /sign in with your work account/);
  assert.equal(login().guidance[0].code, "browser-signin-needed");
  assert.equal(login().guidance[0].code, "browser-still-failing", "the third time: try again or use the Microsoft sign-in");
  post(sid, JS, input, answer(p, { ok: true, data: [{ id: "11111111-1111-4111-8111-111111111111", name: "Payments" }] }));
  assert.equal(login().guidance[0].code, "browser-signin-needed", "a successful read resets the count");
  const none = post(sid, JS, input, { content: [{ type: "text", text: "undefined" }] });
  assert.equal(none.guidance[0].code, "browser-no-answer");
  assert.equal(userText(none), "", "Claude retries by itself first — the user is not bothered");
});

test("hook: the browser account — personal account, no projects; navigating into the sign-in page", () => {
  const sid = "acct-1";
  const me = script("me");
  assert.match(userText(post(sid, JS, me.input, answer(me.p, { ok: true, data: { name: "Dana", email: "dana@outlook.com" } }))), /personal Microsoft account \(dana@outlook\.com\)/);
  post(sid, JS, me.input, answer(me.p, { ok: true, data: { name: "Dana", email: "dana@contoso.com" } }));
  const pr = script("projects");
  assert.match(userText(post(sid, JS, pr.input, answer(pr.p, { ok: true, data: [] }))), /no projects for dana@contoso\.com/);
  const nav = post(sid, `${B.BROWSER}navigate`, { url: "https://dev.azure.com/contoso", tabId: 9 }, { content: [{ type: "text", text: JSON.stringify({ tabId: 9, url: "https://login.microsoftonline.com/organizations/oauth2/authorize" }) }] });
  assert.equal(nav.guidance[0]?.code, "browser-signin-needed");
});

test("hook: the Microsoft sign-in for changes must be the browser's account; sign-in errors explained", () => {
  const sid = "who-1";
  const me = script("me");
  post(sid, JS, me.input, answer(me.p, { ok: true, data: { name: "Dana", email: "dana@contoso.com" } }));
  const whoami = (email) => post(sid, ado("core_whoami"), {}, { content: [{ type: "text", text: JSON.stringify({ kind: "ipayout-whoami", name: "X", email }) }] });
  assert.match(userText(whoami("bob@contoso.com")), /browser as dana@contoso\.com, but the Microsoft sign-in for changes is bob@contoso\.com/);
  assert.equal(whoami("Dana@Contoso.com").guidance.length, 0, "same account (any letter case)");
  const consent = failPost("who-2", ado("core_list_projects"), {}, "AADSTS65001: The user or administrator has not consented to use the application");
  assert.match(userText(consent), /approve the Azure DevOps sign-in once/);
  const notFound = failPost("who-2", ado("wit_work_item"), { action: "get", id: 1 }, "TF401232: Work item 1 does not exist");
  assert.equal(notFound.guidance.length, 0, "ordinary Azure DevOps answers are not sign-in problems");
});

test("stuck Microsoft sign-in: the guard notes the first call, the hook clears it; an interrupted one is explained once", () => {
  const sid = "stuck-1";
  B.updateBrowserState(DATA, sid, () => ({ pendingAdo: { tool: "core_list_projects", at: new Date(Date.now() - 60_000).toISOString() } }));
  assert.equal(stuckSignIn({ session_id: sid }, { dataDir: DATA }).tool, "core_list_projects");
  assert.equal(stuckSignIn({ session_id: sid }, { dataDir: DATA }), null, "shown once");
  B.updateBrowserState(DATA, sid, () => ({ pendingAdo: { tool: "x", at: new Date().toISOString() } }));
  assert.equal(stuckSignIn({ session_id: sid }, { dataDir: DATA }), null, "still within 20 s");
  assert.equal(stuckSignIn({ session_id: "nobody" }, { dataDir: DATA }), null);
  B.updateBrowserState(DATA, sid, () => ({ pendingAdo: { tool: "core_list_projects", at: new Date(Date.now() - 60_000).toISOString() } }));
  const out = handlePostToolUse({ session_id: sid, hook_event_name: "PostToolUseFailure", tool_name: ado("core_list_projects"), tool_input: {}, error: "interrupted", is_interrupt: true }, loadSettings());
  assert.equal(out.guidance[0]?.code, "ado-signin-stuck");
  assert.equal(B.readTabs(DATA, sid).pendingAdo, null);
  post(sid, ado("core_list_projects"), {}, { content: [{ type: "text", text: "[]" }] });
  assert.equal(B.readTabs(DATA, sid).adoOk, true, "a successful call proves the sign-in works");
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "prompt.mjs")], { input: JSON.stringify({ session_id: "no-file" }), encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: DATA } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "", "every prompt in every project: silent without ipayout state");
});

// ------------------------------------------------------------------ guard hardening
test("allow-list: every tool and action of the pinned Microsoft server is classified; unknown ones are not", () => {
  const fixture = JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", "ado-mcp-2.11.1-tools.json"), "utf8"));
  const unknown = [];
  for (const [name, actions] of Object.entries(fixture)) {
    if (name.startsWith("_")) continue;
    for (const a of actions || [undefined]) if (classifyAdo(name, a) === "unknown") unknown.push(`${name} ${a || ""}`);
  }
  assert.deepEqual(unknown, []);
  assert.equal(classifyAdo("wit_backlog", "reorder"), "never");
  assert.equal(classifyAdo("pipelines_run", "list"), "read");
  assert.equal(classifyAdo("repo_pull_request_write", "vote"), "never");
  assert.equal(classifyAdo(ado("repo_file_write"), "create"), "write");
  assert.equal(classifyAdo("wit_work_item", "delete"), "unknown", "a new action of a read tool");
  assert.equal(classifyAdo("wit_delete_work_item", undefined), "unknown", "a new tool");
  assert.ok(Object.keys(ADO_TOOLS).includes("core_whoami"));
});

test("guard boot: a guard that cannot load blocks the plugin's tools and ipayout work, nothing else", () => {
  const dir = join(tmp, "broken");
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(ROOT, "scripts", "guard-boot.mjs"), join(dir, "guard-boot.mjs")); // no guard.mjs next to it
  const run = (data) => spawnSync(process.execPath, [join(dir, "guard-boot.mjs")], { input: JSON.stringify(data), encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: DATA } });
  const plugin = run({ session_id: "b1", tool_name: ado("repo_file_write"), tool_input: {} });
  assert.equal(plugin.status, 2);
  assert.match(plugin.stderr, /missing or blocked/);
  assert.equal(run({ session_id: "b1", tool_name: "Bash", tool_input: { command: "ls" } }).status, 0, "the user's other work goes on");
  writeSession(DATA, "b2", { org: ORG, project: "Payments" });
  assert.equal(run({ session_id: "b2", tool_name: "Bash", tool_input: { command: "ls" } }).status, 2, "during ipayout work everything stops safely");
  assert.equal(mustBlock({ tool_name: "Edit", session_id: "zz" }, DATA), false);
  const ok = spawnSync(process.execPath, [join(ROOT, "scripts", "guard-boot.mjs")], { input: JSON.stringify({ session_id: "b3", tool_name: "Bash", tool_input: { command: "ls" }, cwd: tmp }), encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: DATA } });
  assert.equal(ok.status, 0, "the real guard loads and runs");
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  const pre = hooks.PreToolUse.find((e) => e.matcher === "mcp__plugin_ipayout_.*").hooks[0];
  assert.equal(pre.onFailure, "block", "a timed-out or crashed guard never lets the plugin's tools through");
  assert.ok(hooks.PreToolUse.every((e) => e.hooks[0].args[0].endsWith("/scripts/guard-boot.mjs")));
});

test("guard: secrets in notebook cells are refused like in any file", () => {
  writeSession(DATA, "nb-1", { org: ORG, project: "Payments" });
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "guard-boot.mjs")], { input: JSON.stringify({ session_id: "nb-1", cwd: tmp, tool_name: "NotebookEdit", tool_input: { notebook_path: join(tmp, "n.ipynb"), new_source: `${secrets.rsaKeyHeader}\nabc` } }), encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: DATA } });
  assert.equal(r.status, 2, r.stderr);
});

test("session files older than 7 days are swept at session start (SessionEnd's time budget is short)", () => {
  const dir = join(DATA, "sessions");
  writeSession(DATA, "old-1", { org: ORG, project: "P" });
  B.updateBrowserState(DATA, "old-1", () => ({ account: "a@b.c" }));
  writeSession(DATA, "current", { org: ORG, project: "P" });
  const old = (Date.now() - 9 * 86_400_000) / 1000;
  for (const f of ["old-1.json", "old-1.browser.json", "current.json"]) utimesSync(join(dir, f), old, old);
  assert.equal(sweepSessions(DATA, "current"), 1);
  assert.equal(existsSync(join(dir, "old-1.json")) || existsSync(join(dir, "old-1.browser.json")), false);
  assert.ok(existsSync(join(dir, "current.json")), "never the running session");
});

// ------------------------------------------------------------------ the factory server
test("factory: protocol version negotiated, every array typed, read-only tools marked, guidance tool, version in answers", async () => {
  assert.equal(negotiateProtocol("2025-06-18"), "2025-06-18");
  assert.equal(negotiateProtocol("2099-01-01"), "2025-11-25");
  assert.equal(negotiateProtocol(undefined), "2025-11-25");
  for (const t of toolList()) {
    for (const [k, v] of Object.entries(t.inputSchema.properties)) if (v?.type === "array") assert.ok(v.items, `${t.name}.${k}: items`);
    assert.equal(t.annotations.readOnlyHint, READ_ONLY_TOOLS.has(t.name));
  }
  for (const n of READ_ONLY_TOOLS) assert.ok(TOOLS[n], `${n} exists`);
  const g = TOOLS.guidance.run({ code: "browser-not-connected" });
  assert.match(g.text, /\/chrome/);
  assert.throws(() => TOOLS.guidance.run({ code: "nope" }), /code must be/);
  const lines = spawnSync(process.execPath, [join(ROOT, "scripts", "factory-mcp.mjs")], {
    input: [{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2099-01-01" } }, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "session_get", arguments: {} } }].map((m) => JSON.stringify(m)).join("\n") + "\n",
    encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: DATA }, timeout: 10_000,
  }).stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.find((l) => l.id === 1).result.protocolVersion, "2025-11-25");
  const body = JSON.parse(lines.find((l) => l.id === 2).result.content[0].text);
  assert.ok(body.pluginVersion, "the version check works with every tool");
  assert.match(body.next, /no-session|ipayout:start/);
  // the audit hook shows a skill-found situation to the user
  const shown = post("fac-1", "mcp__plugin_ipayout_factory__guidance", { code: "browser-not-connected" }, { content: [{ type: "text", text: JSON.stringify(g) }] });
  assert.match(userText(shown), /\/chrome/);
});

// ------------------------------------------------------------------ the eval suite (claude plugin eval, run by hand)
test("eval suite: documented keys only, mocks = the plugin's own guidance, graders name real tools", async () => {
  const { frontmatter } = await import("./frontmatter.mjs");
  const EV = join(ROOT, "evals");
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (e.name !== "results") walk(p); } else if (e.name.endsWith(".md") && e.name !== "README.md") files.push(p); } };
  walk(EV);
  const keys = {
    prompt: ["schema_version", "name", "description", "tags", "plugins", "runs", "expected_outcome", "model", "max_turns", "timeout_seconds", "allowed_tools", "disallowed_tools", "append_system_prompt", "env"],
    grader: ["type", "weight", "arm", "pattern", "flags", "match", "target", "tool", "input_match", "min", "max", "before", "after", "path", "exists", "criteria", "focus", "baseline_file"],
    mock: ["type", "expect", "error", "abort_when", "tools"],
  };
  const read = (p) => readFileSync(p, "utf8").replace(/\n {2}\S[^\n]*/g, ""); // nested YAML (env, expect) is not a key
  for (const p of files) {
    const kind = p.endsWith("prompt.md") ? "prompt" : p.includes(`${join("graders", "")}`) ? "grader" : "mock";
    const fm = frontmatter(read(p), p);
    for (const k of Object.keys(fm)) assert.ok(keys[kind].includes(k), `${p}: unknown ${kind} key ${k} (an unknown key fails the eval run)`);
    const text = readFileSync(p, "utf8");
    for (const [, t] of text.matchAll(/mcp__plugin_ipayout_factory__([a-z_]+)/g)) assert.ok(TOOLS[t], `${p}: factory tool ${t}`);
    if (kind === "mock") {
      const tool = p.split(/[\\/]/).pop().replace(/\.md$/, "");
      assert.ok(TOOLS[tool], `${p}: mocks a factory tool that does not exist`);
      if (tool === "guidance") {
        const body = JSON.parse(text.split(/\n---\n/)[1]);
        assert.deepEqual(body, G.guide(body.code), `${p}: regenerate the mock — the guidance text changed`);
      }
    }
    if (kind === "prompt") for (const [, k] of text.matchAll(/^\s{2}(\w+):/gm)) assert.match(k, /^EVAL_[A-Z0-9_]*$/, `${p}: env keys must be EVAL_*`);
  }
  assert.ok(files.some((p) => p.endsWith("prompt.md")), "the suite has cases");
  assert.match(readFileSync(join(ROOT, "..", "..", ".gitignore"), "utf8"), /evals\/results\//);
});

test("hook: page text that says 'Access denied' is not mistaken for an extension error", () => {
  const sid = "page-1";
  B.updateBrowserState(DATA, sid, () => ({ readAt: new Date().toISOString(), tabs: { 3: "https://dev.azure.com/contoso/_settings" }, last: "3" }));
  const page = post(sid, `${B.BROWSER}get_page_text`, { tabId: 3 }, { content: [{ type: "text", text: "Access denied. You need Project Collection Administrator permission." }] });
  assert.equal(page.guidance.length, 0);
  const tabs = post(sid, `${B.BROWSER}tabs_context_mcp`, {}, { content: [{ type: "text", text: "Error: No tab available" }] });
  assert.equal(tabs.guidance[0]?.code, "browser-tab-gone", "the extension's own error, reported as content");
});
