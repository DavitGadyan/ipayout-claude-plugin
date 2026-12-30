// Board columns for the states Claude uses (/ipayout:board-setup).
// A card shows on a team board only when its state has a column. Claude moves a ticket to the start state (first
// InProgress-category state, or the company setting states.active) when work starts, and to the review state (first
// Resolved-category state, or states.review) when the PR opens — each needs a column, or the card disappears.
// Pure functions (tested); used inside the Azure DevOps MCP server by lib/ado-boards.mjs.
//
// Rules: every existing column stays exactly as it is (id, name, limit, split, description, mappings) — nothing is
// deleted, renamed or remapped. A missing mapping is added to the configured column (default "Doing" / "PR") when that
// column has no mapping for the type yet; otherwise a new column is inserted before the last (Done) column. A new
// column maps a state for every work item type on the board (Azure DevOps requires it); when that is not possible the
// plan reports a problem and nothing is written.
import { createHash } from "node:crypto";

const lc = (s) => String(s ?? "").toLowerCase();
const TYPE_NAMES = ["incoming", "inProgress", "outgoing"]; // the REST API sends names, azure-devops-node-api numbers
export const columnType = (c) => (typeof c?.columnType === "number" ? TYPE_NAMES[c.columnType] : String(c?.columnType || "inProgress"));

const REVIEW_NAME = /(^|\b)(pr|pull request|review|in review|code review)(\b|$)/i;
const setting = (policy, key, type) => {
  const v = policy.states?.[key];
  return typeof v === "string" && v !== "auto" ? v : v && typeof v === "object" ? (v[type] || v["*"]) : null;
};

/**
 * The state for a stage when the board does not decide it: the company setting, else by category — active: first
 * InProgress state; review: first Resolved state, else an InProgress state named like "review" (e.g. Code Review).
 */
export function targetState(states, key, category, type, policy = {}) {
  const named = setting(policy, key, type);
  if (named) return states.find((s) => lc(s.name) === lc(named))?.name || null;
  const first = states.find((s) => s.category === category)?.name || null;
  if (first || key !== "review") return first;
  return states.find((s) => s.category === "InProgress" && /review/i.test(s.name))?.name || null;
}

/**
 * The board decides the workflow (the user's request: follow the board as it is). Per work item type on the board:
 *   incoming — where new tickets wait (the first column, e.g. Open): the only column Claude takes tickets from;
 *   active   — when the plan is approved: the column board.columns.active (plugin option board_work_column, else
 *              "Doing"), else the first in-progress column (e.g. Development);
 *   review   — when the PR(s) are open: the column board.columns.review (option board_pr_column or the user's choice,
 *              else "PR"); unset and not obvious → null with reviewCandidates, and the user is asked once
 *              (/ipayout:start) — the plugin never guesses between e.g. "Code Review" and a test column;
 *   done     — the last column (shown only; Claude never moves a ticket there).
 * Claude moves a ticket only Open → active → review; every later column is people's work.
 * The company setting states.<stage> wins; a stage without a column falls back to targetState (then it is hidden on
 * the board, column: null — /ipayout:board-setup adds the column).
 */
