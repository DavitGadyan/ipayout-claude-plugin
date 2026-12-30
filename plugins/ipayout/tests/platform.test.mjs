// Behaviour on Windows, macOS and Linux, checked on any computer: the path rules take `win` explicitly (Node's path.win32), and the
// workspace tests use real git. The same suite also runs on Windows in CI (.github/workflows/test.yml).
// Covers the 5.6.3 Windows report: imports refused, delivery placeholder, long paths, half-created workspaces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inAllowedFolders, mentionsPath, relInside, repoFileTarget } from "../scripts/lib/paths.mjs";

const WIN = { win: true };
const WT = "C:\\Users\\Dev\\ipayout-work\\i-payout\\.ipayout\\w\\wi178-20261228164314";

test("import on Windows: repository files land inside the workspace (5.6.3 refused all of them)", () => {
  assert.equal(repoFileTarget(WT, "/NetCoreTest/Startup.cs", WIN), `${WT}\\NetCoreTest\\Startup.cs`);
  assert.equal(repoFileTarget(WT, "/NetCoreTest/wwwroot/hi.html", WIN), `${WT}\\NetCoreTest\\wwwroot\\hi.html`);
  assert.equal(repoFileTarget(WT, "README.md", WIN), `${WT}\\README.md`);
  assert.equal(repoFileTarget(WT, "/.ipayout.json", WIN), `${WT}\\.ipayout.json`, "dot files are fine");
  assert.equal(repoFileTarget(WT, "/src/..data/x.txt", WIN), `${WT}\\src\\..data\\x.txt`, "a name starting with .. is not a parent folder");
});

test("import on Windows: escapes, .git and Windows-only tricks are refused", () => {
  for (const bad of [
    "/../x.txt", "/a/../../x.txt", "/..", "/", "", "/..\\..\\x.txt", "/src\\..\\..\\x",
    "/.git/config", "/.GIT/hooks/pre-commit", "/.git./config", "/.git /config", "/GIT~1/config", "/sub/.git/config",
    "/a.txt:secret", "/C:/Windows/win.ini", "/x\u0000.txt",
    "/src/a.cs.", "/src/a.cs ", "/CON", "/src/NUL.cs", "/com1.txt", "/src/x::$DATA",
  ]) assert.throws(() => repoFileTarget(WT, bad, WIN), /refusing/, bad);
});

test("import on macOS/Linux keeps the same rules", () => {
  const wt = "/home/dev/ws/.ipayout/w/wi1-20260101000000";
  assert.equal(repoFileTarget(wt, "/src/app.js", { win: false }), `${wt}/src/app.js`);
  for (const bad of ["/../../escape.txt", "/.git/config", "/.Git/config", "/sub/.git/HEAD", "/a\\b"]) {
    assert.throws(() => repoFileTarget(wt, bad, { win: false }), /refusing/, bad);
  }
});

test("inside-the-workspace checks on Windows ignore letter case and slash style, not folder boundaries", () => {
  assert.equal(relInside(WT, `${WT}\\NetCoreTest\\a.cs`, WIN), "NetCoreTest/a.cs");
  assert.equal(relInside(WT, WT.toLowerCase().replaceAll("\\", "/") + "/NetCoreTest/a.cs", WIN), "NetCoreTest/a.cs");
  assert.equal(relInside(WT, `${WT}2\\a.cs`, WIN), null, "a sibling folder with a longer name is outside");
  assert.equal(relInside(WT, "D:\\elsewhere\\a.cs", WIN), null, "another drive is outside");
  assert.equal(relInside(WT, WT, WIN), "");
  assert.equal(relInside(WT, `\\\\?\\${WT}\\a.cs`, WIN), "a.cs", "the \\\\?\\ long-path prefix is the same place");
});

