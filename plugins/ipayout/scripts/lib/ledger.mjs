// Change-request ledger committed into the client repository, one file per request, grouped by requester:
//   <ledger dir>/<requester>/<YYYY-MM-DD>-wi<id>[-fix-<n>].md
// One file per request means parallel PRs never conflict. The JSON block at the end is machine-readable.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";

const MARK = "ipayout-ledger";
export const slugPerson = (p) =>
  String(p?.email || p?.name || "unknown").toLowerCase().replace(/@.*$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "unknown";

export function ledgerPath(run, dir) {
  const day = (run.ledgerDate || new Date().toISOString()).slice(0, 10); // delivery date
  const suffix = run.kind === "pr_fix" ? `-fix-${run.id.split("-").pop()}` : "";
  return posix.join(dir, slugPerson(run.request?.requestedBy), `${day}-wi${run.workItemId}${suffix}.md`); // repo path: "/" everywhere
}

/** Is `file` (repo path, "/" separators) a change record of this run's ticket? Only those are written by the plugin. */
export const isRecordOf = (run, dir) => (file) => {
  const f = String(file).replace(/^\/+/, "");
  return f.startsWith(`${dir}/`) && new RegExp(`-wi${Number(run.workItemId)}(-fix-[\\w-]+)?\\.md$`).test(f);
};

/**
 * Everything that happened in the run, in time order, for people (who did what, when) — built from the run's own
 * checkpoint, the recorded Azure DevOps answers and the audit log (incl. guard blocks), never from Claude's summary.
 */
export function timeline(run, audit = []) {
  const t = [];
  const add = (at, by, event, detail = "") => at && t.push({ at, by, event, detail: String(detail ?? "").replace(/\s+/g, " ").slice(0, 300) });
  add(run.created, "plugin", "run started", `#${run.workItemId} ${run.title}`);
  for (const h of run.history || []) add(h.at, h.actor, `${h.from} → ${h.to}`, h.reason);
  for (const [gate, a] of Object.entries(run.approvals || {})) if (a) add(a.at, a.by, `${gate} approved`, `${a.mode || ""}${a.summary ? ` — ${a.summary}` : ""}`);
  if (run.research) add(run.research.at, "clarifier", `research: ${run.research.recommendation}`, `${run.research.questions.length} question(s); ${run.research.questions.filter((q) => q.decision ? q.decision === "answered" : q.recommend === "answer").length} answered from evidence, ${run.research.questions.filter((q) => q.decision === "assumed").length} assumed, ${run.research.questions.filter((q) => q.decision === "deduced").length} deduced, ${run.research.questions.filter((q) => q.decision === "asked").length} asked${run.research.repository ? `; repository ${run.research.repository.name}` : ""}`);
  for (const [stage, c] of Object.entries(run.critique || {})) if (c) add(c.at, "critic", `${stage} critique: ${c.verdict}`, `${c.summary} (${(c.points || []).length} points)`);
  for (const c of run.checks || []) add(c.at, "plugin", `check ${c.name}: ${c.passed ? "passed" : "FAILED"}`, `${c.command} → exit ${c.exitCode} (${c.durationMs} ms)`);
  for (const r of run.review?.rounds || []) add(r.at, "reviewer", `review: ${r.decision}`, `${r.summary} — ${(r.findings || []).length} finding(s)${r.uncertainty ? `; uncertain: ${r.uncertainty}` : ""}`);
  const ev = run.evidence || {};
  if (ev.branch) add(ev.branch.at, "azure-devops", `branch ${ev.branch.ok ? "created" : "FAILED"}`, ev.branch.name);
  for (const w of ev.workItem || []) add(w.at, "azure-devops", w.comment ? `ticket comment ${w.ok ? "added" : "FAILED"}` : `ticket ${w.ok ? "updated" : "update FAILED"}`, w.comment ? "" : `${w.state || ""} [${w.tags || ""}] ${w.assignedTo || ""}`);
  for (const [path, w] of Object.entries(ev.filesWritten || {})) add(w.at, "azure-devops", `file ${w.ok ? "committed" : "FAILED"}`, `${path} sha ${w.sha}${w.placeholder ? " (placeholder!)" : ""}`);
  if (ev.pr) add(ev.pr.at, "azure-devops", ev.pr.id ? `PR !${ev.pr.id} created${ev.pr.isDraft ? " (draft)" : ""}` : "PR FAILED", ev.pr.url || ev.pr.error);
  if (ev.prLink) add(ev.prLink.at, "azure-devops", `ticket ${ev.prLink.ok ? "linked to" : "link FAILED for"} PR${ev.pr?.id ? ` !${ev.pr.id}` : ""}`, "");
  for (const e of audit) if (e.event === "blocked") add(e.at, "guard", "blocked", `${e.tool}: ${e.reason}`);
  for (const e of audit) if (e.event === "unblocked") add(e.at, e.actor, "unblocked", e.reason);
  return t.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

export function ledgerEntry(run, files, audit = []) {
  const last = new Map();
  for (const c of run.checks) last.set(c.name, c);
  return {
    workItemId: run.workItemId, title: run.title, kind: run.kind, url: run.request?.url || null,
    organization: run.org, project: run.project, repositoryProject: run.repo?.project || run.project,
    requestedBy: run.request?.requestedBy || null, requestedAt: run.request?.requestedAt || null,
    acceptanceCriteria: run.plan?.acceptanceCriteria || [],
    clarifications: run.plan?.clarifications || [],
    implementedBy: run.user, runId: run.id, repository: run.workspace?.repo || run.repo?.name || null, branch: run.workspace?.branch || run.plannedBranch || null,
    planSummary: run.plan?.summary || null, planApproved: run.approvals.plan || null,
    filesChanged: files, checks: [...last.values()].map((c) => ({ name: c.name, command: c.command, exitCode: c.exitCode, passed: c.passed })),
    review: { decision: run.review.decision, fixCycles: run.review.cycles, findings: run.review.findings.length, summary: run.review.summary || null },
    deliveryApproved: run.approvals.delivery || null, prId: run.prId || run.evidence?.pr?.id || null, recordedAt: new Date().toISOString(),
    state: run.state, problem: run.error || null,
    sensitive: run.sensitive?.files?.length ? run.sensitive.files : [],
    research: run.research ? { recommendation: run.research.recommendation, repository: run.research.repository?.name || null, sections: run.research.sections.map((x) => x.path), questions: run.research.questions, missing: run.research.missing || [] } : null,
    critique: Object.fromEntries(Object.entries(run.critique || {}).map(([k, c]) => [k, { verdict: c.verdict, summary: c.summary, points: c.points || [] }])),
    reviewRounds: (run.review.rounds || []).map((r) => ({ at: r.at, decision: r.decision, summary: r.summary, findings: r.findings || [], evidence: r.evidence || [], uncertainty: r.uncertainty || null })),
    timeline: timeline(run, audit),
  };
}

/** One readable line per clarification, whatever shape the plan used ({question, answer}, {q, a}, or text). */
/** How a researched question was settled (records before 5.10 only had `recommend`). */
const decisionLabel = (q) => ({ answered: "answered from evidence", assumed: "assumed by Claude, not asked", deduced: "deduced by Claude (deduce mode) — please check", asked: q.critical ? "asked (critical)" : "asked (not clear from the code or the ticket)" })[q.decision]
  || (q.recommend === "answer" ? "recommended" : "ask the author");

export function clarificationLine(c) {
  if (typeof c === "string") return `- ${c}`;
  const q = c.question ?? c.q ?? c.topic ?? "";
  const ans = c.answer ?? c.a ?? c.decision ?? c.value ?? "";
  return q && ans ? `- ${q} → **${ans}**${c.by ? ` (${c.by})` : ""}` : `- ${JSON.stringify(c)}`;
}

export function renderLedger(e) {
  const who = (p) => (p ? `${p.name || ""}${p.email ? ` <${p.email}>` : ""}`.trim() : "unknown");
  const lines = [
    `# #${e.workItemId} ${e.title}`,
    "",
    "| | |", "|---|---|",
    `| Requested by | ${who(e.requestedBy)} |`,
    `| Requested at | ${e.requestedAt || "-"} |`,
    `| Ticket | ${e.url ? `[#${e.workItemId}](${e.url})` : `#${e.workItemId}`} (${e.organization}/${e.project}) |`,
    `| Type | ${e.kind === "pr_fix" ? `PR feedback (PR !${e.prId})` : "change request"} |`,
    `| Implemented by | ${e.implementedBy || "-"} with Claude Code (run \`${e.runId}\`) |`,
    `| Repository / branch | ${e.repository} / \`${e.branch}\` |`,
    `| Plan approved | ${e.planApproved ? `${e.planApproved.by} at ${e.planApproved.at}` : "no"} |`,
    `| Review | ${e.review.decision} after ${e.review.fixCycles} fix cycle(s) |`,
    `| Delivery approved | ${e.deliveryApproved ? `${e.deliveryApproved.by} at ${e.deliveryApproved.at}` : "no"} |`,
    "",
    "## Acceptance criteria", ...(e.acceptanceCriteria.length ? e.acceptanceCriteria.map((a) => `- ${a}`) : ["- (none recorded)"]),
    ...(e.research?.questions?.length || e.research?.missing?.length ? ["", "## Researched before asking (clarifier)",
      ...(e.research.missing?.length ? [`- Ticket format: missing ${e.research.missing.join(", ")}`] : []),
      ...(e.research.questions || []).map((q) =>
        `- ${q.question} → proposed **${q.answer || "-"}** (${q.confidence}; ${decisionLabel(q)})${q.evidence.length ? ` — evidence: ${q.evidence.join("; ")}` : ""}`)] : []),
    ...(e.clarifications?.length ? ["", "## Clarified before starting", ...e.clarifications.map(clarificationLine)] : []),
    "", "## Plan", e.planSummary || "-",
    "", "## Files changed", ...e.filesChanged.map((f) => `- \`${f}\``),
    "", "## Checks", ...e.checks.map((c) => `- ${c.passed ? "✅" : "❌"} ${c.name}: \`${c.command}\` → exit ${c.exitCode}`),
    "", "## Review", e.review.summary || "-",
    ...(e.reviewRounds?.length ? e.reviewRounds.map((r, i) => `- Round ${i + 1}: **${r.decision}** — ${r.summary}${r.findings.length ? ` (${r.findings.length} finding(s))` : ""}`) : []),
    ...(e.sensitive?.length ? ["", "## Payout code", ...e.sensitive.map((f) => `- \`${f}\``)] : []),
    ...(e.timeline?.length ? ["", "## Timeline", "", "| When (UTC) | Who | What | Detail |", "|---|---|---|---|",
      ...e.timeline.map((x) => `| ${String(x.at).replace("T", " ").slice(0, 19)} | ${x.by} | ${x.event} | ${String(x.detail).replace(/\|/g, "\\|")} |`)] : []),
    "", `<!-- ${MARK} ${JSON.stringify(e)} -->`, "",
  ];
  return lines.join("\n");
}

/** Write (or refresh) the ledger file for a run inside its worktree. Returns the repo-relative path. */
export function writeLedger(run, dir, files, audit = []) {
  const rel = ledgerPath(run, dir);
  const abs = join(run.workspace.worktree, rel);
  mkdirSync(dirname(abs), { recursive: true });
  const entry = ledgerEntry(run, files.filter((f) => !isRecordOf(run, dir)(f)), audit);
  writeFileSync(abs, renderLedger(entry));
  return rel;
}

export function parseLedger(text) {
  const m = text.match(new RegExp(`<!-- ${MARK} (\\{.*\\}) -->`));
  return m ? JSON.parse(m[1]) : null;
}

/** All ledger entries under a checkout folder. */
export function readLedgerDir(root, dir) {
  const base = join(root, dir);
  const out = [];
  const walk = (d) => {
    if (!existsSync(d)) return;
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".md")) {
        const e = parseLedger(readFileSync(p, "utf8"));
        if (e) out.push({ ...e, file: relative(root, p).replaceAll("\\", "/") });
      }
    }
  };
  walk(base);
  return out;
}