export function boardTargets({ columns, statesByType, policy = {} }) {
  const cols = Array.isArray(columns) ? columns : [];
  const names = policy.board?.columns || {};
  const types = [...new Set(cols.flatMap((c) => Object.keys(c.stateMappings || {})))];
  const columnOf = (t, state) => cols.find((c) => lc(c.stateMappings?.[t]) === lc(state))?.name || null;
  const inProgress = cols.filter((c) => columnType(c) === "inProgress");
  const out = {};
  for (const t of types) {
    const states = statesByType?.[t] || [];
    const pick = (key, category, fromBoard) => {
      const fixed = setting(policy, key, t);
      const state = fixed ? states.find((s) => lc(s.name) === lc(fixed))?.name || null : fromBoard || targetState(states, key, category, t, policy);
      return state ? { state, column: columnOf(t, state) } : null;
    };
    const named = (name) => cols.find((c) => lc(c.name) === lc(name) && c.stateMappings?.[t])?.stateMappings[t];
    const firstCol = cols.find((c) => columnType(c) === "incoming" && c.stateMappings?.[t]);
    const incoming = firstCol ? { state: firstCol.stateMappings[t], column: firstCol.name } : pick("incoming", "Proposed", null);
    const active = pick("active", "InProgress", named(names.active || "Doing") || inProgress.find((c) => c.stateMappings?.[t])?.stateMappings[t]);
    // review: the configured/chosen column; else a column literally named "PR"; else the only in-progress column after
    // the active one; else ask (several candidates)
    const activeAt = cols.findIndex((c) => active && lc(c.stateMappings?.[t]) === lc(active.state));
    const after = inProgress.filter((c) => c.stateMappings?.[t] && cols.indexOf(c) > activeAt && lc(c.stateMappings[t]) !== lc(active?.state));
    let reviewCol = named(names.review || "PR");
    let reviewCandidates;
    if (!reviewCol && names.reviewExplicit) reviewCandidates = after.map((c) => c.name); // configured column not on this board
    else if (!reviewCol && after.length === 1) reviewCol = after[0].stateMappings[t];
    else if (!reviewCol && after.length > 1) reviewCandidates = after.map((c) => c.name);
    let review = reviewCandidates && !setting(policy, "review", t) ? null : pick("review", "Resolved", reviewCol);
    if (review && active && lc(review.state) === lc(active.state)) review = null;
    const doneCol = cols.filter((c) => columnType(c) === "outgoing").pop();
    const done = doneCol?.stateMappings?.[t] ? { state: doneCol.stateMappings[t], column: doneCol.name } : pick("done", "Completed", null);
    out[t] = { incoming, active, review, done, ...(review ? {} : { reviewCandidates: reviewCandidates || [] }), ...(names.reviewExplicit && !named(names.review) ? { problem: `the PR column "${names.review}" is not on this board for ${t}` } : {}) };
  }
  return out;
}

/**
 * The answer about the board targets, the same whether the board was read by the ado server (work_board_columns
 * targets) or in the user's browser (factory browser_read board): what Claude moves and what to do next.
 */
export function targetsReport({ project, team, board, columns, targets }) {
  const hidden = Object.entries(targets).flatMap(([t, x]) => ["active", "review"].filter((k) => x[k] && !x[k].column).map((k) => `${t} ${k}: "${x[k].state}" has no column`));
  const ask = [...new Set(Object.values(targets).filter((x) => !x.review && x.reviewCandidates?.length).flatMap((x) => x.reviewCandidates))];
  const problems = Object.values(targets).map((x) => x.problem).filter(Boolean);
  return {
    kind: "ipayout-board-targets", project, team, board, targets, columns: describeColumns(columns),
    ...(ask.length ? { reviewCandidates: ask } : {}), ...(problems.length ? { problems } : {}),
    next: problems.length ? `Show: ${problems.join("; ")} — fix the plugin option "PR column" (Plugins → ipayout → Configure) or choose again (factory board_choice_set).`
      : ask.length ? `Which column means "PR opened"? Ask the user ONCE (AskUserQuestion, options: ${ask.join(", ")}), then factory board_choice_set {column} and read the board again.`
        : hidden.length ? `Cards would disappear (${hidden.join("; ")}) — offer /ipayout:board-setup (adds the missing column, one click).`
          : "Claude moves a ticket only: incoming (take it) → active (plan approved) → review (all PRs open). Every later column is moved by people.",
  };
}

/** The plan's fingerprint: changes when the board or the plan changes, so an approval fits exactly one board state. */
export const planHash = (board, before, after) =>
  createHash("sha256").update(JSON.stringify([board, before, after])).digest("hex").slice(0, 16);

/**
 * The board Claude needs — like i-payout's own: Open | Doing | PR | Done. Only what is missing is added:
 *   Doing — when the board has no in-progress column for a type (a card would vanish when work starts);
 *   PR    — when the type has a review state (setting, Resolved category, or a state named like "review") that no
 *           column shows (a card would vanish when the PR opens).
 * An existing column named Doing/PR without a mapping for the type gets the mapping instead of a duplicate.
 * @param columns       the board's columns as Azure DevOps returned them (in order)
 * @param statesByType  { "<type>": [{ name, category }] } in the order Azure DevOps returned them
 * @returns { after, changes: [{kind: "map"|"add", column, mappings}], skipped: [string] (a column that cannot be added
 *   automatically — the rest is still applied), problems: [string] (the board cannot be changed automatically at all) }
 */
