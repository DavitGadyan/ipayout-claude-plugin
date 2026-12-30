// Index of the projects and repositories the signed-in user can see in the organization (/ipayout:index,
// /ipayout:start). The structure — project and repository ids, names, default branches — comes ONLY from real Azure
// DevOps responses, captured by the PostToolUse hook; Claude's text never adds a repository. What each repository is
// about (one line from its README and files) is written by Claude through factory index_summaries into a separate
// file, and only for repositories that are in the index. Kept per user on this computer; no credentials.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renameWithRetry } from "./runs.mjs";
import { responseObjects } from "./evidence.mjs";

const lc = (s) => String(s ?? "").toLowerCase();
const safe = (s) => String(s || "default").replace(/[^\w.-]/g, "_");
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuid = (v) => GUID.test(String(v ?? ""));
const failed = (resp) => /"isError"\s*:\s*true/.test(JSON.stringify(resp ?? ""));
const nowIso = () => new Date().toISOString();

export const indexPath = (dataDir, org) => join(dataDir, "index", `${safe(lc(org))}.json`);
export const summariesPath = (dataDir, org) => join(dataDir, "index", `${safe(lc(org))}.summaries.json`);

function readJson(file, fallback) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback; } catch { return fallback; }
}
function writeJson(file, value) {
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameWithRetry(tmp, file);
  return value;
}

export function readIndex(dataDir, org) {
  const idx = readJson(indexPath(dataDir, org), null);
  return idx && typeof idx === "object" ? { projects: {}, repos: {}, listed: {}, partial: {}, ...idx } : { projects: {}, repos: {}, listed: {}, partial: {} };
}
export const readSummaries = (dataDir, org) => readJson(summariesPath(dataDir, org), {});
export const writeSummaries = (dataDir, org, value) => writeJson(summariesPath(dataDir, org), value);

/** A project of the index by id or name (case-insensitive). */
export function findProject(idx, ref) {
  if (!ref) return null;
  return Object.values(idx.projects || {}).find((p) => lc(p.id) === lc(ref) || lc(p.name) === lc(ref)) || null;
}

/**
 * The index from one `ado` response (core_list_projects, repo_repository list/get). Returns a short description of
 * what was recorded, or null. Only real, successful responses count.
 */
export function captureIndex(dataDir, org, toolName, input = {}, response) {
  const name = String(toolName).split("__").pop();
  if (!org || failed(response) || !["core_list_projects", "repo_repository"].includes(name)) return null;
  const objs = responseObjects(response);
  const idx = readIndex(dataDir, org);
  const at = nowIso();
  if (name === "core_list_projects") {
    const projects = objs.filter((o) => isGuid(o?.id) && typeof o?.name === "string" && !o.fields && !("webUrl" in o));
    if (!projects.length) return null;
    for (const p of projects) idx.projects[lc(p.id)] = { id: p.id, name: p.name, at };
    idx.projectsAt = at;
    writeJson(indexPath(dataDir, org), { ...idx, org, updated: at });
    return `${projects.length} project(s) indexed`;
  }
  if (input.action === "list") {
    const proj = findProject(idx, input.project) || (input.project ? { id: isGuid(input.project) ? input.project : null, name: isGuid(input.project) ? null : String(input.project) } : null);
    if (!proj) return null;
    const repos = objs.filter((o) => isGuid(o?.id) && typeof o?.name === "string" && ("webUrl" in o || "size" in o || "isDisabled" in o));
    const key = lc(proj.name || proj.id);
    const full = !Number(input.skip) && repos.length < (Number(input.top) || 100) && !input.repoNameFilter;
    if (full) { // the complete list of the project: repositories that are gone leave the index
      const keep = new Set(repos.map((r) => lc(r.id)));
      for (const [k, r] of Object.entries(idx.repos)) if ((lc(r.project) === lc(proj.name) || (proj.id && lc(r.projectId) === lc(proj.id))) && !keep.has(k)) delete idx.repos[k];
    }
    for (const r of repos) {
      const prev = idx.repos[lc(r.id)] || {};
      idx.repos[lc(r.id)] = { ...prev, id: r.id, name: r.name, project: proj.name || prev.project || null, projectId: proj.id || prev.projectId || null, isDisabled: r.isDisabled === true, size: Number(r.size) || 0, webUrl: r.webUrl || prev.webUrl || null, at };
    }
    idx.listed[key] = at;
    if (repos.length >= (Number(input.top) || 100)) idx.partial[key] = true; else delete idx.partial[key];
    writeJson(indexPath(dataDir, org), { ...idx, org, updated: at });
    return `${repos.length} repositor${repos.length === 1 ? "y" : "ies"} of ${proj.name || proj.id} indexed`;
  }
  if (input.action === "get") {
    const r = objs.find((o) => isGuid(o?.id) && typeof o?.name === "string" && o.project && isGuid(o.project.id));
    if (!r) return null;
    idx.projects[lc(r.project.id)] = { ...(idx.projects[lc(r.project.id)] || {}), id: r.project.id, name: r.project.name, at };
    const prev = idx.repos[lc(r.id)] || {};
    // an empty repository has no default branch (its size can also read 0 for a while after the first push)
    idx.repos[lc(r.id)] = { ...prev, id: r.id, name: r.name, project: r.project.name, projectId: r.project.id, defaultBranch: r.defaultBranch || null, empty: !r.defaultBranch, remoteUrl: r.remoteUrl || prev.remoteUrl || null, isDisabled: r.isDisabled === true, size: Number(r.size) || prev.size || 0, at };
    writeJson(indexPath(dataDir, org), { ...idx, org, updated: at });
    return `repository ${r.project.name}/${r.name} indexed (default branch ${r.defaultBranch || "none — empty repository"})`;
  }
  return null;
}

