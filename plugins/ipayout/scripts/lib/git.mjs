// Narrow git + check helpers used by the factory MCP server. No shell for git (argument arrays only).
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { canonical, inAllowedFolders, isInside, relInside, repoFileTarget } from "./paths.mjs";
import { INSTALL, RESTART } from "./prereqs.mjs";
import { scratchRoot } from "./settings.mjs";

export function sh(cmd, args, { cwd, env, timeout = 120_000, input, shell = false, unset = [] } = {}) {
  const fullEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env };
  for (const k of unset) delete fullEnv[k];
  const r = spawnSync(cmd, args, {
    cwd, env: fullEnv, timeout, input, encoding: "utf8",
    shell, maxBuffer: 32 * 1024 * 1024,
  });
  const missing = r.error?.code === "ENOENT";
  return { code: r.status ?? (r.error ? 127 : 1), out: (r.stdout || "").trim(), err: (r.stderr || r.error?.message || "").trim(), missing };
}

/** git in a run workspace. Never looks above `cwd` for a repository: a broken workspace must fail, not fall back
 *  to a parent folder (often the user's own checkout). */
// Variables that would point git at another repository than the workspace.
const GIT_REDIRECTS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE"];
export function git(args, opts = {}) {
  const ceiling = opts.cwd ? { GIT_CEILING_DIRECTORIES: dirname(resolve(opts.cwd)) } : {};
  const r = sh("git", args, { ...opts, env: { ...ceiling, ...opts.env }, unset: opts.cwd ? GIT_REDIRECTS : [] });
  if (r.missing) r.err = `Git is not installed or Claude cannot find it. Install it: ${INSTALL.git}. ${RESTART}`;
  return r;
}

