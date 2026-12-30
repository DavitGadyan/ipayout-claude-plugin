// Claude sets ipayout up itself (6.1): the plugin's tools load even without an organization, the organization is
// found on this computer or asked and saved by Claude (with the user's confirmation), and the browser step knows which
// browsers exist and whether the Claude extension is in them — so no command ends with "go to Configure".
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";

const tmp = mkdtempSync(join(tmpdir(), "ipayout-setup-"));
const DATA = join(tmp, "data");
const OPEN = join(tmp, "open-folder"); // the folder Claude was opened in
Object.assign(process.env, { IPAYOUT_DATA_DIR: DATA, IPAYOUT_WORKSPACE: join(tmp, "ws"), IPAYOUT_ADO_ORG: "", CLAUDE_PLUGIN_OPTION_ADO_ORG: "", CLAUDE_PROJECT_DIR: OPEN });
const gitConfig = (dir, url) => { mkdirSync(join(dir, ".git"), { recursive: true }); writeFileSync(join(dir, ".git", "config"), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`); };
gitConfig(OPEN, "https://contoso@dev.azure.com/contoso/Payments/_git/payouts");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { loadSettings, readSavedOrg } = await import("../scripts/lib/settings.mjs");
const { orgFromRemote, findOrgCandidates } = await import("../scripts/lib/org-detect.mjs");
const { detectBrowsers, openCommand, EXTENSION_ID } = await import("../scripts/lib/browser-detect.mjs");
const { pluginId, saveOptions } = await import("../scripts/lib/configure.mjs");
const { TOOLS } = await import("../scripts/factory-mcp.mjs");
const { confirmOrg } = await import("../scripts/guard.mjs");
const { handlePostToolUse, hookOutput } = await import("../scripts/audit.mjs");
const G = await import("../scripts/lib/guidance.mjs");

// ------------------------------------------------------------------ the regression: tools vanished without an organization
test("no server or hook depends on a REQUIRED option (Claude Code does not start a server whose required option is empty)", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "plugin.json"), "utf8"));
  const required = Object.entries(manifest.userConfig || {}).filter(([, o]) => o.required).map(([k]) => k);
  for (const f of [".mcp.json", join("hooks", "hooks.json")]) {
    const text = readFileSync(join(ROOT, f), "utf8");
    for (const [, key] of text.matchAll(/\$\{user_config\.(\w+)\}/g)) assert.ok(!required.includes(key), `${f} uses the required option ${key}: without it, Claude Code would not start the server — and ipayout could not even say what is missing`);
  }
  assert.equal(manifest.userConfig.ado_org.required, false);
});

// ------------------------------------------------------------------ the organization: found, offered, saved
test("organization found in Azure Repos remotes (https, ssh, old visualstudio.com), never in other hosts", () => {
  const ok = {
    "https://contoso@dev.azure.com/contoso/Payments/_git/payouts": "contoso",
    "https://dev.azure.com/my-org/P/_git/r": "my-org",
    "git@ssh.dev.azure.com:v3/fabrikam/Proj/repo": "fabrikam",
    "ssh://git@ssh.dev.azure.com/v3/fabrikam/Proj/repo": "fabrikam",
    "https://oldco.visualstudio.com/Proj/_git/repo": "oldco",
    "https://oldco.visualstudio.com/DefaultCollection/Proj/_git/repo": "oldco",
    "oldco@vs-ssh.visualstudio.com:v3/oldco/Proj/repo": "oldco",
  };
  for (const [url, org] of Object.entries(ok)) assert.equal(orgFromRemote(url), org, url);
  for (const url of ["https://github.com/contoso/repo.git", "git@github.com:contoso/repo.git", "https://evil.com/dev.azure.com/x/", "https://dev.azure.com/a&b/p/_git/r", ""]) assert.equal(orgFromRemote(url), null, url);
});

test("organization candidates: the open folder first, then repositories inside it, the Azure CLI, earlier use; at most 4", () => {
  const home = join(tmp, "home");
  gitConfig(join(OPEN, "billing"), "git@ssh.dev.azure.com:v3/fabrikam/Billing/billing");
  gitConfig(join(OPEN, "site"), "https://github.com/someone/site.git");
  gitConfig(join(OPEN, "dup"), "https://dev.azure.com/CONTOSO/Other/_git/x"); // same organization, other letter case
  mkdirSync(join(home, ".azure", "azuredevops"), { recursive: true });
  writeFileSync(join(home, ".azure", "azuredevops", "config"), "[defaults]\norganization = https://dev.azure.com/azcli-org/\n");
  mkdirSync(join(DATA, "index"), { recursive: true });
  writeFileSync(join(DATA, "index", "earlier.json"), "{}");
  writeFileSync(join(DATA, "index", "earlier.summaries.json"), "{}");
  const found = findOrgCandidates({ dirs: [OPEN, join(tmp, "missing")], dataDir: DATA, home });
  assert.deepEqual(found.map((c) => c.org), ["contoso", "fabrikam", "azcli-org", "earlier"]);
  assert.match(found[0].from, /open folder/);
  assert.match(found[1].from, /billing/);
  assert.equal(findOrgCandidates({ dirs: [OPEN], dataDir: DATA, home, max: 2 }).length, 2);
  assert.deepEqual(findOrgCandidates({ dirs: [join(tmp, "nothing")], home: join(tmp, "nohome") }), [], "nothing found → Claude asks in one line");
});

test("the saved organization counts only while the plugin option is empty (or not an organization name)", () => {
  const d = mkdtempSync(join(tmpdir(), "ipayout-org-"));
  const env = (org) => ({ IPAYOUT_DATA_DIR: d, IPAYOUT_ADO_ORG: org });
  assert.equal(loadSettings(env("")).org, null);
  writeFileSync(join(d, "org.json"), JSON.stringify({ org: "saved-org" }));
  assert.deepEqual([loadSettings(env("")).org, loadSettings(env("")).orgOption.source], ["saved-org", "saved"]);
  assert.deepEqual([loadSettings(env("option-org")).org, loadSettings(env("option-org")).orgOption.source], ["option-org", "option"], "the user's or company's option wins");
  const bad = loadSettings(env("x & y")).orgOption;
  assert.deepEqual([bad.org, bad.source, bad.ignored], ["saved-org", "saved", "x & y"], "a broken option gives way to the name the user gave Claude");
  writeFileSync(join(d, "org.json"), JSON.stringify({ org: "a & calc" }));
  assert.equal(loadSettings(env("")).org, null, "a tampered file never reaches a command line");
});

test("factory: status offers the organizations found; org_set saves the user's choice and returns the next step", () => {
  const st = TOOLS.status.run();
  assert.equal(st.prerequisites.find((p) => p.name === "Azure DevOps organization").code, "org-missing");
  assert.equal(st.organizationCandidates[0].org, "contoso");
  assert.match(st.organization, /Claude asks/);
  assert.throws(() => TOOLS.org_set.run({ org: "con toso" }), /not an organization name/);
  const r = TOOLS.org_set.run({ org: "https://dev.azure.com/contoso/Payments/_boards" });
  assert.equal(r.org, "contoso");
  assert.equal(readSavedOrg(DATA), "contoso");
  assert.equal(r.savedInPluginOption, false, "a development copy has no plugin id: the saved copy is what counts");
  assert.equal(r.guidance.code, "org-saved");
  assert.match(r.guidance.text, /contoso[\s\S]*\/reload-plugins/);
  const after = TOOLS.status.run();
  assert.equal(after.organization, "contoso", "the factory uses it at once — no restart");
  assert.equal(after.organizationCandidates, undefined);
  assert.match(after.organizationSource, /org_set/);
  assert.equal(after.browser.azureDevOps, "https://dev.azure.com/contoso");
});

test("guard: Claude Code asks the user to confirm the exact organization; a non-name is refused", () => {
  assert.match(confirmOrg({ org: "https://dev.azure.com/contoso/x" }).ask, /ORGANIZATION → contoso[\s\S]*https:\/\/dev\.azure\.com\/contoso[\s\S]*Allow\?/);
  assert.equal(typeof confirmOrg({ org: "a & calc" }), "string");
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "guard.mjs")], { input: JSON.stringify({ session_id: "s-org", cwd: tmp, tool_name: "mcp__plugin_ipayout_factory__org_set", tool_input: { org: "contoso" } }), encoding: "utf8", env: process.env });
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "ask");
});

test("hook: the user sees the next step org_set returns (reload the plugins once)", () => {
  const g = G.guide("org-saved", { org: "contoso" });
  const out = handlePostToolUse({ session_id: "s-org", hook_event_name: "PostToolUse", tool_name: "mcp__plugin_ipayout_factory__org_set", tool_input: { org: "contoso" }, tool_response: { content: [{ type: "text", text: JSON.stringify({ org: "contoso", guidance: g, next: g.claude }) }] } }, loadSettings());
  assert.match(hookOutput("PostToolUse", out).systemMessage, /\/reload-plugins/);
});

test("saving the plugin option: through `claude plugin configure`, the value on stdin only; best effort", () => {
  assert.equal(pluginId(posix.join("/Users/a/.claude/plugins/cache/ipayout-tools/ipayout/6.1.0")), "ipayout@ipayout-tools");
  assert.equal(pluginId(win32.join("C:\\Users\\a\\.claude\\plugins\\cache\\ipayout-tools\\ipayout\\6.1.0")), "ipayout@ipayout-tools");
  assert.equal(pluginId("/Users/a/src/ipayout-claude-plugin/plugins/ipayout"), null);
  const calls = [];
  const fake = (status, extra = {}) => (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { status, stdout: "", stderr: status ? "Unknown command configure" : "", ...extra }; };
  assert.deepEqual(saveOptions({ ado_org: "contoso" }, { id: "ipayout@ipayout-tools", platform: "win32", run: fake(0) }), { saved: true });
  assert.deepEqual(calls[0].args, ["plugin", "configure", "ipayout@ipayout-tools", "--values-stdin"]);
  assert.equal(calls[0].opts.input, "{\"ado_org\":\"contoso\"}");
  assert.equal(calls[0].opts.shell, true, "claude.cmd on Windows");
  assert.equal(saveOptions({ ado_org: "contoso" }, { id: "ipayout@x", platform: "darwin", run: fake(1) }).saved, false);
  assert.match(saveOptions({ ado_org: "c" }, { id: "ipayout@x", run: fake(null, { error: new Error("spawn claude ENOENT") }) }).why, /not on this computer's PATH/);
  assert.equal(saveOptions({ ado_org: "a\nb" }, { id: "ipayout@x", run: fake(0) }).saved, false);
  assert.equal(saveOptions({ ado_org: "c" }, { id: null }).saved, false);
});

// ------------------------------------------------------------------ the browser: which browsers, is the extension in one
test("browsers and the Claude extension are found per system (profiles only; leftover folders do not count)", () => {
  const files = new Set();
  const dirs = {};
  const put = (path, children = []) => { files.add(path); dirs[path] = children; };
  const exists = (p) => files.has(p);
  const list = (d) => dirs[d] || [];
  // Windows: Edge with the extension in Profile 2, Chrome without, Opera (one profile), Brave folder without profiles
  const env = { LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local", APPDATA: "C:\\Users\\a\\AppData\\Roaming" };
  const W = (...p) => win32.join(...p);
  const edge = W(env.LOCALAPPDATA, "Microsoft", "Edge", "User Data");
  put(edge, ["Default", "Profile 2", "System Profile", "Crashpad"]);
  put(W(edge, "Profile 2", "Extensions", EXTENSION_ID));
  const chrome = W(env.LOCALAPPDATA, "Google", "Chrome", "User Data");
  put(chrome, ["Default"]);
  const opera = W(env.APPDATA, "Opera Software", "Opera Stable");
  put(opera); put(W(opera, "Preferences"));
  put(W(env.LOCALAPPDATA, "BraveSoftware", "Brave-Browser", "User Data"), []);
  // node's path.join uses the host separator; the detector must too, so compare on this host's form
  const host = (p) => p.split("\\").join(join("a", "b").includes("\\") ? "\\" : "/");
  const hostFiles = new Set([...files].map(host));
  const hostDirs = Object.fromEntries(Object.entries(dirs).map(([k, v]) => [host(k), v]));
  const found = detectBrowsers({ platform: "win32", env, exists: (p) => hostFiles.has(host(p)), list: (d) => hostDirs[host(d)] || [] });
  assert.deepEqual(found, [
    { id: "edge", name: "Microsoft Edge", extension: true },
    { id: "chrome", name: "Google Chrome", extension: false },
    { id: "opera", name: "Opera", extension: false },
  ]);
  // macOS and Linux locations
  const mac = detectBrowsers({ platform: "darwin", home: "/Users/a", exists: (p) => p === join("/Users/a", "Library", "Application Support", "Google", "Chrome") || p.endsWith(join("Default", "Extensions", EXTENSION_ID)), list: () => ["Default"] });
  assert.deepEqual(mac, [{ id: "chrome", name: "Google Chrome", extension: true }]);
  const linux = detectBrowsers({ platform: "linux", home: "/home/a", env: {}, exists: (p) => p === join("/home/a", ".config", "microsoft-edge"), list: () => ["Default"] });
  assert.deepEqual(linux, [{ id: "edge", name: "Microsoft Edge", extension: false }]);
  assert.deepEqual(detectBrowsers({ platform: "win32", env, exists: () => false }), []);
});

test("the install page opens in the chosen browser; only ipayout's own addresses", async () => {
  const url = `https://chromewebstore.google.com/detail/claude/${EXTENSION_ID}`;
  assert.deepEqual(openCommand(url, "edge", "win32"), { cmd: "cmd.exe", args: ["/d", "/c", "start", "\"\"", "msedge", url] });
  assert.deepEqual(openCommand(url, null, "win32"), { cmd: "cmd.exe", args: ["/d", "/c", "start", "\"\"", url] });
  assert.deepEqual(openCommand(url, "chrome", "darwin"), { cmd: "open", args: ["-a", "Google Chrome", url] });
  assert.deepEqual(openCommand(url, null, "darwin"), { cmd: "open", args: [url] });
  assert.deepEqual(openCommand(url, "edge", "linux"), { cmd: "microsoft-edge", args: [url] });
  assert.deepEqual(openCommand(url, null, "linux"), { cmd: "xdg-open", args: [url] });
  for (const bad of ["https://dev.azure.com/a&calc", "file:///etc/passwd", "https://x.com/a b", "javascript:alert(1)"]) assert.throws(() => openCommand(bad, "edge", "win32"), /not a page/);
  await assert.rejects(TOOLS.open_page.run({ page: "other" }), /page must be/);
  await assert.rejects(TOOLS.open_page.run({ page: "extension", browser: "netscape" }), /browser must be one of/);
});