/**
 * The index from a browser read answer (lib/browser.mjs; the hook has checked that the plugin's own script produced
 * it): `projects` — every project the browser's account sees; `repositories` — one page of ALL repositories of the
 * organization (with project and default branch). When the last page has come in, repositories that were not in this
 * listing leave the index and every project counts as listed.
 */
export function captureBrowserIndex(dataDir, org, answer) {
  if (!org || !answer?.ok || String(answer.org || "").toLowerCase() !== lc(org)) return null;
  const idx = readIndex(dataDir, org);
  const at = nowIso();
  if (answer.kind === "projects") {
    const projects = (Array.isArray(answer.data) ? answer.data : []).filter((p) => isGuid(p?.id) && typeof p?.name === "string");
    if (!projects.length) return null;
    for (const p of projects) idx.projects[lc(p.id)] = { id: p.id, name: p.name, at };
    idx.projectsAt = at;
    writeJson(indexPath(dataDir, org), { ...idx, org, updated: at });
    return `${projects.length} project(s) indexed (browser)`;
  }
  if (answer.kind !== "repositories") return null;
  const d = answer.data || {};
  const repos = (Array.isArray(d.repositories) ? d.repositories : []).filter((r) => isGuid(r?.id) && typeof r?.name === "string" && isGuid(r?.project?.id) && typeof r.project.name === "string");
  const skip = Number(d.skip) || 0;
  const total = Number(d.total) || 0;
  if (skip === 0) idx.browserScan = { at, pages: [] };
  if (idx.browserScan && !idx.browserScan.pages.includes(skip)) idx.browserScan.pages.push(skip);
  for (const r of repos) {
    idx.projects[lc(r.project.id)] ||= { id: r.project.id, name: r.project.name, at };
    const prev = idx.repos[lc(r.id)] || {};
    idx.repos[lc(r.id)] = { ...prev, id: r.id, name: r.name, project: r.project.name, projectId: r.project.id, defaultBranch: r.defaultBranch || null, empty: !r.defaultBranch, isDisabled: r.isDisabled === true, size: Number(r.size) || 0, webUrl: r.webUrl || prev.webUrl || null, remoteUrl: r.remoteUrl || prev.remoteUrl || null, at };
  }
  const last = skip + repos.length >= total;
  // only a complete listing (every page of the same scan) may remove repositories
  const pageSize = Number(d.top) || repos.length || 1;
  const complete = last && idx.browserScan && Array.from({ length: Math.ceil((skip + 1) / pageSize) }, (_, i) => i * pageSize).every((s) => idx.browserScan.pages.includes(s));
  if (complete) {
    const scan = Date.parse(idx.browserScan.at);
    for (const [k, r] of Object.entries(idx.repos)) if (Date.parse(r.at || 0) < scan) delete idx.repos[k];
    for (const p of Object.values(idx.projects)) idx.listed[lc(p.name)] = at;
    idx.partial = {};
    delete idx.browserScan;
  }
  writeJson(indexPath(dataDir, org), { ...idx, org, updated: at });
  return `${repos.length} repositor${repos.length === 1 ? "y" : "ies"} indexed (browser, ${Math.min(skip + repos.length, total)} of ${total})${last ? "" : ` — next page: factory browser_read {what: "repositories", skip: ${skip + repos.length}}`}`;
}

/**
 * Every repository the plugin knows for this session: the index, plus repositories given to session_set (older
 * sessions and tests; their project is the session project). Index entries win.
 */
