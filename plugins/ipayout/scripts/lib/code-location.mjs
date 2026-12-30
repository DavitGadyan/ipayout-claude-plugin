// The "Code location" section of a ticket: where the code to change lives, one line per repository,
// "Project / Repository". Read from the ticket text as Azure DevOps returned it (HTML or Markdown) and checked
// against the repository index — the plugin never guesses a repository.
import { resolveRepo } from "./repo-index.mjs";

const HEADING = /^\s*(#{1,6}\s*)?(\*\*)?\s*(code\s*location|repositor(y|ies)|repos?)\s*(\*\*)?\s*:?\s*(\*\*)?\s*$/i;
const INLINE = /^\s*(\*\*)?\s*(code\s*location|repositor(y|ies)|repos?)\s*(\*\*)?\s*:\s*(\*\*)?\s*(.+)$/i;

/** HTML of a work item field → plain lines (block tags become line breaks, entities decoded). */
export function toLines(text) {
  const s = String(text ?? "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/?\s*(p|div|li|ul|ol|h[1-6]|tr|table|tbody|section|blockquote)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, "\"").replace(/&#39;/gi, "'");
  return s.split(/\r?\n/).map((l) => l.replace(/ /g, " ").trim());
}

/** One entry "Project / Repository" (also "Project/Repository", bullets, backticks) → {project, repo} or null. */
export function parseEntry(line) {
  const l = String(line).replace(/^[-*•\d.)\s]+/, "").replace(/[`*_]/g, "").trim();
  if (!l) return null;
  const i = l.indexOf("/");
  if (i <= 0) return { project: null, repo: l.split(/\s+[—–-]\s+|\s+\(/)[0].trim() };
  const project = l.slice(0, i).trim();
  const repo = l.slice(i + 1).trim().split(/\s+[—–-]\s+|\s+\(|\s{2,}/)[0].replace(/\/+$/, "").trim();
  return project && repo && !/\s/.test(repo) ? { project, repo } : null;
}

/** The Code location lines of a ticket text: [{project, repo, raw}] (empty when the section is missing). */
export function parseCodeLocation(text) {
  const lines = toLines(text);
  const out = [];
  let inSection = false;
  for (const line of lines) {
    if (!line) continue;
    const inline = line.match(INLINE);
    if (!inSection && inline && inline[6] && !HEADING.test(line)) {
      for (const part of inline[6].split(/[;,]/)) { const e = parseEntry(part); if (e) out.push({ ...e, raw: part.trim() }); }
      continue;
    }
    if (HEADING.test(line)) { inSection = true; continue; }
    if (!inSection) continue;
    // the section ends at the next heading-like line ("Acceptance criteria", "## …", "Notes:")
    if (/^#{1,6}\s/.test(line) || /^(\*\*)?[A-Z][\w ]{2,40}(\*\*)?:?$/.test(line) && !line.includes("/")) break;
    const e = parseEntry(line);
    if (e) out.push({ ...e, raw: line });
    if (out.length >= 10) break;
  }
  return out;
}

/** Each Code location line checked against the known repositories: resolved | unknown | ambiguous. */
export function resolveCodeLocation(entries, repos) {
  return entries.map((e) => {
    const r = resolveRepo(repos, e.repo, e.project);
    if (r.repo) return { ...e, status: "resolved", repoId: r.repo.id || null, project: r.repo.project, repo: r.repo.name };
    if (r.ambiguous) return { ...e, status: "ambiguous", candidates: r.ambiguous.slice(0, 5).map((x) => `${x.project}/${x.name}`) };
    return { ...e, status: "unknown" };
  });
}

/** The ticket text fields that can hold the section. */
export const TICKET_TEXT_FIELDS = ["System.Description", "Microsoft.VSTS.TCM.ReproSteps", "Microsoft.VSTS.Common.AcceptanceCriteria"];