export function mustGit(args, opts) {
  const r = git(args, opts);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.err || r.out}`);
  return r.out;
}

/** Allowlisted checks: `.ipayout.json` on the default branch (cannot be changed by the ticket) + checks in the approved plan. */
export function allowedChecks(run) {
  const ws = run.workspace;
  const fromRepo = git(["show", `${ws.baseRef}:.ipayout.json`], { cwd: ws.worktree });
  let checks = [];
  if (fromRepo.code === 0) {
    try { checks = JSON.parse(fromRepo.out).checks || []; } catch { /* ignore bad file */ }
  }
  for (const c of run.plan?.checks || []) if (!checks.some((x) => x.run === c.run && (x.cwd || "") === (c.cwd || ""))) checks.push(c);
  // `windows`: the same check written for cmd.exe (used on Windows when given)
  return checks.map((c, i) => ({ name: c.name || `check-${i + 1}`, run: c.run, windows: c.windows || null, cwd: c.cwd || "", timeout: c.timeout }));
}

export function runCheck(run, check, { timeoutSeconds, outputChars }) {
  const cwd = resolve(run.workspace.worktree, check.cwd || ".");
  if (!isInside(run.workspace.worktree, cwd)) throw new Error(`check cwd escapes the worktree: ${check.cwd}`);
  const started = Date.now();
  // Windows: Node runs `cmd.exe /d /s /c "<command>"` verbatim, so quotes inside the command survive.
  const isWin = process.platform === "win32";
  const command = isWin && check.windows ? check.windows : check.run;
  const r = isWin
    ? sh(command, [], { cwd, timeout: (check.timeout || timeoutSeconds) * 1000, shell: true })
    : sh("/bin/sh", ["-c", command], { cwd, timeout: (check.timeout || timeoutSeconds) * 1000 });
  const output = `${r.out}\n${r.err}`.trim();
  return {
    name: check.name, command, cwd: check.cwd, exitCode: r.code, passed: r.code === 0,
    durationMs: Date.now() - started, at: new Date().toISOString(),
    output: output.length > outputChars ? `…${output.slice(-outputChars)}` : output,
  };
}

/** Exclusions as git pathspecs: a plain path excludes that path; an entry starting with ":(" is used as given. */
const excludeSpec = (exclude) => (exclude.length ? ["--", ".", ...exclude.map((e) => (String(e).startsWith(":(") ? e : `:(exclude)${e}`))] : []);

export function diff(run, { stat = false, exclude = [] } = {}) {
  const ws = run.workspace;
  git(["add", "-A", "--intent-to-add"], { cwd: ws.worktree });
  const spec = excludeSpec(exclude);
  const args = ["diff", ws.baseRef, ...(stat ? ["--stat"] : []), ...spec];
  return mustGit(args, { cwd: ws.worktree });
}

export function changedFiles(run) {
  const ws = run.workspace;
  git(["add", "-A", "--intent-to-add"], { cwd: ws.worktree });
  return mustGit(["-c", "core.quotePath=false", "diff", "--name-only", ws.baseRef], { cwd: ws.worktree }).split("\n").filter(Boolean);
}

export function currentBranch(dir) {
  return git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir }).out;
}

export const slugify = (s) =>
  String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "change";

export const stripRef = (r) => String(r || "").replace(/^refs\/heads\//, "");



// ---------- MCP-only workspace: a local scratch copy filled from Azure Repos through the ado MCP ----------
const who = (author) => (author?.email ? ["-c", `user.name=${author.name || author.email}`, "-c", `user.email=${author.email}`] : ["-c", "user.name=ipayout", "-c", "user.email=ipayout@localhost"]);

// Scratch repository settings: long paths on Windows (deep .NET/Node trees pass 260 characters), the exact bytes
// on disk (no line-ending conversion, so the reviewed diff is what gets delivered), readable file names.
const SCRATCH_CONFIG = [["core.longpaths", "true"], ["core.autocrlf", "false"], ["core.safecrlf", "false"], ["core.quotePath", "false"]];

/** A workspace counts as reusable only when its own .git is a working repository (not a leftover of a failed init). */
function validScratch(worktree) {
  if (!existsSync(join(worktree, ".git", "HEAD"))) return false;
  const r = git(["rev-parse", "--absolute-git-dir"], { cwd: worktree });
  if (r.code !== 0) return false;
  const real = (p) => { try { return realpathSync.native(p).toLowerCase(); } catch { return null; } };
  return real(r.out) !== null && real(r.out) === real(join(worktree, ".git"));
}

/** Empty scratch folder (local git only, no remote) for one run. Idempotent; repairs a half-created one. */
export function createScratch({ settings, run, repo, branch }) {
  const worktree = join(scratchRoot(settings), "w", run.id); // short on purpose: Windows paths max out at 260
  const reused = validScratch(worktree);
  if (!reused) {
    rmSync(join(worktree, ".git"), { recursive: true, force: true }); // leftover of a failed attempt
    mkdirSync(worktree, { recursive: true });
    const r = git(["-c", "core.longpaths=true", "init", "-q", "--template=", "-b", branch], { cwd: worktree });
    if (r.code !== 0) {
      rmSync(join(worktree, ".git"), { recursive: true, force: true });
      throw new Error(`could not create the local workspace ${worktree}: ${r.err || r.out}`);
    }
    for (const [k, v] of SCRATCH_CONFIG) mustGit(["config", k, v], { cwd: worktree });
  }
  return { worktree, branch, repo, mainPath: null, baseRef: null, reused };
}

/** Write one file fetched through the ado MCP into the scratch copy (path must stay inside it, never in .git, and
 *  never through a link that points elsewhere). */
export function importFile(worktree, repoPath, content) {
  const target = repoFileTarget(worktree, repoPath);
  mkdirSync(dirname(target), { recursive: true });
  const real = relInside(canonical(worktree), canonical(target));
  if (real === null || real.split("/")[0].toLowerCase() === ".git") throw new Error(`refusing a path that leads outside the workspace through a link: ${repoPath}`);
  if (existsSync(target) && !lstatSync(target).isFile()) throw new Error(`refusing to replace a link or folder: ${repoPath}`);
  writeFileSync(target, content);
  return target;
}

/** A plain file (not a link, not hard-linked elsewhere): only these are delivered, so what was reviewed is what is sent. */
export function isPlainFile(file) {
  try { const st = lstatSync(file); return st.isFile() && st.nlink === 1; } catch { return false; }
}

export function commitAll(worktree, message, author, { allowEmpty = false } = {}) {
  mustGit(["add", "-A"], { cwd: worktree });
  mustGit([...who(author), "commit", "-q", ...(allowEmpty ? ["--allow-empty"] : []), "-m", message], { cwd: worktree });
  return mustGit(["rev-parse", "HEAD"], { cwd: worktree });
}

/** Changes since the baseline: [{path, status: A|M|D|R…}]. */
export function changes(run, { exclude = [] } = {}) {
  const ws = run.workspace;
  git(["add", "-A", "--intent-to-add"], { cwd: ws.worktree });
  const spec = excludeSpec(exclude);
  return mustGit(["-c", "core.quotePath=false", "diff", "--name-status", "--no-renames", ws.baseRef, ...spec], { cwd: ws.worktree })
    .split("\n").filter(Boolean).map((l) => { const [status, ...p] = l.split("\t"); return { status, path: p.join("\t") }; });
}

export function isProbablyBinary(buf) {
  return buf.includes(0);
}

/** The repo's own settings (.ipayout.json) as imported into the scratch copy; {} when absent or invalid. */
export function repoConfig(worktree) {
  try { return JSON.parse(readFileSync(join(worktree, ".ipayout.json"), "utf8")); } catch { return {}; }
}

/** Repo-relative paths ("a/b.txt") that are outside the allowed folders (repo setting `paths`), except this run's own
 *  change record (`recordFile`). Exact letter case on every platform: this decides what is delivered. */
export function outsidePaths(files, paths, recordFile = null) {
  if (!Array.isArray(paths) || !paths.length) return [];
  const norm = (p) => String(p).replaceAll("\\", "/").replace(/^\/+/, "");
  return files.map(norm).filter((f) => f !== (recordFile && norm(recordFile)) && !inAllowedFolders(f, paths, { win: false }));
}

/** A file as committed in the baseline, byte for byte (null when it did not exist). */
export function baselineFile(run, path) {
  const r = spawnSync("git", ["show", `${run.workspace.baseRef}:${path}`], {
    cwd: run.workspace.worktree, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(resolve(run.workspace.worktree)) }, maxBuffer: 64 * 1024 * 1024,
  });
  return r.status === 0 ? r.stdout : null;
}

const BOM = [0xef, 0xbb, 0xbf];
const hasBom = (buf) => buf.length >= 3 && BOM.every((b, i) => buf[i] === b);
function eolStyle(buf) {
  const text = buf.toString("latin1");
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  return crlf && !lf ? "CRLF" : lf && !crlf ? "LF" : crlf || lf ? "mixed" : "none";
}

/** Did an edit change a file's line endings or its UTF-8 BOM? (Windows editors and tools do this silently, and the
 *  pull request then shows every line as changed.) Returns a reason or null. */
export function encodingChange(before, after) {
  if (!before) return null;
  if (hasBom(before) !== hasBom(after)) return hasBom(before) ? "its UTF-8 BOM was removed" : "a UTF-8 BOM was added";
  const a = eolStyle(before);
  const b = eolStyle(after);
  if ((a === "CRLF" || a === "LF") && b !== "none" && b !== a) return `its line endings changed from ${a} to ${b}`;
  return null;
}