test("repo `paths` setting on Windows: edits inside the allowed folder are not blocked (5.6.3 blocked all)", () => {
  assert.equal(inAllowedFolders("NetCoreTest/wwwroot/hi.html", ["NetCoreTest/"], WIN), true);
  assert.equal(inAllowedFolders("NetCoreTest\\wwwroot\\hi.html", ["/NetCoreTest"], WIN), true);
  assert.equal(inAllowedFolders("netcoretest/x.cs", ["NetCoreTest/"], WIN), true, "Windows file names ignore case");
  assert.equal(inAllowedFolders("Other/x.cs", ["NetCoreTest/"], WIN), false);
  assert.equal(inAllowedFolders("NetCoreTestExtra/x.cs", ["NetCoreTest"], WIN), false, "folder boundary");
  assert.equal(inAllowedFolders("netcoretest/x.cs", ["NetCoreTest/"], { win: false }), false, "exact case elsewhere");
});

test("shell commands that name the workspace are recognised in every Windows spelling", () => {
  for (const cmd of [
    `Set-Content -Path "${WT}\\a.txt" -Value x`,
    `cd ${WT.replaceAll("\\", "/")} && echo x > a.txt`,
    `echo x > /c/Users/Dev/ipayout-work/i-payout/.ipayout/w/wi178-20261228164314/a.txt`,
    `type ${WT.toLowerCase()}\\a.txt`,
  ]) assert.equal(mentionsPath(cmd, WT, WIN), true, cmd);
  assert.equal(mentionsPath("dir C:\\Users\\Dev\\Documents", WT, WIN), false);
});

test("PowerShell and cmd.exe writes are blocked in a workspace that may not change", async () => {
  const { checkGates } = await import("../scripts/guard.mjs");
  const ws = mkdtempSync(join(tmpdir(), "ipayout-ps-"));
  const run = { id: "wi7-1", state: "reviewing", workspace: { worktree: ws } };
  const store = { list: () => [run], findByPath: () => null };
  for (const command of [
    `Set-Content -Path "${join(ws, "a.cs")}" -Value x`, `Remove-Item "${join(ws, "a.cs")}"`, `"x" | Out-File "${join(ws, "a.cs")}"`,
    `[IO.File]::WriteAllText("${join(ws, "a.cs")}", "x")`, `del ${join(ws, "a.cs")}`, `copy a.cs ${join(ws, "b.cs")}`,
  ]) assert.match(String(checkGates({ tool: "PowerShell", input: { command } }, store, {})), /No file changes/, command);
  assert.equal(checkGates({ tool: "PowerShell", input: { command: `Get-Content "${join(ws, "a.cs")}"` } }, store, {}), null, "reading is fine");
});

test("long Windows session folders: run workspaces move to the short folder", async () => {
  const { scratchRoot } = await import("../scripts/lib/settings.mjs");
  const deep = "C:\\Users\\Dev\\AppData\\Roaming\\Claude\\claude-code-sessions\\0123456789abcdef0123456789abcdef\\worktrees\\a-long-session-name";
  const s = { workspaceRoot: deep, org: "acme", config: { workspace_root: "~/ipayout-work/{org}" } };
  const moved = scratchRoot(s, WIN);
  assert.ok(!moved.includes("claude-code-sessions") && moved.endsWith(join("ipayout-work", "acme", ".ipayout")), moved);
  const short = process.platform === "win32" ? "C:\\work" : "/work";
  assert.equal(scratchRoot({ ...s, workspaceRoot: short }, WIN), join(short, ".ipayout"), "short folders stay where they are");
  assert.equal(scratchRoot(s, { win: false }), join(resolve(deep), ".ipayout"), "no limit outside Windows");
});

