// The one-command installers at the repository root (install.ps1, install.sh): the Claude app needs Git before it can
// add the plugin's marketplace, and the plugin needs Node.js — so these run BEFORE the plugin exists on the computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(ROOT, "..", "..");
const PS1 = readFileSync(join(REPO, "install.ps1"), "utf8");
const SH = readFileSync(join(REPO, "install.sh"), "utf8");
const marketplace = JSON.parse(readFileSync(join(REPO, ".claude-plugin", "marketplace.json"), "utf8"));
const { platformGuide } = await import("../scripts/lib/guidance.mjs");
const { MIN_NODE_MAJOR, ADO_MCP_PACKAGE, ADO_MCP_VERSION } = await import("../scripts/lib/prereqs.mjs");
const { EXTENSION_ID } = await import("../scripts/lib/browser-detect.mjs");
const URL_BASE = "https://raw.githubusercontent.com/DavitGadyan/ipayout-claude-plugin/main/";
const code = (text, comment) => text.split("\n").filter((l) => !l.trim().startsWith(comment)).join("\n");

test("installers: the same packages, versions and plugin id as the plugin itself", () => {
  const id = `${marketplace.plugins[0].name}@${marketplace.name}`;
  for (const [name, text] of [["install.ps1", PS1], ["install.sh", SH]]) {
    assert.match(text, new RegExp(id.replace(/[.@]/g, "\\$&")), `${name}: plugin id ${id}`);
    assert.match(text, /DavitGadyan\/ipayout-claude-plugin/, `${name}: marketplace`);
    assert.match(text, new RegExp(`MIN_?NODE\\s*=\\s*${MIN_NODE_MAJOR}\\b`, "i"), `${name}: Node.js ${MIN_NODE_MAJOR}+`);
    assert.doesNotMatch(text, /[^\x09\x0a\x0d\x20-\x7e]/, `${name}: ASCII only (Windows PowerShell 5.1 reads downloaded text as ANSI)`);
  }
  for (const [name, text] of [["install.ps1", PS1], ["install.sh", SH]]) {
    assert.ok(text.includes(`${ADO_MCP_PACKAGE}@${ADO_MCP_VERSION}`), `${name}: downloads the server version the plugin pins`);
    assert.ok(text.includes(EXTENSION_ID), `${name}: the Claude extension the plugin checks for`);
    assert.match(text, /_npx[\s\S]*package\.json[\s\S]*broken-/, `${name}: moves a cut-off download aside`);
  }
  assert.match(PS1, /SHA512[\s\S]*Substring\(0, 16\)/, "install.ps1: npx's folder name (first 16 hex of sha512)");
  const win = platformGuide("win32").install;
  for (const pkg of ["Git.Git", "OpenJS.NodeJS.LTS"]) {
    assert.ok(win.node.includes(pkg) || win.git.includes(pkg), `${pkg} is the plugin's own winget id`);
    assert.match(PS1, new RegExp(`'${pkg.replace(/\./g, "\\.")}'`));
  }
});

