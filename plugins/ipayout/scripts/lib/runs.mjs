// Run store: one JSON checkpoint per run + an append-only audit log (JSONL).
// Implements the workflow state machine of the AI Software Factory spec (section 8).
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { canonical, isInside } from "./paths.mjs";

// Windows: antivirus or the search indexer can hold a file for a moment, so replacing it fails with EPERM/EBUSY.
const RETRY = new Set(["EPERM", "EBUSY", "EACCES"]);
export function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return renameSync(from, to); } catch (e) {
      if (!RETRY.has(e.code) || i >= 8) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
}

export const STATES = [
  "discovering_work_items", "awaiting_ticket_selection", "analyzing_requirements", "discovering_repository",
  "planning", "awaiting_plan_approval", "awaiting_parts", "preparing_workspace", "implementing", "running_checks", "reviewing",
  "changes_requested", "awaiting_delivery_approval", "pushing_branch", "creating_pull_request",
  "updating_work_item", "completed", "blocked", "failed", "cancelled",
];

const NEXT = {
  discovering_work_items: ["awaiting_ticket_selection", "analyzing_requirements"],
  awaiting_ticket_selection: ["analyzing_requirements"],
  analyzing_requirements: ["discovering_repository"],
  discovering_repository: ["planning"],
  planning: ["awaiting_plan_approval"],
  awaiting_plan_approval: ["planning"], // -> preparing_workspace (or awaiting_parts) only through approve()
  awaiting_parts: ["updating_work_item"], // a ticket with several repositories waits for its parts' PRs (gated in run_update)
  preparing_workspace: ["implementing"],
  implementing: ["running_checks"],
  running_checks: ["implementing", "reviewing"],
  reviewing: [], // only through recordReview()
  changes_requested: ["implementing", "running_checks"],
  awaiting_delivery_approval: ["implementing"], // -> pushing_branch only through delivery_files
  pushing_branch: [],
  creating_pull_request: ["updating_work_item", "completed"], // completed: only a part (gated in run_update)
  updating_work_item: ["completed"],
  blocked: [], // back only to the state it was blocked from (external blocks), see transition(); review blocks: run_unblock
  completed: [], failed: [], cancelled: [],
};
const ANYTIME = ["blocked", "failed", "cancelled"];
export const TERMINAL = ["completed", "failed", "cancelled"];
/** States in which the run workspace may be edited: after plan approval, outside a pending review, before delivery. */
export const EDITABLE = ["implementing", "running_checks", "changes_requested"];

export class RunError extends Error {}

