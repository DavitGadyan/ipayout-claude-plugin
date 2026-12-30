// Per-Claude-session context: the organization, project, user and repositories the signed-in user chose and is
// allowed to use, plus what the guard needs to check board changes and new work items: items read from this project
// (`seen`), the states of each type (`types`), the user's approved triage changes (`triage`) and new-ticket draft
// (`draft`), and the items created (`created`). Written only by the plugin's hooks; read by the gates. Holds no
// credentials. Deleted at session end.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renameWithRetry } from "./runs.mjs";

const safeId = (sessionId) => String(sessionId || "default").replace(/[^\w-]/g, "");
const file = (dataDir, sessionId) => join(dataDir, "sessions", `${safeId(sessionId)}.json`);
const usedDir = (dataDir, sessionId) => join(dataDir, "sessions", `${safeId(sessionId)}.used`);

export function readSession(dataDir, sessionId) {
  const f = file(dataDir, sessionId);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}

function save(dataDir, sessionId, value) {
  mkdirSync(join(dataDir, "sessions"), { recursive: true });
  const f = file(dataDir, sessionId);
  const tmp = `${f}.${process.pid}.tmp`; // hooks run as separate processes: never leave a half-written file
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameWithRetry(tmp, f);
  return value;
}

/**
 * Hooks of parallel tool calls run at the same time: read-merge-write under a short lock, so one write does not
 * overwrite another (e.g. a withdrawn approval coming back). A lock older than 5 s is from a crashed hook.
 */
function withLock(dataDir, sessionId, fn) {
  mkdirSync(join(dataDir, "sessions"), { recursive: true });
  const lock = `${file(dataDir, sessionId)}.lock`;
  for (let i = 0; ; i++) {
    try { writeFileSync(lock, String(process.pid), { flag: "wx" }); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - statSync(lock).mtimeMs > 5000) rmSync(lock, { force: true }); } catch { /* gone meanwhile */ }
      if (i > 200) throw new Error("the session file stays locked");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try { return fn(); } finally { rmSync(lock, { force: true }); }
}

export function writeSession(dataDir, sessionId, patch) {
  return withLock(dataDir, sessionId, () => save(dataDir, sessionId, { ...(readSession(dataDir, sessionId) || {}), ...patch, updated: new Date().toISOString() }));
}

/** Read, change with `fn(current) → patch`, write — under the lock. */
export function updateSession(dataDir, sessionId, fn) {
  return withLock(dataDir, sessionId, () => {
    const current = readSession(dataDir, sessionId) || {};
    return save(dataDir, sessionId, { ...current, ...fn(current), updated: new Date().toISOString() });
  });
}

/** True the first time `key` is claimed in this session, false afterwards (an exclusive-create marker file). */
export function consumeOnce(dataDir, sessionId, key) {
  const dir = usedDir(dataDir, sessionId);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, String(key).replace(/[^\w.-]/g, "_")), new Date().toISOString(), { flag: "wx", mode: 0o600 });
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

export function clearSession(dataDir, sessionId) {
  rmSync(file(dataDir, sessionId), { force: true });
  rmSync(`${file(dataDir, sessionId)}.lock`, { force: true });
  rmSync(usedDir(dataDir, sessionId), { recursive: true, force: true });
  rmSync(join(dataDir, "sessions", `${safeId(sessionId)}.browser.json`), { force: true }); // tabs the browser used (lib/browser.mjs)
}

/**
 * Sessions whose files are older than `days` (default 7): Claude Code gives SessionEnd hooks only a short shared time
 * budget, so a session that ended while the hook was cut off would keep its files. SessionStart removes them.
 * Returns the number of sessions removed. Never touches the current session.
 */
export function sweepSessions(dataDir, currentSessionId, days = 7, now = Date.now()) {
  const dir = join(dataDir, "sessions");
  if (!existsSync(dir)) return 0;
  const keep = safeId(currentSessionId);
  const old = new Set();
  for (const name of readdirSync(dir)) {
    const id = name.replace(/\.(json|browser\.json|json\.lock|used)$/, "");
    if (id === keep || id === name) continue;
    try { if (now - statSync(join(dir, name)).mtimeMs > days * 86_400_000) old.add(id); } catch { /* gone meanwhile */ }
  }
  for (const id of old) clearSession(dataDir, id);
  return old.size;
}

/** Validate a session context coming from the user's choices (no company values are ever built in). */
export function validateContext(ctx) {
  const errs = [];
  if (!ctx?.org) errs.push("org");
  if (!ctx?.project) errs.push("project");
  if (ctx?.repos !== undefined && !Array.isArray(ctx.repos)) errs.push("repos");
  if (errs.length) throw new Error(`session context incomplete: ${errs.join(", ")} — run /ipayout:start`);
  return {
    // project = the project whose board holds the tickets; the code may live in any project of the repository index
    org: ctx.org, project: ctx.project,
    // the signed-in Azure DevOps identity (from an @Me query); null until Azure DevOps has reported it
    user: ctx.user?.email ? { name: ctx.user.name || ctx.user.email, email: ctx.user.email } : null,
    // optional: repositories named directly (older sessions, tests); the index (lib/repo-index.mjs) adds the rest
    repos: (ctx.repos || []).map((r) => ({ name: r.name, id: r.id || null, project: r.project || ctx.project, projectId: r.projectId || null, remoteUrl: r.remoteUrl, defaultBranch: r.defaultBranch || null })),
  };
}

/** Board and new-ticket state that belongs to one project: cleared whenever the project is (re)chosen. */
export const FRESH_BOARD_STATE = () => ({ seen: {}, types: {}, triage: null, draft: null, created: [], pendingTriage: null, pendingDraft: null, boardTargets: null, pendingColumns: null, repoConfig: {} });
