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

export function ledgerEntry(run, files) {
  const last = new Map();
  for (const c of run.checks) last.set(c.name, c);
  return {
    workItemId: run.workItemId, title: run.title, kind: run.kind, url: run.request?.url || null,
    organization: run.org, project: run.project,
    requestedBy: run.request?.requestedBy || null, requestedAt: run.request?.requestedAt || null,
    acceptanceCriteria: run.plan?.acceptanceCriteria || [],
    clarifications: run.plan?.clarifications || [],
    implementedBy: run.user, runId: run.id, repository: run.workspace?.repo, branch: run.workspace?.branch,
    planSummary: run.plan?.summary || null, planApproved: run.approvals.plan || null,
    filesChanged: files, checks: [...last.values()].map((c) => ({ name: c.name, command: c.command, exitCode: c.exitCode, passed: c.passed })),
    review: { decision: run.review.decision, fixCycles: run.review.cycles, findings: run.review.findings.length, summary: run.review.summary || null },
    deliveryApproved: run.approvals.delivery || null, prId: run.prId || null, recordedAt: new Date().toISOString(),
  };
}

/** One readable line per clarification, whatever shape the plan used ({question, answer}, {q, a}, or text). */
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
    ...(e.clarifications?.length ? ["", "## Clarified before starting", ...e.clarifications.map(clarificationLine)] : []),
    "", "## Plan", e.planSummary || "-",
    "", "## Files changed", ...e.filesChanged.map((f) => `- \`${f}\``),
    "", "## Checks", ...e.checks.map((c) => `- ${c.passed ? "✅" : "❌"} ${c.name}: \`${c.command}\` → exit ${c.exitCode}`),
    "", "## Review", e.review.summary || "-",
    "", `<!-- ${MARK} ${JSON.stringify(e)} -->`, "",
  ];
  return lines.join("\n");
}

/** Write (or refresh) the ledger file for a run inside its worktree. Returns the repo-relative path. */
export function writeLedger(run, dir, files) {
  const rel = ledgerPath(run, dir);
  const abs = join(run.workspace.worktree, rel);
  mkdirSync(dirname(abs), { recursive: true });
  const entry = ledgerEntry(run, files.filter((f) => !f.startsWith(`${dir}/`)));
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
