import { createHash } from "node:crypto";
// Evidence from REAL Azure DevOps MCP responses. The PostToolUse hook passes each successful `ado` write call
// here; the result is stored in the run, and the factory's gates and reports use only this — never the agent's
// own claims about what it did.

/** Microsoft's MCP wraps repository/ticket content in "untrusted content" markers; return the inner text. */
export function unwrap(text) {
  const m = String(text).match(/^<<(\w+)>>[^\n]*<<\1>>\n([\s\S]*?)\n?<<\/\1>>\s*$/);
  return m ? m[2] : String(text);
}

/** All text blocks of an MCP tool response, unwrapped. */
export function responseTexts(resp) {
  const out = [];
  const visit = (v) => {
    if (v == null) return;
    if (typeof v === "string") { out.push(unwrap(v)); return; }
    if (Array.isArray(v)) { v.forEach(visit); return; }
    if (typeof v === "object") {
      if (v.type === "text" && typeof v.text === "string") { out.push(unwrap(v.text)); return; }
      if (Array.isArray(v.content)) v.content.forEach(visit);
    }
  };
  visit(resp);
  return out;
}

/** All JSON objects found in an MCP tool response (content blocks with JSON text, or plain objects). */
export function responseObjects(resp) {
  const out = [];
  const visit = (v) => {
    if (v == null) return;
    if (typeof v === "string") {
      const t = unwrap(v).trim();
      if (t.startsWith("{") || t.startsWith("[")) { try { visit(JSON.parse(t)); } catch { /* not JSON */ } }
      return;
    }
    if (Array.isArray(v)) { v.forEach(visit); return; }
    if (typeof v === "object") {
      if (v.type === "text" && typeof v.text === "string") { visit(unwrap(v.text)); return; }
      if (Array.isArray(v.content)) { v.content.forEach(visit); if (Object.keys(v).length === 1) return; }
      out.push(v);
    }
  };
  visit(resp);
  return out;
}

const isError = (resp) => {
  const s = JSON.stringify(resp ?? "");
  return /"isError"\s*:\s*true/.test(s) || /^"?(Error|error)[: ]/.test(s.replace(/^\[?\{?"?type"?:"?text"?,"?text"?:"?/, ""));
};
const now = () => new Date().toISOString();
// "the item does not exist" from Azure Repos (TF401174) — not a missing repository, branch or permission
const OTHER_FAILURE = /TF401019|TF401027|TF401175|TF400813|TF400898|permission|not authori[sz]ed|unauthori[sz]ed|forbidden|\b40[13]\b/i;
export const itemNotFound = (t) => /TF401174|GitItemNotFoundException/.test(String(t))
  || (!OTHER_FAILURE.test(String(t)) && /\b(item|file|path)\b[^\n]{0,200}\b(could not be found|was not found|not found|does not exist)\b|\b404\b/i.test(String(t)));