test("install.ps1: safe under `irm | iex` (no exit that closes the window, no nested download-and-run)", () => {
  const body = code(PS1, "#");
  assert.doesNotMatch(body, /\bexit\b/i, "exit would close the user's PowerShell window under iex");
  assert.doesNotMatch(body, /\b(Invoke-Expression|iex|Invoke-WebRequest|irm|DownloadString)\b/i, "it runs nothing else from the internet");
  assert.match(body, /function Install-Ipayout[\s\S]*\nInstall-Ipayout\s*$/, "one function, called once at the end (a cut download runs nothing)");
  assert.match(body, /Update-SessionPath/, "finds Git and Node.js right after installing them");
  // parse it with PowerShell where available (GitHub's Windows and Linux runners have it)
  for (const shell of ["pwsh", "powershell"]) {
    const probe = spawnSync(shell, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"], { encoding: "utf8" });
    if (probe.status !== 0) continue;
    const r = spawnSync(shell, ["-NoProfile", "-Command", `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${join(REPO, "install.ps1").replace(/'/g, "''")}', [ref]$null, [ref]$e); if ($e) { $e | ForEach-Object { $_.ToString() }; exit 1 }`], { encoding: "utf8" });
    assert.equal(r.status, 0, `PowerShell parse errors:\n${r.stdout}${r.stderr}`);
    break;
  }
});

test("install.sh: valid bash, checks every Node.js download, a cut download runs nothing", () => {
  const body = code(SH, "#");
  assert.match(body, /SHASUMS256\.txt[\s\S]*expected[\s\S]*actual/, "checksum checked");
  assert.match(body, /\nmain "\$@"\s*$/, "everything runs from main, called on the last line");
  assert.doesNotMatch(body, /curl[^\n|]*\|\s*(sudo\s+)?(-E\s+)?bash/, "it pipes nothing else into a shell");
  const bash = spawnSync("bash", ["-n", join(REPO, "install.sh")], { encoding: "utf8" });
  if (!bash.error) assert.equal(bash.status, 0, bash.stderr);
});

test("install.sh: with Git and Node.js present it installs nothing and adds the plugin through the claude command", { skip: process.platform === "win32" }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "ipayout-installer-"));
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  const log = join(tmp, "calls.log");
  const stub = (name, body) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  for (const c of ["uname", "sed", "grep", "awk", "mktemp", "cat", "cut", "date", "mv", "ls", "shasum", "sha512sum"]) {
    const real = spawnSync("bash", ["-c", `command -v ${c}`], { encoding: "utf8" }).stdout.trim();
    if (real) symlinkSync(real, join(bin, c));
  }
  stub("git", 'echo "git version 2.47.0"');
  stub("node", 'echo "v22.11.0"');
  stub("claude", `echo "claude $*" >> "${log}"`);
  stub("npx", `echo "npx $*" >> "${log}"`);
  // a first download cut off earlier: npx's folder without package.json → moved aside, then downloaded again
  const broken = join(tmp, ".npm", "_npx", "01eb6fb729fa0523");
  mkdirSync(join(broken, "node_modules"), { recursive: true });
  stub("brew", `echo "brew $*" >> "${log}"; exit 1`);
  stub("sudo", `echo "sudo $*" >> "${log}"; exit 1`);
  const r = spawnSync("/bin/bash", [join(REPO, "install.sh")], { encoding: "utf8", env: { PATH: bin, HOME: tmp, IPAYOUT_INSTALL_EXTENSION: "off" } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OK {2}Git: git version 2\.47\.0[\s\S]*OK {2}Node\.js: v22\.11\.0/);
  const calls = readFileSync(log, "utf8");
  assert.match(calls, /npx -y @azure-devops\/mcp@2\.11\.1 --help/, "the server is downloaded before Claude ever starts it");
  assert.ok(!existsSync(broken) && readdirSync(join(tmp, ".npm", "_npx")).some((d) => d.startsWith("01eb6fb729fa0523.broken-")), "the broken folder was renamed, not deleted");
  assert.match(calls, /claude plugin list\nclaude plugin marketplace list\nclaude plugin marketplace add DavitGadyan\/ipayout-claude-plugin\nclaude plugin install ipayout@ipayout-tools/);
  // already installed → updated to the newest version
  writeFileSync(log, "");
  stub("claude", `echo "claude $*" >> "${log}"; [ "$2" = list ] && [ "$1" = plugin ] && echo "ipayout@ipayout-tools"; true`);
  const again = spawnSync("/bin/bash", [join(REPO, "install.sh")], { encoding: "utf8", env: { PATH: bin, HOME: tmp, IPAYOUT_INSTALL_EXTENSION: "off" } });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(readFileSync(log, "utf8"), /claude plugin marketplace update ipayout-tools\nclaude plugin update ipayout@ipayout-tools/);
  assert.doesNotMatch(calls, /brew|sudo/, "nothing installed when nothing is missing");
  assert.match(r.stdout, /Quit Claude completely[\s\S]*\/ipayout:start/);
});

test("docs: README, INSTALL and the guide give the same one-line commands, and they point at the real files", () => {
  const ps = `irm ${URL_BASE}install.ps1 | iex`;
  const sh = `curl -fsSL ${URL_BASE}install.sh | bash`;
  for (const f of ["README.md", join("docs", "INSTALL.md"), join("docs", "ipayout-guide.html")]) {
    const text = readFileSync(join(REPO, f), "utf8");
    assert.ok(text.includes(ps), `${f}: Windows command`);
    assert.ok(text.includes(sh), `${f}: macOS/Linux command`);
  }
  assert.match(readFileSync(join(REPO, "docs", "INSTALL.md"), "utf8"), /Git is required to add marketplaces/);
});

test("guide: the Windows video is inside the page (one file to download), with steps that point into it", () => {
  const html = readFileSync(join(REPO, "docs", "ipayout-guide.html"), "utf8");
  const src = html.match(/<source type="video\/mp4" src="data:video\/mp4;base64,([A-Za-z0-9+/=]+)">/);
  assert.ok(src, "the video is embedded");
  const file = readFileSync(join(REPO, "docs", "media", "git-node-install.mp4"));
  assert.ok(Buffer.from(src[1], "base64").equals(file), "the page and docs/media/git-node-install.mp4 are the same clip");
  assert.ok(file.length < 1_000_000, "kept small: the guide is downloaded as one file");
  const steps = html.slice(html.indexOf('id="vid-git-node-steps"'));
  const times = [...steps.slice(0, steps.indexOf("</ol>")).matchAll(/data-t="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.ok(times.length >= 4 && times.every((t, i) => i === 0 || t > times[i - 1]) && times.at(-1) < 50.4, `steps in order inside the 50 s clip: ${times}`);
  assert.ok(steps.includes("winget install --id OpenJS.NodeJS.LTS -e; winget install --id Git.Git -e"), "the copy box has the command the video shows");
});