test("workspace: a half-created .git is repaired, never reused, and never falls back to the user's own repository", async () => {
  const { createScratch, importFile, commitAll } = await import("../scripts/lib/git.mjs");
  const parent = mkdtempSync(join(tmpdir(), "ipayout-parent-"));
  execFileSync("git", ["init", "-q", parent]); // the user's own checkout around the workspace folder
  const settings = { workspaceRoot: parent, org: "acme", config: {} };
  const run = { id: "wi178-20261228164314", workItemId: 178, title: "x" };
  const wt = join(parent, ".ipayout", "w", run.id);
  mkdirSync(join(wt, ".git"), { recursive: true }); // what a failed `git init` (Filename too long) leaves behind
  writeFileSync(join(wt, ".git", "config"), "[core]\n");
  const ws = createScratch({ settings, run, repo: "r", branch: "ticket/178-x" });
  assert.equal(ws.reused, false);
  assert.equal(ws.worktree, wt);
  assert.match(readFileSync(join(wt, ".git", "config"), "utf8"), /longpaths = true[\s\S]*autocrlf = false/);
  assert.ok(!existsSync(join(wt, ".git", "hooks")), "no template files (their names alone pass 260 characters in deep folders)");
  importFile(wt, "/NetCoreTest/Startup.cs", "class Startup {}\n");
  commitAll(wt, "baseline", { name: "t", email: "t@t" }, { allowEmpty: true });
  assert.equal(execFileSync("git", ["-C", parent, "rev-list", "--all", "--count"], { encoding: "utf8" }).trim(), "0", "the user's repository is untouched");
  assert.equal(createScratch({ settings, run, repo: "r", branch: "ticket/178-x" }).reused, true, "a healthy workspace is reused");
});

test("prerequisite problems come with a fix the user can act on", async () => {
  const { explain, checkPrereqs } = await import("../scripts/lib/prereqs.mjs");
  assert.match(explain("npm ERR! code ENOTFOUND registry.npmjs.org"), /proxy/);
  assert.match(explain("npm ERR! code SELF_SIGNED_CERT_IN_CHAIN"), /NODE_EXTRA_CA_CERTS/);
  assert.match(explain("AADSTS65001: The user or administrator has not consented"), /admin/);
  assert.match(explain("TF400813: The user is not authorized"), /organization/);
  assert.match(explain("'npx' is not recognized as an internal or external command"), /Node\.js/);
  assert.equal(explain("all good"), null);
  const checks = checkPrereqs({ org: "" });
  assert.equal(checks.find((c) => c.name === "Azure DevOps organization").ok, false);
  assert.ok(checks.filter((c) => !c.ok).every((c) => c.fix), "every problem has a fix");
});

test("session start: the user is told at once when the organization is not set", () => {
  const hook = fileURLToPath(new URL("../scripts/session-start.mjs", import.meta.url));
  const env = { ...process.env, IPAYOUT_DATA_DIR: mkdtempSync(join(tmpdir(), "ipayout-ss-")), IPAYOUT_ADO_ORG: "", CLAUDE_PLUGIN_OPTION_ADO_ORG: "" };
  const r = spawnSync(process.execPath, [hook], { encoding: "utf8", env });
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  // the user is told Claude sets it up (no "go to Configure"); Claude is told to do it on the first command
  assert.match(out.systemMessage, /not set up yet[\s\S]*\/ipayout:start[\s\S]*organization/);
  assert.doesNotMatch(out.systemMessage, /Configure/);
  assert.match(out.hookSpecificOutput.additionalContext, /NOT READY[\s\S]*called by a command[\s\S]*org-missing/);
  const ok = JSON.parse(spawnSync(process.execPath, [hook], { encoding: "utf8", env: { ...env, IPAYOUT_ADO_ORG: "acme" } }).stdout);
  assert.equal(ok.systemMessage, undefined, "no message when everything is there");
});

// ---------- findings of the independent review (5.7.0) ----------
const GUARD = fileURLToPath(new URL("../scripts/guard.mjs", import.meta.url));
const { createHash } = await import("node:crypto");
const { linkSync, readdirSync, statSync, symlinkSync } = await import("node:fs");
const { NEVER_LITERAL, blockedCommands, secrets } = await import("./samples.mjs");
const sha16 = (t) => createHash("sha256").update(t).digest("hex").slice(0, 16);

/** A symbolic link, or false where the account may not create one (Windows without Developer Mode or admin). */
function trySymlink(target, path, type) {
  try { symlinkSync(target, path, type); return true; } catch (e) {
    if (e.code === "EPERM" || e.code === "EACCES") return false;
    throw e;
  }
}