export function planColumns({ columns, statesByType, policy = {} }) {
  const before = Array.isArray(columns) ? columns : [];
  const after = before.map((c) => ({ ...c, stateMappings: { ...(c.stateMappings || {}) } }));
  const types = [...new Set(before.flatMap((c) => Object.keys(c.stateMappings || {})))];
  const changes = [];
  const problems = [];
  const skipped = [];
  if (before.length < 2 || columnType(before[0]) !== "incoming" || columnType(before[before.length - 1]) !== "outgoing") {
    return { after: before, changes, skipped, problems: ["the board does not start with an incoming column and end with an outgoing (Done) column — change it by hand"] };
  }
  const names = policy.board?.columns || {};
  const mapped = (type, state) => after.some((c) => lc(c.stateMappings[type]) === lc(state));
  const numeric = typeof before[0].columnType === "number";
  const wanted = [
    { key: "active", category: "InProgress", name: names.active || "Doing",
      shown: (t) => after.some((c) => columnType(c) === "inProgress" && c.stateMappings[t]) },
    { key: "review", category: "Resolved", name: names.review || "PR",
      shown: (t) => after.some((c) => columnType(c) === "inProgress" && c.stateMappings[t] && (lc(c.name) === lc(names.review || "PR") || REVIEW_NAME.test(c.name))) },
  ];
  for (const w of wanted) {
    const need = {};
    for (const t of types) {
      if (w.shown(t)) continue;
      const state = targetState(statesByType[t] || [], w.key, w.category, t, policy);
      if (state && !mapped(t, state)) need[t] = state;
    }
    if (!Object.keys(need).length) continue;
    const named = after.find((c) => lc(c.name) === lc(w.name));
    if (named && columnType(named) === "inProgress" && Object.keys(need).every((t) => !named.stateMappings[t])) {
      Object.assign(named.stateMappings, need);
      changes.push({ kind: "map", column: named.name, mappings: need });
      continue;
    }
    // a new column: one state per board type — the needed one, else another state of that type without a column
    const mappings = {};
    for (const t of types) {
      if (need[t]) { mappings[t] = need[t]; continue; }
      const spare = (statesByType[t] || []).find((s) => ["InProgress", "Resolved"].includes(s.category) && !mapped(t, s.name) && !Object.values(mappings).includes(s.name));
      if (!spare) { skipped.push(`"${w.name}" not added: a new column must also show a state of ${t}, and every ${t} state already has a column — add it by hand if needed`); break; }
      mappings[t] = spare.name;
    }
    if (Object.keys(mappings).length !== types.length) continue;
    let name = w.name;
    if (named) name = Object.values(need)[0];
    if (after.some((c) => lc(c.name) === lc(name))) { skipped.push(`"${name}" not added: a column with that name already shows other states — add it by hand if needed`); continue; }
    after.splice(after.length - 1, 0, { name, itemLimit: 0, stateMappings: mappings, isSplit: false, description: "", columnType: numeric ? 1 : "inProgress" });
    changes.push({ kind: "add", column: name, mappings });
  }
  return { after, changes, skipped, problems };
}

/** One line per column for prompts and tables: `Doing (Issue: Development)`. */
export const describeColumns = (cols) => (Array.isArray(cols) ? cols : [])
  .map((c) => `${c.name} (${Object.entries(c.stateMappings || {}).map(([t, s]) => `${t}: ${s}`).join(", ") || "-"})`).join(" | ");

/** After the save: every old column still there unchanged, every planned change present. Returns problems. */
export function verifyColumns(before, planned, actual) {
  const out = [];
  const byId = new Map((actual || []).filter((c) => c.id).map((c) => [c.id, c]));
  for (const c of before) {
    const now = byId.get(c.id);
    if (!now) { out.push(`column "${c.name}" is missing after the save`); continue; }
    if (now.name !== c.name) out.push(`column "${c.name}" was renamed to "${now.name}"`);
    for (const [t, s] of Object.entries(c.stateMappings || {})) if (lc(now.stateMappings?.[t]) !== lc(s)) out.push(`column "${c.name}" no longer maps ${t}: ${s}`);
  }
  for (const c of planned) {
    const now = (actual || []).find((x) => lc(x.name) === lc(c.name));
    if (!now) { out.push(`column "${c.name}" was not created`); continue; }
    for (const [t, s] of Object.entries(c.stateMappings || {})) if (lc(now.stateMappings?.[t]) !== lc(s)) out.push(`column "${c.name}" does not map ${t}: ${s}`);
  }
  return out;
}
