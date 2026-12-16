// Per-Claude-session context: the organization, project, user and repositories the signed-in user chose and is
// allowed to use. Written by the hook when `session_set` succeeds (the hook knows the Claude session id); read by
// the gates. Holds no credentials. Deleted at session end.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const file = (dataDir, sessionId) => join(dataDir, "sessions", `${String(sessionId || "default").replace(/[^\w-]/g, "")}.json`);

export function readSession(dataDir, sessionId) {
  const f = file(dataDir, sessionId);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}

export function writeSession(dataDir, sessionId, patch) {
  mkdirSync(join(dataDir, "sessions"), { recursive: true });
  const next = { ...(readSession(dataDir, sessionId) || {}), ...patch, updated: new Date().toISOString() };
  writeFileSync(file(dataDir, sessionId), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

export function clearSession(dataDir, sessionId) {
  rmSync(file(dataDir, sessionId), { force: true });
}

/** Validate a session context coming from the user's choices (no company values are ever built in). */
export function validateContext(ctx) {
  const errs = [];
  if (!ctx?.org) errs.push("org");
  if (!ctx?.project) errs.push("project");
  if (!Array.isArray(ctx?.repos)) errs.push("repos");
  if (errs.length) throw new Error(`session context incomplete: ${errs.join(", ")} — run /ipayout:start`);
  return {
    org: ctx.org, project: ctx.project,
    // the signed-in Azure DevOps identity (from an @Me query); null until Azure DevOps has reported it
    user: ctx.user?.email ? { name: ctx.user.name || ctx.user.email, email: ctx.user.email } : null,
    repos: ctx.repos.map((r) => ({ name: r.name, id: r.id || null, remoteUrl: r.remoteUrl, defaultBranch: r.defaultBranch || null })),
  };
}