/** A data folder with a signed-in session and one run that is delivering `files` from its workspace. */
function deliveringRun(files) {
  const base = mkdtempSync(join(tmpdir(), "ipayout-dlv-"));
  const data = join(base, "data"), wt = join(base, "wt");
  mkdirSync(join(data, "runs"), { recursive: true }); mkdirSync(join(data, "sessions"), { recursive: true }); mkdirSync(wt, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(wt, name), content);
  writeFileSync(join(data, "sessions", "S1.json"), JSON.stringify({ org: "acme", project: "proj", repos: [{ name: "demo", id: "r1" }, { name: "other-repo", id: "r2" }] }));
  const run = { id: "wi1-20260101000000", kind: "ticket", workItemId: 1, org: "acme", project: "proj", state: "pushing_branch", plannedBranch: "ticket/1-x",
    repo: { name: "demo", id: "r1" }, workspace: { worktree: wt, branch: "ticket/1-x" },
    delivery: { files: Object.entries(files).map(([name, content]) => ({ path: `/${name}`, action: "create", sha: sha16(content) })), commitMessage: "m (AB#1)" } };
  writeFileSync(join(data, "runs", `${run.id}.json`), JSON.stringify(run));
  const write = (path, extra = {}) => spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ session_id: "S1", cwd: base, tool_name: "mcp__plugin_ipayout_ado__repo_file_write", tool_input: { repositoryId: "demo", project: "proj", branchName: "ticket/1-x", path, content: "@ipayout:file", action: "create", ...extra } }),
    encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: data, IPAYOUT_ADO_ORG: "acme" }, maxBuffer: 64 * 1024 * 1024,
  });
  return { base, data, wt, run, write };
}

test("delivery: a large reviewed file reaches Claude Code whole (5.6.3 cut the hook output at 64 KB)", () => {
  const big = "line of reviewed code;\n".repeat(10_000); // ~230 KB
  const r = deliveringRun({ "big.txt": big }).write("/big.txt");
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.permissionDecision, "allow");
  assert.equal(out.hookSpecificOutput.updatedInput.content, big);
});

test("delivery fails closed: links, secrets, other repositories and internal errors are blocked (exit 2)", (t) => {
  const d = deliveringRun({ "a.txt": "reviewed\n", "key.txt": secrets.opensshKey });
  assert.match(d.write("/a.txt", { repositoryId: "other-repo" }).stderr, /to its own repository/);
  assert.equal(d.write("/a.txt").status, 0, "the reviewed file in the right repository goes through");
  assert.match(d.write("/key.txt").stderr, /private key/, "a secret is never delivered");
  const outside = join(d.base, "outside.txt");
  writeFileSync(outside, "outside the workspace\n");
  rmSync(join(d.wt, "a.txt"));
  linkSync(outside, join(d.wt, "a.txt")); // a hard link: allowed for every account on every system
  const hard = d.write("/a.txt");
  assert.equal(hard.status, 2);
  assert.match(hard.stderr, /not a plain file/);
  rmSync(join(d.wt, "a.txt"));
  if (trySymlink(outside, join(d.wt, "a.txt"))) {
    const soft = d.write("/a.txt");
    assert.equal(soft.status, 2);
    assert.match(soft.stderr, /not a plain file/);
  } else t.diagnostic("symbolic-link case skipped: this account may not create symbolic links");
  writeFileSync(join(d.data, "sessions", "S1.json"), '{"org":"acme","proj'); // a half-written session file
  const torn = d.write("/a.txt");
  assert.equal(torn.status, 2, "an internal error blocks Azure DevOps writes");
  assert.match(torn.stderr, /internal error/);
  const signIn = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ session_id: "S1", cwd: d.base, tool_name: "mcp__plugin_ipayout_ado__core_list_projects", tool_input: {} }),
    encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: d.data, IPAYOUT_ADO_ORG: "acme" },
  });
  assert.equal(signIn.status, 0, "an internal error never blocks the sign-in / project list (reads)");
  const elsewhere = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ session_id: "S1", cwd: tmpdir(), tool_name: "Bash", tool_input: { command: "ls" } }), encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: mkdtempSync(join(tmpdir(), "ipayout-x-")) } });
  assert.equal(elsewhere.status, 0, "outside i-payout work the guard never stops the user");
});

