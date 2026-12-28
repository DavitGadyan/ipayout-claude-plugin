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
/** Short content hash used for reviewed files, delivered files and the guard's insert records. */
export const hashText = (t) => createHash("sha256").update(String(t)).digest("hex").slice(0, 16);
/** What Claude sends as a file's content at delivery; the guard replaces it with the exact reviewed file. */
export const FILL = "@ipayout:file";
const strip = (r) => String(r || "").replace(/^refs\/heads\//, "");
const fieldOf = (o, name) => o?.fields?.[name] ?? null;

/**
 * Record what an `ado` MCP write call really did, on the run it belongs to.
 * Returns a short description (for the audit log) or null when the call is not about this run.
 */
export function capture(run, toolName, input = {}, response) {
  const name = toolName.split("__").pop();
  const ev = (run.evidence ||= { workItem: [], branch: null, pr: null, reviewers: [], prComments: [] });
  const objs = responseObjects(response);
  const failed = isError(response);

  if (name === "repo_create_branch") {
    if (strip(input.branchName) !== run.plannedBranch) return null;
    ev.branch = { name: strip(input.branchName), ok: !failed, at: now() };
    return `branch ${ev.branch.name} ${failed ? "FAILED" : "created"}`;
  }

  if (name === "wit_work_item_write" && input.action === "update" && Number(input.id) === Number(run.workItemId)) {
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

  if (name === "wit_work_item_comment_write" && Number(input.workItemId) === Number(run.workItemId)) {
    ev.workItem.push({ at: now(), ok: !failed, comment: true, stage: run.state });
    return `ticket #${run.workItemId} comment ${failed ? "FAILED" : "added"}`;
  }

  if (name === "repo_file" && run.state === "preparing_workspace" && strip(input.version) === run.plannedBranch) {
    if (input.action === "list_directory") {
      const list = objs.find((o) => Array.isArray(o.items));
      if (!list || failed) return null;
      const files = list.items.filter((i) => !i.isFolder && i.gitObjectType !== 2).map((i) => i.path);
      ev.tree = { files: [...new Set([...(ev.tree?.files || []), ...files])], commitId: list.items[0]?.commitId || ev.tree?.commitId || null, at: now() };
      return `listed ${files.length} files of ${run.plannedBranch}`;
    }
    if (input.action === "get_content" && !failed) {
      const text = responseTexts(response).join("");
      return { importFile: { path: input.path, content: text }, what: `imported ${input.path}` };
    }
  }

  if (name === "repo_file_write" && run.state === "pushing_branch" && strip(input.branchName) === run.plannedBranch) {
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
    if (input.action === "create" && strip(input.sourceRefName) === run.workspace?.branch) {
      const pr = objs.find((o) => o.pullRequestId) || null;
      ev.pr = pr && !failed
        ? { id: pr.pullRequestId, isDraft: pr.isDraft === true, status: pr.status || "active", url: prWebUrl(run, pr.pullRequestId), at: now() }
        : { ok: false, error: JSON.stringify(response).slice(0, 300), at: now() };
      return ev.pr.id ? `PR !${ev.pr.id} created (draft: ${ev.pr.isDraft})` : "PR create FAILED";
    }
    if (input.action === "update_reviewers" && ev.pr?.id && Number(input.pullRequestId) === ev.pr.id) {
      ev.reviewers.push({ at: now(), ok: !failed, reviewerIds: input.reviewerIds || [] });
      return `PR !${ev.pr.id} reviewers ${failed ? "FAILED" : "added"}`;
    }
  }

  if (name === "repo_pull_request_thread_write" && ev.pr?.id && Number(input.pullRequestId) === ev.pr.id) {
    ev.prComments.push({ at: now(), ok: !failed, action: input.action });
    return `PR !${ev.pr.id} comment ${failed ? "FAILED" : "added"}`;
  }
  return null;
}

/** Azure DevOps identity field → {name, email}; accepts the object form or "Name <email>". */
export function identityOf(v) {
  if (!v) return null;
  if (typeof v === "object") return v.uniqueName ? { name: v.displayName || v.uniqueName, email: v.uniqueName } : null;
  const m = String(v).match(/^(.*?)\s*<([^>]+)>$/);
  return m ? { name: m[1] || m[2], email: m[2] } : null;
}

function prWebUrl(run, id) {
  const repo = run.workspace?.repo || run.repo?.name || "";
  return `https://dev.azure.com/${encodeURIComponent(run.org)}/${encodeURIComponent(run.project)}/_git/${encodeURIComponent(repo)}/pullrequest/${id}`;
}

/** Was the ticket moved/marked for `stage` according to real responses? */
export function ticketUpdatedDuring(run, stages) {
  return (run.evidence?.workItem || []).some((e) => e.ok && !e.comment && stages.includes(e.stage));
}