/** Azure DevOps' error JSON passed through as if it were file content (the MCP server may not flag it). */
export function isItemNotFoundBody(t) {
  const s = String(t ?? "").trim();
  if (!s.startsWith("{") || s.length > 4000) return false;
  try { const o = JSON.parse(s); return /ItemNotFoundException/.test(String(o?.typeName)) || (/^TF401174:/.test(String(o?.message)) && "innerException" in o); } catch { return false; }
}
/** Short content hash used for reviewed files, delivered files and the guard's insert records. */
export const hashText = (t) => createHash("sha256").update(String(t)).digest("hex").slice(0, 16);
/** What Claude sends as a file's content at delivery; the guard replaces it with the exact reviewed file. */
export const FILL = "@ipayout:file";
const strip = (r) => String(r || "").replace(/^refs\/heads\//, "");
const fieldOf = (o, name) => o?.fields?.[name] ?? null;

/**
 * Is a call about this run's repository? Repository names repeat across projects, and the parts of one ticket use
 * the same branch name in several repositories — so the branch alone never identifies a run.
 */
export function runRepoMatches(run, input = {}) {
  const arg = input.repositoryId ?? input.repository;
  const repo = run.repo || {};
  if (arg === undefined || arg === null || arg === "") return true; // the ado tools always name the repository; nothing to compare
  if (repo.id && lc(repo.id) === lc(arg)) return true;
  if (!repo.name || lc(repo.name) !== lc(arg)) return false;
  return !input.project || !repo.project || lc(repo.project) === lc(input.project) || (!!repo.projectId && lc(repo.projectId) === lc(input.project));
}

/**
 * Record what an `ado` MCP write call really did, on the run it belongs to.
 * Returns a short description (for the audit log) or null when the call is not about this run.
 */
export function capture(run, toolName, input = {}, response) {
  const name = toolName.split("__").pop();
  const ev = (run.evidence ||= { workItem: [], branch: null, pr: null, prComments: [] });
  ev.workItem ||= [];
  ev.prComments ||= [];
  const ownsTicket = run.kind !== "part"; // the parts of a multi-repo ticket never change the ticket themselves
  const objs = responseObjects(response);
  const failed = isError(response);

  if (name === "repo_create_branch") {
    if (strip(input.branchName) !== run.plannedBranch || !runRepoMatches(run, input)) return null;
    ev.branch = { name: strip(input.branchName), ok: !failed, at: now() };
    return `branch ${ev.branch.name} ${failed ? "FAILED" : "created"}`;
  }

  if (name === "wit_work_item_write" && input.action === "update" && Number(input.id) === Number(run.workItemId) && ownsTicket) {
    const after = objs.find((o) => o.fields) || null;
    const who = identityOf(fieldOf(after, "System.ChangedBy"));
    if (who && !failed) { ev.actor = who; run.user ||= who.email; } // the signed-in user, as Azure DevOps reports it
    const entry = {
      at: now(), ok: !failed && !!after,
      state: fieldOf(after, "System.State"), tags: fieldOf(after, "System.Tags"),
      assignedTo: fieldOf(after, "System.AssignedTo")?.uniqueName || fieldOf(after, "System.AssignedTo") || null,
      stage: run.state,
    };
    ev.workItem.push(entry);
    return `ticket #${run.workItemId} ${entry.ok ? `→ ${entry.state} [${entry.tags || ""}]` : "update FAILED"}`;
  }

  if (name === "wit_work_item_comment_write" && Number(input.workItemId) === Number(run.workItemId) && ownsTicket) {
    const m = mentionsOf(input, objs, failed);
    ev.workItem.push({ at: now(), ok: !failed, comment: true, commentId: objs.find((o) => o?.id && "text" in o)?.id, stage: run.state, ...(m.asked.length ? { mentioned: m.asked.filter((e) => !m.missed.includes(e)), notMentioned: m.missed } : {}) });
    if (failed) return `ticket #${run.workItemId} comment FAILED`;
    if (m.missed.length) return { what: `ticket #${run.workItemId} comment added — @mention NOT resolved for ${m.missed.join(", ")}`, tell: `⚠ the question comment on #${run.workItemId} did NOT notify ${m.missed.join(", ")}: Azure DevOps does not know that address, so nobody was emailed. Tell the user and ask whom to ask instead (a work email), then post the questions again.` };
    if (m.asked.length) return { what: `ticket #${run.workItemId} comment added — @mention resolved for ${m.asked.join(", ")}`, note: `the comment on #${run.workItemId} @mentions ${m.asked.join(", ")} — Azure DevOps emails them a link to the ticket.` };
    return `ticket #${run.workItemId} comment added`;
  }

  if (name === "repo_file" && run.state === "preparing_workspace" && strip(input.version) === run.plannedBranch && runRepoMatches(run, input)) {
    if (input.action === "list_directory") {
      const list = objs.find((o) => Array.isArray(o.items));
      if (!list || failed) return null;
      const files = list.items.filter((i) => !i.isFolder && i.gitObjectType !== 2).map((i) => i.path);
      ev.tree = { files: [...new Set([...(ev.tree?.files || []), ...files])], commitId: list.items[0]?.commitId || ev.tree?.commitId || null, at: now() };
      return `listed ${files.length} files of ${run.plannedBranch}`;
    }
    const text = input.action === "get_content" ? responseTexts(response).join("") : "";
    // Azure DevOps' "this file does not exist" — as a failed call, or as its error body returned like content
    const missingFile = input.action === "get_content" && (failed ? itemNotFound(text || JSON.stringify(response ?? "")) : isItemNotFoundBody(text));
    if (missingFile && /^\/?\.ipayout\.json$/.test(String(input.path || ""))) {
      ev.repoConfigAbsent = { at: now() }; // the repository has no rules file: only Azure DevOps' own answer counts
      return "the branch has no .ipayout.json (Azure DevOps: not found)";
    }
    if (missingFile) {
      // Azure DevOps' own answer that a path does not exist yet: a planned NEW file may be created there (and only
      // then — a copy of the planned files only must never "create" a file that really exists and was not copied)
      const p = `/${String(input.path || "").replaceAll("\\", "/").replace(/^\/+/, "")}`;
      const absent = { ...(ev.absentFiles || {}), [p]: now() };
      ev.absentFiles = Object.fromEntries(Object.entries(absent).slice(-300));
      return { what: `${input.path} does not exist on ${run.plannedBranch} (Azure DevOps: not found)`, note: `${input.path} does not exist on ${run.plannedBranch} (Azure DevOps: not found) — nothing was written; fine for a NEW file of the plan, otherwise list the folder again.` };
    }
    if (input.action === "get_content" && !failed) {
      return { importFile: { path: input.path, content: text }, what: `imported ${input.path}` };
    }
  }

  if (name === "repo_file_write" && run.state === "pushing_branch" && strip(input.branchName) === run.plannedBranch && runRepoMatches(run, input)) {
    ev.filesWritten ||= {};
    // Claude Code runs the tool with the guard's rewritten input and passes that same input to this hook, so this
    // is exactly what went to Azure Repos. Never the local file: a placeholder here was really committed, its hash
    // never matches the review, and delivery_verify keeps the file pending.
    const placeholder = input.content === FILL;
    ev.filesWritten[input.path] = { ok: !failed, at: now(), sha: hashText(input.content || ""), ...(placeholder ? { placeholder: true } : {}) };
    if (placeholder && !failed) return { what: `${input.path} committed WITHOUT the reviewed content (placeholder text) to ${run.plannedBranch}`, warn: true };
    return `${input.path} ${failed ? "write FAILED" : "committed to " + run.plannedBranch}`;
  }

  if (name === "repo_pull_request_write") {
    if (input.action === "create" && strip(input.sourceRefName) === run.workspace?.branch && runRepoMatches(run, input)) {
      const pr = objs.find((o) => o.pullRequestId) || null;
      ev.pr = pr && !failed
        ? { id: pr.pullRequestId, isDraft: pr.isDraft === true, status: pr.status || "active", url: prWebUrl(run, pr.pullRequestId), at: now() }
        : { ok: false, error: JSON.stringify(response).slice(0, 300), at: now() };
      return ev.pr.id ? `PR !${ev.pr.id} created (draft: ${ev.pr.isDraft})` : "PR create FAILED";
    }
  }

  // a PR create whose answer was lost (timeout): the PR may exist. Listing or reading the repository's pull requests
  // records the one from this run's branch, so a second create is refused instead of opening a duplicate.
  if (name === "repo_pull_request" && ["list", "get"].includes(input.action) && !failed && run.state === "creating_pull_request" && !ev.pr?.id && run.workspace?.branch) {
    const found = objs.find((o) => o?.pullRequestId && strip(o.sourceRefName) === run.workspace.branch && (o.status ?? "active") === "active"
      && (!o.repository?.name || !run.repo?.name || lc(o.repository.name) === lc(run.repo.name)) && (!o.repository?.id || !run.repo?.id || lc(o.repository.id) === lc(run.repo.id)));
    if (found) {
      ev.pr = { id: found.pullRequestId, isDraft: found.isDraft === true, status: found.status || "active", url: prWebUrl(run, found.pullRequestId), at: now(), recovered: true };
      return { what: `PR !${found.pullRequestId} found for ${run.workspace.branch} (created earlier; its answer was lost)`, note: `PR !${found.pullRequestId} already exists for ${run.workspace.branch} — do not create another one; link it to the ticket.` };
    }
  }

  // the ticket linked to this run's PR (also across projects: the ticket's board project and the code's project)
  if (name === "wit_work_item_link_write" && input.action === "link_to_pull_request" && ev.pr?.id && Number(input.pullRequestId) === ev.pr.id
    && Number(input.workItemId) === Number(run.workItemId) && runRepoMatches(run, { repositoryId: input.repositoryId })) {
    const already = failed && /already exists|relation already|TF201035/i.test(JSON.stringify(response ?? ""));
    ev.prLink = { ok: !failed || already, at: now(), ...(already ? { already: true } : {}) };
    return `ticket #${run.workItemId} ${ev.prLink.ok ? "linked to" : "link FAILED for"} PR !${ev.pr.id}`;
  }

  if (name === "repo_pull_request_thread_write" && ev.pr?.id && Number(input.pullRequestId) === ev.pr.id && (!input.repositoryId || runRepoMatches(run, input))) {
    ev.prComments.push({ at: now(), ok: !failed, action: input.action });
    return `PR !${ev.pr.id} comment ${failed ? "FAILED" : "added"}`;
  }
  return null;
}

// ---------------------------------------------------------------- board: reads, approved changes, new items

const lc = (s) => String(s ?? "").toLowerCase();
const SEEN_MAX = 1000;

/** Work items in a response: objects with a numeric id and fields, also inside {value: [...]}. */
function workItemsIn(response) {
  const out = [];
  const add = (o) => { if (o && typeof o === "object" && Number.isInteger(Number(o.id)) && o.fields && typeof o.fields === "object") out.push(o); };
  for (const o of responseObjects(response)) {
    add(o);
    if (Array.isArray(o?.value)) o.value.forEach(add);
  }
  return out;
}

/**
 * What an `ado` call tells the board gates, from the REAL response: items read from the session project (state and
 * revision, for the triage gate), the states of a type, the result of an approved state change, and a created item.
 * Returns {patch, events, notes}; the caller writes the patch into the session and the events into the audit log.
 */
export function captureBoard(session, toolName, input = {}, response, at = now()) {
  const out = { patch: null, events: [], notes: [], warnings: [] };
  if (!session?.project) return out;
  const name = toolName.split("__").pop();
  const failed = isError(response);
  const items = failed ? [] : workItemsIn(response);
  const inProject = (it) => lc(it.fields["System.TeamProject"]) === lc(session.project);
  const patch = {};

  const reads = (name === "wit_work_item" && ["get", "get_batch"].includes(input.action))
    || (name === "wit_work_item_write" && ["update", "create"].includes(input.action));
  if (reads && items.some(inProject)) {
    const seen = { ...(session.seen || {}) };
    for (const it of items.filter(inProject)) {
      const who = identityOf(it.fields["System.AssignedTo"]);
      seen[String(it.id)] = {
        type: it.fields["System.WorkItemType"] ?? null, state: it.fields["System.State"] ?? null, rev: Number(it.rev) || null,
        title: it.fields["System.Title"] === undefined ? (session.seen?.[String(it.id)]?.title ?? null) : String(it.fields["System.Title"]).slice(0, 255),
        assignedTo: who?.email ?? null, at,
      };
    }
    const keys = Object.keys(seen);
    if (keys.length > SEEN_MAX) for (const k of keys.sort((x, y) => String(seen[x].at).localeCompare(String(seen[y].at))).slice(0, keys.length - SEEN_MAX)) delete seen[k];
    patch.seen = seen;
  }

  // a type read without the session project could come from another project's process (the server asks which)
  if (name === "wit_work_item" && input.action === "get_type" && !failed && lc(input.project) === lc(session.project)) {
    const t = responseObjects(response).find((o) => typeof o?.name === "string" && Array.isArray(o.states));
    if (t) {
      patch.types = {
        ...(session.types || {}),
        [lc(t.name)]: {
          name: t.name,
          states: t.states.filter((st) => st?.name).map((st) => ({ name: st.name, category: st.category ?? null })),
          fields: (Array.isArray(t.fields) ? t.fields : []).map((f) => f?.referenceName).filter(Boolean).slice(0, 400),
        },
      };
    }
  }

  const setsState = (to) => (Array.isArray(input.updates) ? input.updates : []).some((o) => lc(o?.path) === "/fields/system.state" && o?.value === to);
  const change = name === "wit_work_item_write" && input.action === "update"
    ? session.triage?.changes?.find((c) => Number(c.id) === Number(input.id) && setsState(c.to)) : null;
  if (change) {
    const after = items.find((it) => Number(it.id) === Number(input.id));
    const ok = !failed && !!after && after.fields["System.State"] === change.to;
    out.events.push({
      log: session.triage.approvalId, actor: "azure-devops", event: "triage_applied", id: change.id, from: change.from, to: change.to, ok,
      state: after?.fields["System.State"] ?? null, boardColumn: after?.fields["System.BoardColumn"] ?? null, rev: after?.rev ?? null,
      error: ok ? null : JSON.stringify(response ?? "").slice(0, 300),
    });
    if (ok && !after.fields["System.BoardColumn"]) {
      out.notes.push(`#${change.id} is now "${change.to}", but the board may have no column for that state, so the card can be hidden — add a column mapped to "${change.to}" (Board settings → Columns; /ipayout:admin step 3).`);
    }
  }

  if (name === "wit_work_item_write" && input.action === "create" && session.draft && !session.draft.createdId) {
    const it = items[0];
    if (it && inProject(it)) {
      const id = Number(it.id);
      const title = it.fields["System.Title"] ?? "";
      patch.draft = { ...session.draft, createdId: id };
      patch.created = [...(session.created || []), { id, title, type: it.fields["System.WorkItemType"] ?? session.draft.workItemType, at, approvalId: session.draft.approvalId }];
      out.events.push({ log: session.draft.approvalId, actor: "azure-devops", event: "created", id, title });
      out.notes.push(`ipayout: Azure DevOps created #${id} "${title}" — next: the /ipayout:ticket procedure for #${id}.`);
    } else if (failed) {
      out.events.push({ log: session.draft.approvalId, actor: "azure-devops", event: "create_failed", error: JSON.stringify(response ?? "").slice(0, 300) });
      out.notes.push("ipayout: Azure DevOps did not create the work item (see its message). The approval is used up — change the draft if needed and approve it again with /ipayout:new.");
    } else {
      out.events.push({ log: session.draft.approvalId, actor: "azure-devops", event: "create_unconfirmed", response: JSON.stringify(response ?? "").slice(0, 300) });
      out.notes.push("ipayout: Azure DevOps answered, but the plugin could not read the new work item's id. It may exist — look for it on the board (or with a query) before creating it again.");
    }
  }

  // board columns (/ipayout:board-setup): the plan as the plugin's own tool computed it inside the Azure DevOps server
  // — the guard shows exactly this when asking to save, and allows exactly this hash
  if (name === "work_board_columns" && input.action === "plan" && !failed) {
    const p = responseObjects(response).find((o) => o?.kind === "ipayout-columns-plan");
    if (p && lc(p.project) === lc(session.project) && /^[0-9a-f]{16}$/.test(String(p.hash))) {
      patch.pendingColumns = { hash: p.hash, project: p.project, team: String(p.team || ""), board: { id: p.board?.id ?? null, name: p.board?.name ?? null },
        before: String(p.before || "").slice(0, 1200), after: String(p.after || "").slice(0, 1200), changes: Array.isArray(p.changes) ? p.changes.slice(0, 10) : [], problems: Array.isArray(p.problems) ? p.problems.slice(0, 5) : [], at };
    }
  }
  // the board's stages (work starts / PR opened / merged) for the session project, as the plugin's tool computed them
  if (name === "work_board_columns" && ["targets", "plan"].includes(input.action) && !failed) {
    const t = responseObjects(response).find((o) => ["ipayout-board-targets", "ipayout-columns-plan"].includes(o?.kind) && o.targets);
    if (t && lc(t.project) === lc(session.project)) patch.boardTargets = { team: String(t.team || ""), board: t.board?.name ?? null, targets: t.targets, ...(Array.isArray(t.reviewCandidates) ? { reviewCandidates: t.reviewCandidates.slice(0, 20) } : {}), at };
  }
  if (name === "work_board_columns_write") {
    const pend = session.pendingColumns;
    const log = /^[0-9a-f]{16}$/.test(String(input.hash)) ? `board-${input.hash}` : null;
    const r = failed ? null : responseObjects(response).find((o) => o?.kind === "ipayout-columns-saved");
    if (r) {
      if (log) out.events.push({ log, actor: "azure-devops", event: "columns_saved", project: session.project, team: r.team, board: r.board?.name, verified: !!r.verified, problems: r.problems || [], before: r.before, after: r.after, approvedBy: session.user?.email || null });
      patch.pendingColumns = null;
      if (r.verified) out.notes.push(`ipayout: Azure DevOps saved the board columns of ${r.board?.name}: ${r.after}. Existing columns are unchanged. Re-check System.BoardColumn of the tickets in those states.`);
      else out.warnings.push(`ipayout: the board columns were saved, but the result differs from the plan: ${(r.problems || []).join("; ")}. Show this to the user; fix it in Board settings → Columns (/ipayout:admin step 3).`);
    } else {
      if (log) out.events.push({ log, actor: "azure-devops", event: "columns_failed", project: session.project, team: input.team, board: input.board, error: JSON.stringify(response ?? "").slice(0, 300), before: pend?.before || null });
      out.notes.push(`ipayout: the board columns were NOT saved (${JSON.stringify(response ?? "").slice(0, 200)}). No permission (Team or Project Administrator needed) → show the manual steps (/ipayout:admin step 3); "changed since the plan" → plan again.`);
    }
  }

  // a repository's .ipayout.json as Azure Repos returned it (payout paths for the plan approval prompt); keyed by the
  // repository id (names repeat across projects), else by name
  const sessionRepo = (session.repos || []).find((r) => runRepoMatches({ repo: r }, { repositoryId: input.repositoryId || input.repository, project: input.project }));
  const onDefault = !input.version || lc(String(input.version).replace(/^refs\/heads\//, "")) === lc(String(sessionRepo?.defaultBranch || "").replace(/^refs\/heads\//, ""));
  if (name === "repo_file" && input.action === "get_content" && !failed && sessionRepo && onDefault && /^\/?\.ipayout\.json$/.test(String(input.path || ""))) {
    const repo = lc(sessionRepo.id || sessionRepo.name);
    try {
      const conf = JSON.parse(responseTexts(response).join(""));
      if (repo && conf && typeof conf === "object") {
        patch.repoConfig = { ...(session.repoConfig || {}), [repo]: { sensitive: conf.sensitive && Array.isArray(conf.sensitive.paths) ? { paths: conf.sensitive.paths.map(String).slice(0, 50), label: conf.sensitive.label || "payout-code" } : null, at } };
      }
    } catch { /* not JSON: ignored */ }
  }

  if (Object.keys(patch).length) out.patch = patch;
  return out;
}

/** A change record read from Azure Repos (`/changes/…/*.md`) → its machine-readable entry, or null. */
export function changeRecordIn(input, response, ledgerDir = "changes", parse) {
  if (input.action !== "get_content" || isError(response)) return null;
  const path = String(input.path || "").replace(/^\/+/, "");
  if (!path.startsWith(`${ledgerDir}/`) || !path.endsWith(".md")) return null;
  if (input.version && !/^(refs\/heads\/)?(main|master|develop|trunk)$/i.test(String(input.version))) return null; // merged records only
  let entry = null;
  try { entry = parse(responseTexts(response).join("")); } catch { return null; } // a malformed record is ignored
  return entry?.runId ? { ...entry, repository: entry.repository || input.repositoryId || null, file: path } : null;
}

/** Azure DevOps identity field → {name, email}; accepts the object form or "Name <email>". */
const GUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/**
 * Which `@<email>` mentions in a comment really became Azure DevOps mentions (and so an email)?
 * The MCP replaces a known address with `@<identity id>` (Markdown) or a data-vss-mention link (HTML); an unknown one
 * stays as escaped text. Judged from the comment Azure DevOps stored, not from what Claude sent.
 */
export function mentionsOf(input, objs, failed) {
  const asked = [...new Set([...String(input.text ?? "").matchAll(/@<([^<>\s]+@[^<>\s]+)>/g)].map((x) => x[1].toLowerCase()))];
  if (!asked.length || failed) return { asked, missed: [] };
  const c = objs.find((o) => o && typeof o.text === "string") || {};
  const stored = `${c.text || ""} ${c.renderedText || ""}`;
  const ids = new Set([...stored.matchAll(new RegExp(`@<(${GUID})>|data-vss-mention="version:[\\d.]+,(${GUID})"`, "gi"))].map((x) => (x[1] || x[2]).toLowerCase()));
  // a still-visible address was not resolved; if all resolved, the stored text has as many identities as addresses
  const missed = asked.filter((e) => stored.toLowerCase().includes(e));
  return { asked, missed: ids.size >= asked.length ? [] : missed.length ? missed : asked.slice(ids.size) };
}

export function identityOf(v) {
  if (!v) return null;
  if (typeof v === "object") return v.uniqueName ? { name: v.displayName || v.uniqueName, email: v.uniqueName } : null;
  const m = String(v).match(/^(.*?)\s*<([^>]+)>$/);
  return m ? { name: m[1] || m[2], email: m[2] } : null;
}

function prWebUrl(run, id) {
  const repo = run.workspace?.repo || run.repo?.name || "";
  // the PR lives in the repository's own project (it can differ from the ticket's board project)
  return `https://dev.azure.com/${encodeURIComponent(run.org)}/${encodeURIComponent(run.repo?.project || run.project)}/_git/${encodeURIComponent(repo)}/pullrequest/${id}`;
}

/** Was the ticket moved/marked for `stage` according to real responses? */
export function ticketUpdatedDuring(run, stages) {
  return (run.evidence?.workItem || []).some((e) => e.ok && !e.comment && stages.includes(e.stage));
}