test("workspace links: imports never write through a link, deliveries never read through one", async (t) => {
  const { createScratch, importFile, isPlainFile } = await import("../scripts/lib/git.mjs");
  const base = mkdtempSync(join(tmpdir(), "ipayout-link-"));
  const outside = join(base, "outside");
  mkdirSync(outside);
  const ws = createScratch({ settings: { workspaceRoot: join(base, "proj"), org: "acme", config: {} }, run: { id: "wi2-1" }, repo: "r", branch: "ticket/2-x" });
  // a folder link: a junction on Windows (no special rights needed), a symbolic link elsewhere
  symlinkSync(outside, join(ws.worktree, "linked"), "junction");
  assert.throws(() => importFile(ws.worktree, "/linked/evil.txt", "x"), /through a link/);
  assert.ok(!existsSync(join(outside, "evil.txt")));
  writeFileSync(join(outside, "key"), "secret\n");
  linkSync(join(outside, "key"), join(ws.worktree, "hard.txt"));
  assert.equal(isPlainFile(join(ws.worktree, "hard.txt")), false, "a hard link to a file outside is not a plain file");
  if (trySymlink(join(outside, "key"), join(ws.worktree, "notes.txt"))) {
    assert.equal(isPlainFile(join(ws.worktree, "notes.txt")), false);
    assert.throws(() => importFile(ws.worktree, "/notes.txt", "x"), /link/);
  } else t.diagnostic("symbolic-link case skipped: this account may not create symbolic links");
  importFile(ws.worktree, "/src/a.cs", "class A {}\n");
  assert.equal(isPlainFile(join(ws.worktree, "src", "a.cs")), true);
});

test("run lookup compares real paths (symlinked temp folders, Windows short names)", async () => {
  const { RunStore } = await import("../scripts/lib/runs.mjs");
  const { realpathSync } = await import("node:fs");
  const data = mkdtempSync(join(tmpdir(), "ipayout-rs-"));
  const wt = mkdtempSync(join(tmpdir(), "ipayout-rw-"));
  const store = new RunStore(data);
  store.save({ id: "wi3-1", state: "reviewing", workspace: { worktree: wt } });
  assert.equal(store.findByPath(join(realpathSync.native(wt), "a.cs"))?.run.id, "wi3-1", "real path of the same folder");
  assert.equal(store.findByPath(join(wt, "new", "file.cs"))?.where, "worktree", "a file that does not exist yet");
  assert.equal(store.findByPath(join(tmpdir(), "elsewhere.cs")), null);
});

test("shell rules: network tools by full path, links and git apply/restore in a locked workspace", async () => {
  const { checkBash, checkGates } = await import("../scripts/guard.mjs");
  for (const c of [...blockedCommands.posix, ...blockedCommands.windows]) assert.ok(checkBash(c), c);
  const ws = mkdtempSync(join(tmpdir(), "ipayout-lk-"));
  const store = { list: () => [{ id: "wi4-1", state: "reviewing", workspace: { worktree: ws } }], findByPath: () => null };
  for (const command of [`ln -sf ~/.bashrc ${ws}/a.sh`, `cmd /c mklink /J ${ws}\\src C:\\Users`, `git -C ${ws} apply x.patch`, `git -C ${ws} restore .`]) {
    assert.ok(checkGates({ tool: "Bash", input: { command } }, store, {}), command);
  }
});

