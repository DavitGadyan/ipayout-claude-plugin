// Narrow git + check helpers used by the factory MCP server. No shell for git (argument arrays only).
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export function sh(cmd, args, { cwd, env, timeout = 120_000, input } = {}) {
  const r = spawnSync(cmd, args, {
    cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env }, timeout, input, encoding: "utf8",
    shell: false, maxBuffer: 32 * 1024 * 1024,
  });
  return { code: r.status ?? (r.error ? 127 : 1), out: (r.stdout || "").trim(), err: (r.stderr || r.error?.message || "").trim() };
}

export function git(args, opts) {
  return sh("git", args, opts);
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
  return checks.map((c, i) => ({ name: c.name || `check-${i + 1}`, run: c.run, cwd: c.cwd || "", timeout: c.timeout }));
}

export function runCheck(run, check, { timeoutSeconds, outputChars }) {
  const cwd = resolve(run.workspace.worktree, check.cwd || ".");
  if (!cwd.startsWith(run.workspace.worktree)) throw new Error(`check cwd escapes the worktree: ${check.cwd}`);
  const started = Date.now();
  const isWin = process.platform === "win32";
  const r = sh(isWin ? "cmd.exe" : "/bin/sh", isWin ? ["/d", "/s", "/c", check.run] : ["-c", check.run], {
    cwd, timeout: (check.timeout || timeoutSeconds) * 1000,
  });
  const output = `${r.out}\n${r.err}`.trim();
  return {
    name: check.name, command: check.run, cwd: check.cwd, exitCode: r.code, passed: r.code === 0,
    durationMs: Date.now() - started, at: new Date().toISOString(),
    output: output.length > outputChars ? `…${output.slice(-outputChars)}` : output,
  };
}

export function diff(run, { stat = false, exclude = [] } = {}) {
  const ws = run.workspace;
  git(["add", "-A", "--intent-to-add"], { cwd: ws.worktree });
  const spec = exclude.length ? ["--", ".", ...exclude.map((e) => `:(exclude)${e}`)] : [];
  const args = ["diff", ws.baseRef, ...(stat ? ["--stat"] : []), ...spec];
  return mustGit(args, { cwd: ws.worktree });
}

export function changedFiles(run) {
  const ws = run.workspace;
  git(["add", "-A", "--intent-to-add"], { cwd: ws.worktree });
  return mustGit(["diff", "--name-only", ws.baseRef], { cwd: ws.worktree }).split("\n").filter(Boolean);
}

export function currentBranch(dir) {
  return git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir }).out;
}

export const slugify = (s) =>
  String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "change";

export const stripRef = (r) => String(r || "").replace(/^refs\/heads\//, "");



// ---------- MCP-only workspace: a local scratch copy filled from Azure Repos through the ado MCP ----------
const who = (author) => (author?.email ? ["-c", `user.name=${author.name || author.email}`, "-c", `user.email=${author.email}`] : ["-c", "user.name=ipayout", "-c", "user.email=ipayout@localhost"]);

/** Empty scratch folder (local git only, no remote) for one run. Idempotent. */
export function createScratch({ settings, run, repo, branch }) {
  const root = resolve(settings.workspaceRoot);
  const worktree = join(root, ".ipayout", "worktrees", `${run.workItemId}-${slugify(run.title)}`);
  const reused = existsSync(join(worktree, ".git"));
  if (!reused) {
    mkdirSync(worktree, { recursive: true });
    mustGit(["init", "-q", "-b", branch], { cwd: worktree });
  }
  return { worktree, branch, repo, mainPath: null, baseRef: null, reused };
}

/** Write one file fetched through the ado MCP into the scratch copy (path must stay inside it). */
export function importFile(worktree, repoPath, content) {
  const target = resolve(worktree, `.${String(repoPath).startsWith("/") ? "" : "/"}${repoPath}`);
  if (!target.startsWith(resolve(worktree) + "/") || target.includes(`${resolve(worktree)}/.git/`)) throw new Error(`refusing path outside the workspace: ${repoPath}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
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
  const spec = exclude.length ? ["--", ".", ...exclude.map((e) => `:(exclude)${e}`)] : [];
  return mustGit(["diff", "--name-status", "--no-renames", ws.baseRef, ...spec], { cwd: ws.worktree })
    .split("\n").filter(Boolean).map((l) => { const [status, ...p] = l.split("\t"); return { status, path: p.join("\t") }; });
}

export function isProbablyBinary(buf) {
  return buf.includes(0);
}

/** The repo's own settings (.ipayout.json) as imported into the scratch copy; {} when absent or invalid. */
export function repoConfig(worktree) {
  try { return JSON.parse(readFileSync(join(worktree, ".ipayout.json"), "utf8")); } catch { return {}; }
}

/** Repo-relative paths ("a/b.txt") that are outside the allowed folders (repo setting `paths`) and the change record. */
export function outsidePaths(files, paths, ledgerDir) {
  if (!Array.isArray(paths) || !paths.length) return [];
  const norm = (p) => String(p).replace(/^\/+/, "");
  const allowed = [...paths.map((p) => norm(p).replace(/\/?$/, "/")), `${norm(ledgerDir)}/`];
  return files.map(norm).filter((f) => !allowed.some((a) => f.startsWith(a)));
}