export function knownRepos(session, dataDir) {
  if (!session?.org) return [];
  const idx = dataDir ? readIndex(dataDir, session.org) : { repos: {} };
  const out = new Map();
  for (const r of session.repos || []) out.set(lc(r.id || `${r.project || session.project}/${r.name}`), { ...r, project: r.project || session.project, projectId: r.projectId || null });
  for (const r of Object.values(idx.repos || {})) {
    const k = [...out.entries()].find(([, v]) => (v.id && lc(v.id) === lc(r.id)) || (!v.id && lc(v.name) === lc(r.name) && lc(v.project) === lc(r.project)))?.[0];
    if (k) out.delete(k);
    out.set(lc(r.id), { ...r });
  }
  return [...out.values()];
}

/** Projects the session may read code from: the index, else only the session (board) project. */
export function knownProjects(session, dataDir) {
  if (!session?.org) return [];
  const idx = dataDir ? readIndex(dataDir, session.org) : { projects: {} };
  const out = Object.values(idx.projects || {}).map((p) => ({ id: p.id, name: p.name }));
  if (!out.some((p) => lc(p.name) === lc(session.project) || lc(p.id) === lc(session.project))) out.push({ id: null, name: session.project });
  for (const r of knownRepos(session, dataDir)) if (r.project && !out.some((p) => lc(p.name) === lc(r.project))) out.push({ id: r.projectId || null, name: r.project });
  return out;
}

/**
 * A repository from a tool argument: its id, or its name together with its project (names repeat across projects).
 * Returns {repo} | {ambiguous: [repos]} | {missing: true}.
 */
export function resolveRepo(repos, arg, project) {
  if (!arg) return { missing: true };
  const byId = repos.find((r) => r.id && lc(r.id) === lc(arg));
  if (byId) return { repo: byId };
  const named = repos.filter((r) => lc(r.name) === lc(arg) && (!project || lc(r.project) === lc(project) || (r.projectId && lc(r.projectId) === lc(project))));
  if (named.length === 1) return { repo: named[0] };
  if (named.length > 1) return { ambiguous: named };
  return { missing: true };
}

/** Does a tool's repository argument (+ project) mean this repository? */
export function sameRepoRef(repo, arg, project) {
  if (!repo || !arg) return false;
  if (repo.id && lc(repo.id) === lc(arg)) return true;
  if (lc(repo.name) !== lc(arg)) return false;
  return !project || lc(repo.project) === lc(project) || (!!repo.projectId && lc(repo.projectId) === lc(project));
}

/** Age and gaps of the index, for /ipayout:start and /ipayout:index. */
export function indexStatus(dataDir, org, maxAgeDays = 7) {
  const idx = readIndex(dataDir, org);
  const sums = readSummaries(dataDir, org);
  const repos = Object.values(idx.repos || {}).filter((r) => !r.isDisabled);
  const projects = Object.values(idx.projects || {});
  const unlisted = projects.filter((p) => !idx.listed?.[lc(p.name)] && !idx.listed?.[lc(p.id)]).map((p) => p.name);
  const missing = repos.filter((r) => !sums[lc(r.id)]?.summary && r.empty !== true).map((r) => `${r.project}/${r.name}`);
  const oldest = repos.map((r) => Date.parse(sums[lc(r.id)]?.at || 0)).reduce((a, b) => Math.min(a, b), Infinity);
  const ageDays = Number.isFinite(oldest) ? Math.floor((Date.now() - oldest) / 86_400_000) : null;
  return {
    projects: projects.length, repositories: repos.length, projectsListedAt: idx.projectsAt || null,
    unlistedProjects: unlisted, partial: Object.keys(idx.partial || {}),
    withoutSummary: missing.slice(0, 50), withoutSummaryCount: missing.length,
    oldestSummaryDays: ageDays,
    stale: !projects.length || unlisted.length > 0 || missing.length > 0 || (ageDays !== null && ageDays > maxAgeDays),
  };
}

/** The index as Claude needs it to compare a ticket with the repositories: one line per repository. */
export function indexTable(dataDir, org) {
  const idx = readIndex(dataDir, org);
  const sums = readSummaries(dataDir, org);
  return Object.values(idx.repos || {}).filter((r) => !r.isDisabled)
    .sort((a, b) => `${a.project}/${a.name}`.localeCompare(`${b.project}/${b.name}`))
    .map((r) => ({ id: r.id, project: r.project, repository: r.name, defaultBranch: r.defaultBranch || null, empty: r.empty === true || undefined, about: sums[lc(r.id)]?.summary || null }));
}