export class RunStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dir = join(dataDir, "runs");
    mkdirSync(this.dir, { recursive: true });
  }

  file(id) {
    if (!/^[\w.-]+$/.test(id)) throw new RunError(`invalid run id: ${id}`);
    return join(this.dir, `${id}.json`);
  }

  get(id) {
    const f = this.file(id);
    if (!existsSync(f)) throw new RunError(`run not found: ${id}`);
    return JSON.parse(readFileSync(f, "utf8"));
  }

  save(run) {
    run.updated = new Date().toISOString();
    const f = this.file(run.id);
    const tmp = `${f}.${process.pid}.tmp`; // hooks and the factory are separate processes
    writeFileSync(tmp, JSON.stringify(run, null, 2));
    renameWithRetry(tmp, f); // atomic checkpoint
    return run;
  }

  list({ active } = {}) {
    const runs = readdirSync(this.dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(this.dir, f), "utf8")));
    return runs
      .filter((r) => (active ? !TERMINAL.includes(r.state) : true))
      .sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
  }

  audit(id, event) {
    const line = JSON.stringify({ at: new Date().toISOString(), ...event });
    appendFileSync(join(this.dir, `${id}.audit.jsonl`), redact(line) + "\n");
  }

  readAudit(id, limit = 200) {
    const f = join(this.dir, `${id}.audit.jsonl`);
    if (!existsSync(f)) return [];
    return readFileSync(f, "utf8").trim().split("\n").slice(-limit).map((l) => JSON.parse(l));
  }

  start({ workItemId, title, org, project, user, kind = "ticket", prId }) {
    // one active run per ticket; a PR fix is one per pull request (a ticket can have several PRs, one per repository)
    const existing = this.list({ active: true }).find((r) => r.workItemId === workItemId && r.kind === kind && (kind !== "pr_fix" || !prId || Number(r.prId) === Number(prId)));
    if (existing) return { run: existing, resumed: true };
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    let id = `wi${workItemId}-${kind === "ticket" ? "" : "fix-"}${stamp}`;
    for (let n = 2; existsSync(this.file(id)); n++) id = `wi${workItemId}-${kind === "ticket" ? "" : "fix-"}${stamp}-${n}`; // never overwrite an earlier run
    const run = {
      id,
      kind, workItemId, title, org, project, user, prId: prId ?? null,
      created: new Date().toISOString(),
      state: kind === "ticket" ? "analyzing_requirements" : "planning",
      repo: null, plan: null, approvals: {}, workspace: null,
      checks: [], review: { cycles: 0, decision: null, findings: [] },
      commit: null, push: null, pr: null, workItemUpdates: [], history: [], error: null,
    };
    this.save(run);
    this.audit(run.id, { actor: "factory", event: "run_started", state: run.state, workItemId, kind });
    return { run, resumed: false };
  }

  /**
   * One part of a ticket that changes several repositories: its own repository, workspace, checks, review, branch and
   * PR (all the single-repository steps), started when the parent's plan is approved. The parent keeps the ticket,
   * its claim and moves, the critique and both approvals.
   */
  startPart(parent, { repo, plan, branch, n }) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    let id = `wi${parent.workItemId}-p${n}-${stamp}`;
    for (let k = 2; existsSync(this.file(id)); k++) id = `wi${parent.workItemId}-p${n}-${stamp}-${k}`;
    const run = {
      id, kind: "part", parentId: parent.id, part: n, workItemId: parent.workItemId, title: parent.title, org: parent.org, project: parent.project, user: parent.user, prId: null,
      created: new Date().toISOString(), state: "preparing_workspace",
      repo, repos: [repo], plan, approvals: { plan: { ...parent.approvals.plan, viaParent: parent.id } }, workspace: null, plannedBranch: branch,
      request: parent.request || null, ticketType: parent.ticketType || null,
      checks: [], review: { cycles: 0, decision: null, findings: [] },
      commit: null, push: null, pr: null, workItemUpdates: [], history: [], error: null,
    };
    this.save(run);
    this.audit(run.id, { actor: "factory", event: "part_started", parent: parent.id, repo: `${repo.project}/${repo.name}`, state: run.state });
    return run;
  }

  /** The parts of a multi-repository ticket run (any state). */
  partsOf(parentId) {
    return this.list().filter((r) => r.kind === "part" && r.parentId === parentId).sort((a, b) => (a.part || 0) - (b.part || 0));
  }

  /**
   * Validated state transition. `force` is for internal gate-controlled moves only.
   * `blocked` remembers where it came from (`blockedFrom`) and why (`blockKind`): an "external" block (Azure DevOps,
   * permissions, questions to the author) returns only to that same state; a "review" block (review limit, needs
   * human review) leaves only through run_unblock (confirmed by the user) or cancel — never straight on to review,
   * delivery or the pull request.
   */
  transition(run, to, { actor = "agent", reason = "", force = false, blockKind = "external" } = {}) {
    if (!STATES.includes(to)) throw new RunError(`unknown state: ${to}`);
    if (TERMINAL.includes(run.state)) throw new RunError(`run ${run.id} is ${run.state}; start a new run`);
    const back = run.state === "blocked" && run.blockKind === "external" && run.blockedFrom ? [run.blockedFrom] : [];
    const allowed = [...(NEXT[run.state] || []), ...back, ...ANYTIME].filter((s) => !(run.state === "blocked" && s === "blocked"));
    if (!force && !allowed.includes(to)) {
      const hint = run.state === "blocked" && run.blockKind === "review" ? " (a review block is lifted only by the user: factory run_unblock, or cancel)" : "";
      throw new RunError(`cannot go from ${run.state} to ${to}. Allowed: ${allowed.join(", ")}${hint}`);
    }
    if (to === "blocked") { run.blockedFrom = run.state; run.blockKind = blockKind; }
    run.history.push({ from: run.state, to, actor, reason, at: new Date().toISOString() });
    this.audit(run.id, { actor, event: "transition", from: run.state, to, reason, ...(to === "blocked" ? { blockKind } : {}) });
    run.state = to;
    if (to === "blocked" || to === "failed") run.error = reason || run.error;
    if (run.state !== "blocked") { delete run.blockedFrom; delete run.blockKind; }
    return this.save(run);
  }

  /** Find the active run whose worktree (or main checkout) contains `path` — compared as real paths, so letter
   *  case, slash style, symlinks and Windows short names (C:\\Users\\DAVIDG~1) all match. */
  findByPath(path) {
    const p = canonical(resolve(path));
    const runs = this.list({ active: true });
    const within = (dir) => dir && isInside(canonical(dir), p);
    for (const r of runs) if (within(r.workspace?.worktree)) return { run: r, where: "worktree" };
    for (const r of runs) if (within(r.workspace?.mainPath)) return { run: r, where: "main" };
    return null;
  }
}

const SECRET_RE = [
  /(Authorization:\s*)(Basic|Bearer)\s+[A-Za-z0-9+/=._-]+/gi,
  /("?(?:pat|token|password|secret|PERSONAL_ACCESS_TOKEN|accessToken)"?\s*[:=]\s*")[^"]{6,}"/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
export function redact(text) {
  let t = String(text);
  t = t.replace(SECRET_RE[0], "$1$2 [REDACTED]");
  t = t.replace(SECRET_RE[1], '$1[REDACTED]"');
  t = t.replace(SECRET_RE[2], "[REDACTED PRIVATE KEY]");
  return t;
}