test("every operating system gets its own install and restart instructions", async () => {
  const { platformGuide } = await import("../scripts/lib/prereqs.mjs");
  const win = platformGuide("win32"), mac = platformGuide("darwin"), linux = platformGuide("linux");
  assert.match(win.install.node, /winget/); assert.match(win.restart, /near the clock/);
  assert.match(mac.install.git, /xcode-select|brew/); assert.match(mac.restart, /Cmd\+Q/);
  assert.match(linux.install.git, /apt-get|dnf/); assert.match(linux.install.node, /20/); assert.match(linux.restart, /new terminal/);
  assert.deepEqual(platformGuide("freebsd").name, "Linux", "other Unix systems get the Linux steps");
  for (const g of [win, mac, linux]) assert.ok(g.install.node && g.install.git && g.restart && g.shell);
});

test("antivirus: no plugin file contains attack-like samples written out in full", () => {
  const repo = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..");
  const TEXT = /\.(mjs|js|json|md|html|yml|yaml|txt|py)$/i;
  const hits = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      if (f === ".git" || f === "node_modules") continue;
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (TEXT.test(f)) {
        const text = readFileSync(p, "utf8");
        for (const re of NEVER_LITERAL) if (re.test(text)) hits.push(`${p.slice(repo.length)} ~ ${re}`);
      }
    }
  };
  walk(repo);
  assert.deepEqual(hits, [], "build such samples from pieces in tests/samples.mjs");
});

test("sign-in path: the ado launcher keeps the start method that signed in on Windows and macOS (5.6.3)", async () => {
  const src = readFileSync(fileURLToPath(new URL("../scripts/ado-mcp.mjs", import.meta.url)), "utf8");
  assert.match(src, /spawn\(isWin \? "npx\.cmd" : "npx",/, "npx.cmd on Windows, npx elsewhere");
  assert.match(src, /\{ stdio: "inherit", shell: isWin, env \}\);/, "all input/output straight to Claude; shell on Windows");
  assert.match(src, /"--authentication", "interactive"/);
  const { ADO_MCP_VERSION, npxCommand } = await import("../scripts/lib/prereqs.mjs");
  assert.equal(src.match(/const VERSION = "([^"]+)"/)[1], ADO_MCP_VERSION, "setup downloads the same server version");
  const npx = npxCommand();
  assert.deepEqual([npx.cmd, npx.shell], process.platform === "win32" ? ["npx.cmd", true] : ["npx", false], "setup uses the same npx");
});

test("sign-in path: without the organization the launcher stops at once and says why", () => {
  const LAUNCHER = fileURLToPath(new URL("../scripts/ado-mcp.mjs", import.meta.url));
  const data = mkdtempSync(join(tmpdir(), "ipayout-ado-"));
  const r = spawnSync(process.execPath, [LAUNCHER], { encoding: "utf8", env: { ...process.env, IPAYOUT_DATA_DIR: data, IPAYOUT_ADO_ORG: "${user_config.ado_org}" } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Azure DevOps organization/);
  assert.equal(JSON.parse(readFileSync(join(data, "ado-mcp.json"), "utf8")).state, "failed");
});

test("sign-in on Windows: the account pop-up is skipped, so Microsoft's server opens the browser sign-in", () => {
  const hook = new URL("../scripts/lib/no-broker.mjs", import.meta.url).href;
  const probe = `import("@azure/msal-node-extensions").then(() => console.log("LOADED"), (e) => console.log(e.code, e.message)); import("node:path").then(() => console.log("OTHER-OK"))`;
  const r = spawnSync(process.execPath, [`--import=${hook}`, "--input-type=module", "-e", probe], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ERR_MODULE_NOT_FOUND ipayout: @azure\/msal-node-extensions disabled/, "only the broker module is refused");
  assert.match(r.stdout, /OTHER-OK/, "everything else loads normally");
  const src = readFileSync(fileURLToPath(new URL("../scripts/ado-mcp.mjs", import.meta.url)), "utf8");
  assert.match(src, /IPAYOUT_ADO_BROKER \|\| \(isWin \? "off" : "on"\)/, "off by default on Windows only");
  assert.match(src, /if \(broker === "off"\) preloads\.push\(preload\("no-broker\.mjs"\)\)/);
  assert.match(src, /--import=\$\{pathToFileURL\(/);
});