test("the next browser step follows what the computer shows", () => {
  const st = TOOLS.status.run();
  assert.ok(Array.isArray(st.browser.detected));
  assert.match(st.browser.next, /browser-none|open_page|browser-not-connected|cannot work here/);
  for (const code of ["browser-extension-missing", "browser-none", "org-saved", "org-configure", "ado-reconnect"]) assert.ok(G.CATALOGUE[code], code);
  assert.match(G.guide("browser-extension-missing", { browser: "Microsoft Edge" }).text, /Microsoft Edge[\s\S]*Allow extensions from other stores/);
});

// ------------------------------------------------------------------ skills: Claude does it, the user is not sent away
test("skills: start and setup fix what is missing themselves; no command sends the user to Configure for the organization", () => {
  const read = (p) => readFileSync(join(ROOT, p), "utf8");
  const start = read("skills/start/SKILL.md");
  const setup = read("skills/setup/SKILL.md");
  const conv = read("reference/CONVENTIONS.md");
  assert.match(conv, /## Fix it, don't send the user away/);
  assert.match(start, /org_set[\s\S]*reload-plugins/);
  assert.match(start, /open_page/);
  assert.match(setup, /\*\*Called by a command\*\*/);
  assert.match(setup, /organizationCandidates[\s\S]*org_set/);
  assert.match(setup, /browser\.detected[\s\S]*open_page/);
  for (const code of ["org-missing", "org-invalid", "org-not-found", "ado-org-unknown"]) assert.doesNotMatch(G.guide(code, { org: "x", value: "y" }).text, /Configure|new session/, `${code}: Claude asks and saves it`);
  // the launcher without any organization: stops at once and points to /ipayout:start
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "ado-mcp.mjs")], { env: { ...process.env, IPAYOUT_ADO_ORG: "", IPAYOUT_DATA_DIR: mkdtempSync(join(tmpdir(), "ipayout-none-")) }, encoding: "utf8", input: "" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\/ipayout:start/);
});
