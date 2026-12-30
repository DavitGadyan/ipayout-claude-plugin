// Board changes and new work items the user approved: the rules shared by the factory (when the user approves), the
// guard (before each Azure DevOps write) and the tests. Pure functions: no files, no network.
//
// The guard allows a work item write outside a run only when it matches an approval exactly AND real Azure DevOps
// data read in this session (`session.seen`: items of this project with their state and revision; `session.types`:
// the states of each type). Each approval is used once (lib/session.mjs consumeOnce) and expires.
import { checkContent } from "./content.mjs";

/** Fields a new work item may be created with (lower case). Never State, History, Reason, relations or others. */
export const CREATE_FIELDS = [
  "system.title", "system.description", "microsoft.vsts.tcm.reprosteps", "microsoft.vsts.common.acceptancecriteria",
  "system.tags", "system.assignedto", "system.areapath", "system.iterationpath", "microsoft.vsts.common.priority",
];
export const DEFAULT_TRIAGE_CATEGORIES = ["Proposed", "InProgress", "Resolved"];
export const DEFAULT_NEW_TYPES = ["Issue", "User Story", "Product Backlog Item", "Bug", "Task"];

const lc = (s) => String(s ?? "").toLowerCase();
const oneLine = (s, max) => typeof s === "string" && s.trim() !== "" && !/[\r\n]/.test(s) && s.length <= max;
const categoriesOf = (policy) => policy?.triage?.allowed_categories || DEFAULT_TRIAGE_CATEGORIES;
export const newApprovalId = (kind, rand) => `${kind}-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${rand}`;
export const isApprovalId = (id) => /^(triage|create)-\d{14}-[0-9a-f]{6}$/.test(String(id || ""));

// ---------------------------------------------------------------- triage (board status)

/** Normalize and check proposed state changes. Throws with a message for Claude/the user. */
export function validateTriageChanges(changes, policy = {}, activeIds = []) {
  const max = policy?.triage?.max_changes || 100;
  if (!Array.isArray(changes) || !changes.length) throw new Error("changes: propose at least one state change");
  if (changes.length > max) throw new Error(`at most ${max} changes per approval (policy triage.max_changes)`);
  const seen = new Set();
  const active = new Set(activeIds.map(Number));
  return changes.map((c, i) => {
    const id = Number(c?.id);
    if (!Number.isInteger(id) || id < 1) throw new Error(`changes[${i}].id must be a work item id`);
    if (seen.has(id)) throw new Error(`#${id} is listed twice`);
    seen.add(id);
    for (const k of ["type", "from", "to"]) if (!oneLine(c[k], 128)) throw new Error(`#${id}: ${k} is required (one line)`);
    if (lc(c.from) === lc(c.to)) throw new Error(`#${id}: the suggested state is the current state`);
    const rev = Number(c.rev);
    if (!Number.isInteger(rev) || rev < 1) throw new Error(`#${id}: rev (the revision of the work item as just read) is required`);
    if (!categoriesOf(policy).includes(c.toCategory)) {
      throw new Error(`#${id}: moving to a ${c.toCategory || "unknown"}-category state is a human action (Claude applies only ${categoriesOf(policy).join(", ")}) — list it as "close on the board"`);
    }
    if (active.has(id)) throw new Error(`#${id} has an active ipayout run — that run manages its state`);
    return {
      id, rev, type: c.type, from: c.from, to: c.to, toCategory: c.toCategory,
      title: String(c.title || "").replace(/\s+/g, " ").slice(0, 255),
      assignee: c.assignee ? String(c.assignee).replace(/\s+/g, " ").slice(0, 200) : null,
      reason: String(c.reason || "").replace(/\s+/g, " ").trim().slice(0, 200),
    };
  });
}

/** The exact update call for one approved change. */
export const triageUpdateCall = (project, c) => ({
  action: "update", project, id: c.id,
  updates: [{ op: "test", path: "/rev", value: c.rev }, { op: "replace", path: "/fields/System.State", value: c.to }],
});

/** Guard rule for `wit_work_item_write` update of an item without an active run. Returns a block reason or null. */
export function checkTriageUpdate(input, session, policy = {}, now = Date.now()) {
  const id = Number(input.id);
  const t = session?.triage;
  if (!t || !Array.isArray(t.changes) || !t.changes.length) {
    return `ticket #${input.id} has no active run and no approved board change — start it with /ipayout:ticket, or approve the change in /ipayout:triage`;
  }
  if (lc(t.org) !== lc(session.org) || lc(t.project) !== lc(session.project)) return "the approved board changes belong to another project — run /ipayout:triage again";
  if (!(Date.parse(t.expires) > now)) return "the approved board changes have expired — run /ipayout:triage again";
  const c = t.changes.find((x) => Number(x.id) === id);
  if (!c) return `#${input.id} is not in the approved board changes`;
  const seen = session.seen?.[String(id)];
  if (!seen) return `#${id} was not read from ${session.project} in this session — read it (wit_work_item get_batch with System.TeamProject) and run /ipayout:triage again`;
  if (lc(seen.type) !== lc(c.type)) return `#${id} is a ${seen.type} in Azure DevOps, not a ${c.type} — run /ipayout:triage again`;
  if (lc(seen.state) !== lc(c.from) || Number(seen.rev) !== Number(c.rev)) {
    return `#${id} changed after the approval (now "${seen.state}", revision ${seen.rev}) — run /ipayout:triage again`;
  }
  const target = session.types?.[lc(c.type)]?.states?.find((s) => s.name === c.to);
  if (!target) return `"${c.to}" is not a known state of ${c.type} — read the type first (wit_work_item get_type)`;
  if (!categoriesOf(policy).includes(target.category)) return `moving #${id} to "${c.to}" (${target.category}) is a human action`;
  // on a board the plugin knows, triage stays in Claude's own columns (incoming, work, PR); later columns are people's
  const bt = Object.entries(session.boardTargets?.targets || {}).find(([k]) => lc(k) === lc(c.type))?.[1];
  if (bt && ![bt.incoming?.state, bt.active?.state, bt.review?.state].filter(Boolean).map(lc).includes(lc(c.to))) {
    return `#${id}: triage moves tickets only between "${[bt.incoming?.state, bt.active?.state, bt.review?.state].filter(Boolean).join("\", \"")}" — "${c.to}" is moved by people`;
  }
  const ops = Array.isArray(input.updates) ? input.updates : [];
  let revTests = 0;
  let stateSets = 0;
  for (const o of ops) {
    const op = lc(o?.op || "add");
    const path = lc(o?.path);
    if (op === "test" && path === "/rev") {
      if (Number(o.value) !== Number(c.rev)) return `#${id}: the /rev test must be ${c.rev} (the approved revision)`;
      revTests++;
    } else if ((op === "add" || op === "replace") && path === "/fields/system.state") {
      if (o.value !== c.to) return `#${id} may only be set to "${c.to}" (approved)`;
      stateSets++;
    } else if (op === "test" && path === "/fields/system.state" && o.value === c.from) {
      // optional extra check, harmless
    } else if (op === "test" && path === "/fields/system.teamproject" && lc(o.value) === lc(session.project)) {
      // optional extra check, harmless
    } else {
      return `only the approved state change is allowed for #${id} (not "${op} ${o?.path}")`;
    }
  }
  if (revTests !== 1) return `#${id}: include exactly one {"op":"test","path":"/rev","value":${c.rev}} so a ticket changed meanwhile is not overwritten`;
  if (stateSets !== 1) return `#${id}: set System.State to "${c.to}" exactly once`;
  return null;
}

// ---------------------------------------------------------------- the ticket of an active run

/** What a run may change on its own ticket (lower case JSON Patch paths): state, tags, assignment. */
export const RUN_FIELDS = ["/fields/system.state", "/fields/system.tags", "/fields/system.assignedto"];

/**
 * Guard rule for `wit_work_item_write` update of the ticket of an active run. The ticket must have been read from the
 * session (board) project (Azure DevOps ids are organization-wide, and the update call ignores `project`); only state,
 * tags and assignment change. The state moves only along the board, and only at its step:
 *   incoming (e.g. Open) → active (e.g. Development): after the user approved the plan;
 *   incoming/active → review (the PR column, e.g. a "Testing" column): when every PR of the ticket is open and linked.
 * Nothing else — no later column (people move those), never back, never Done/Removed — and only with a JSON Patch
 * `test` of the state (or revision) as last read, so a move a person made on the board meanwhile is never overwritten.
 */
export function checkRunUpdate(input, session, { release = false, run = null, allPrsOpen = false } = {}) {
  const id = Number(input.id);
  const seen = session?.seen?.[String(id)];
  if (!seen) return `#${id} was not read from ${session?.project} in this session — read it first (wit_work_item get, with project)`;
  const ops = Array.isArray(input.updates) ? input.updates : [];
  if (!ops.length) return "send the change as updates (JSON Patch)";
  const tests = ops.filter((o) => lc(o?.op) === "test");
  for (const o of ops) {
    const op = lc(o?.op || "add");
    const path = lc(o?.path);
    if (op === "test") continue; // a test only adds a condition
    if (!["add", "replace"].includes(op) || !RUN_FIELDS.includes(path)) {
      return `a run changes only the state, tags and assignment of its ticket (not "${op} ${o?.path}")`;
    }
    if (path === "/fields/system.state" && release) return `the run was cancelled: only its tag and assignment can be released (not the state of #${id})`;
    if (path === "/fields/system.state") {
      const type = session.types?.[lc(seen.type)];
      if (!type) return `read the states of ${seen.type} first (wit_work_item get_type, with project)`;
      const state = type.states.find((st) => st.name === o.value);
      if (!state) return `"${o.value}" is not a state of ${seen.type}`;
      if (state.category === "Completed" || state.category === "Removed") return `moving #${id} to "${o.value}" (${state.category}) is a human action`;
      const t = Object.entries(session.boardTargets?.targets || {}).find(([k]) => lc(k) === lc(seen.type))?.[1];
      if (!t) return `read the board first (ado work_board_columns action targets for the ${session.project} board) — a ticket moves only along its board`;
      if (lc(o.value) === lc(seen.state)) continue; // no move
      const guarded = tests.some((x) => (lc(x?.path) === "/fields/system.state" && x.value === seen.state) || (lc(x?.path) === "/rev" && Number(x.value) === Number(seen.rev)));
      if (!guarded) return `add {"op":"test","path":"/fields/System.State","value":"${seen.state}"} first — the state as last read, so a move a person made on the board meanwhile is not overwritten`;
      const from = lc(seen.state);
      const isIncoming = from === lc(t.incoming?.state);
      if (t.active && lc(o.value) === lc(t.active.state)) {
        if (!run?.approvals?.plan) return `#${id} moves to "${o.value}" only after the user approved the plan`;
        if (!isIncoming) return `#${id} is in "${seen.state}" — it moves to "${o.value}" only from "${t.incoming?.state || "the first column"}" (never back)`;
        continue;
      }
      if (t.review && lc(o.value) === lc(t.review.state)) {
        if (!allPrsOpen) return `#${id} moves to "${o.value}" only when every pull request of the ticket is open and linked to it`;
        if (!isIncoming && from !== lc(t.active?.state)) return `#${id} is in "${seen.state}" — it moves to "${o.value}" only from "${t.active?.state || "the work column"}" (never back)`;
        continue;
      }
      const steps = [t.active?.state, t.review?.state].filter(Boolean).map((x) => `"${x}"`).join(" and ");
      return `Claude moves #${id} only to ${steps || "the board's work and PR columns"} — "${o.value}" is moved by people`;
    }
  }
  return null;
}

/** Comments and the PR link of a run's ticket: the ticket must have been read from the session project. */
export const checkRunTicketRead = (id, session) =>
  session?.seen?.[String(Number(id))] ? null : `#${id} was not read from ${session?.project} in this session — read it first (wit_work_item get, with project)`;

// ---------------------------------------------------------------- new work item

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The ticket format (CONVENTIONS "Ticket format"): every work item Claude creates has the same sections, in this order,
// so the clarifier, the planner and the reviewer find the goal, the expected behaviour and the criteria at once.
export const TITLE_MAX = 120;
const VAGUE = /^(it\s+|this\s+|everything\s+)?(works?|should\s+work(\s+(properly|correctly|fine|well))?|is\s+(done|fixed|ok|okay|correct|working)|done|fixed|ok|okay|correct|as\s+expected|tbd|n\/?a|to\s+do)[.!]?$/i;
const flat = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const list = (v, name, max, each = 500) => {
  const items = (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).map(flat).filter(Boolean);
  if (items.length > max) throw new Error(`${name}: at most ${max} items`);
  const long = items.find((x) => x.length > each);
  if (long) throw new Error(`${name}: each item at most ${each} characters`);
  return items;
};
const text = (v, name, max, why) => {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t) throw new Error(`${name}: ${why}`);
  if (t.length > max) throw new Error(`${name}: at most ${max} characters`);
  return t;
};

/** The acceptance criteria: 1–10 checkable lines. Vague ones ("works", "is fixed") are refused. */
export function checkCriteria(v) {
  const criteria = list(v, "acceptanceCriteria", 10);
  if (!criteria.length) throw new Error("at least one acceptance criterion is required — write checkable criteria from the user's words (they appear in the draft the user approves); exact money, security or data values are asked, never guessed");
  criteria.forEach((c, i) => {
    if (VAGUE.test(c) || c.split(" ").length < 3) {
      throw new Error(`acceptance criterion ${i + 1} ("${c.slice(0, 60)}") is too vague — write what someone can check: "Given … when … then …", or an exact value or message`);
    }
  });
  return criteria;
}

/** Render the sections of the ticket format as Markdown or Html. */
function renderSections(sections, format) {
  return sections.map(([h, body]) => {
    if (format === "Html") {
      const b = Array.isArray(body.items)
        ? `<${body.ordered ? "ol" : "ul"}>${body.items.map((x) => `<li>${esc(x)}</li>`).join("")}</${body.ordered ? "ol" : "ul"}>`
        : `<p>${esc(body).replace(/\r?\n/g, "<br>")}</p>`;
      return `<h2>${esc(h)}</h2>${b}`;
    }
    const b = Array.isArray(body.items) ? body.items.map((x, i) => `${body.ordered ? `${i + 1}.` : "-"} ${x}`).join("\n") : body;
    return `## ${h}\n${b}`;
  }).join(format === "Html" ? "" : "\n\n");
}

/** Build the exact fields of a new work item from the user's draft. Throws with a message for Claude/the user. */
export function buildDraftFields(a, { project, user, repo, codeLocation, policy = {} }) {
  const types = policy?.new_ticket?.work_item_types || DEFAULT_NEW_TYPES;
  const type = types.find((t) => lc(t) === lc(a.workItemType));
  if (!type) throw new Error(`work item type "${a.workItemType}" cannot be created by Claude (allowed: ${types.join(", ")})`);
  if (!oneLine(a.title, TITLE_MAX)) throw new Error(`title: one line, 1–${TITLE_MAX} characters — "<verb> <what> <where>", e.g. "Round payout fees half-up in FeeCalculator"`);
  if (a.description !== undefined && (a.goal === undefined || a.change === undefined)) {
    throw new Error("use the ticket format instead of one description: goal, change (a Bug also steps and current), optional current, inScope, outOfScope, notes — CONVENTIONS \"Ticket format\"");
  }
  const bug = lc(type) === "bug";
  const goal = text(a.goal, "goal", 4000, "why this is needed and for whom, in the user's words — ask if unclear");
  const change = text(a.change, "change", 8000, bug ? "the expected behaviour — what should happen instead" : "what should be different afterwards (the expected behaviour), in the user's words");
  const current = typeof a.current === "string" && a.current.trim() ? text(a.current, "current", 8000, "") : null;
  if (bug && !current) throw new Error("current: what happens now (the actual behaviour) — required for a Bug");
  const steps = list(a.steps, "steps", 20);
  if (bug && !steps.length) throw new Error("steps: the steps to reproduce — required for a Bug (ask the user)");
  const inScope = list(a.inScope, "inScope", 10);
  const outOfScope = list(a.outOfScope, "outOfScope", 10);
  const notes = typeof a.notes === "string" && a.notes.trim() ? text(a.notes, "notes", 8000, "") : null;
  const criteria = checkCriteria(a.acceptanceCriteria);
  const where = (Array.isArray(codeLocation) && codeLocation.length ? codeLocation : repo ? [{ project, repository: repo }] : [])
    .map((c) => `${flat(c.project)} / ${flat(c.repository)}`);
  if (!where.length) throw new Error("codeLocation: the project and repository of every repository to change is required (it becomes the Code location section)");
  const format = a.format === "Html" ? "Html" : "Markdown";
  const descField = a.descriptionField === "Microsoft.VSTS.TCM.ReproSteps" ? "Microsoft.VSTS.TCM.ReproSteps" : "System.Description";
  const accField = a.acceptanceField === null ? null : "Microsoft.VSTS.Common.AcceptanceCriteria";

  const sections = [["Goal", goal]];
  if (bug) sections.push(["Steps to reproduce", { items: steps, ordered: true }], ["Expected", change], ["Actual", current]);
  else {
    sections.push(["What should change", change]);
    if (current) sections.push(["Now", current]);
    if (steps.length) sections.push(["Steps", { items: steps, ordered: true }]);
  }
  if (inScope.length) sections.push(["In scope", { items: inScope }]);
  if (outOfScope.length) sections.push(["Out of scope", { items: outOfScope }]);
  sections.push(["Code location", { items: where }]);
  if (notes) sections.push(["Notes", notes]);
  const criteriaList = { items: criteria, ordered: true };
  if (!accField) sections.push(["Acceptance criteria", criteriaList]);
  const by = flat(user?.name) || flat(user?.email);
  const sign = `🤖 Drafted with Claude Code (ipayout)${by ? ` for ${by}` : ""}.`;
  const description = `${renderSections(sections, format)}${format === "Html" ? `<p><em>${esc(sign)}</em></p>` : `\n\n_${sign}_`}`;
  if (description.length > 32000) throw new Error("the description is longer than 32000 characters — shorten it");
  const criteriaText = format === "Html"
    ? `<ol>${criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ol>`
    : criteria.map((c, i) => `${i + 1}. ${c}`).join("\n");

  const fields = [
    { name: "System.Title", value: a.title.trim() },
    { name: descField, value: description, format },
    ...(accField ? [{ name: accField, value: criteriaText, format }] : []),
  ];
  const who = a.assignee || {};
  if (who.kind === "me") {
    if (!user?.email) throw new Error("Azure DevOps has not reported who is signed in yet — choose unassigned (the ticket flow assigns it to you when work starts)");
    fields.push({ name: "System.AssignedTo", value: user.email });
  } else if (who.kind === "person") {
    const v = String(who.value || "").trim();
    if (!oneLine(v, 256) || !/[^\s@<>]+@[^\s@<>]+/.test(v)) throw new Error("assignee: give the person's email (or \"Name <email>\") — a display name alone can match several people");
    fields.push({ name: "System.AssignedTo", value: v });
  } else if (who.kind !== "unassigned") {
    throw new Error("assignee.kind: me | unassigned | person");
  }
  for (const [key, name] of [["areaPath", "System.AreaPath"], ["iterationPath", "System.IterationPath"]]) {
    if (a[key] === undefined || a[key] === null || a[key] === "") continue;
    const v = String(a[key]);
    if (!oneLine(v, 400) || !(lc(v) === lc(project) || lc(v).startsWith(`${lc(project)}\\`))) throw new Error(`${key} must be inside the project "${project}"`);
    fields.push({ name, value: v });
  }
  if (a.priority !== undefined && a.priority !== null && a.priority !== "") {
    const p = Number(a.priority);
    if (!Number.isInteger(p) || p < 1 || p > 4) throw new Error("priority: 1–4");
    fields.push({ name: "Microsoft.VSTS.Common.Priority", value: String(p) });
  }
  for (const f of fields) {
    const secret = checkContent(String(f.value));
    if (secret) throw new Error(`${f.name}: ${secret}`);
  }
  return { workItemType: type, fields };
}

/** Guard rule for `wit_work_item_write` create. Returns a block reason or null. */
export function checkCreate(input, session, now = Date.now()) {
  const d = session?.draft;
  if (!d || !Array.isArray(d.fields)) return "a work item is created only from a draft the user approved in /ipayout:new";
  if (lc(d.org) !== lc(session.org) || lc(d.project) !== lc(session.project)) return "the approved draft belongs to another project — draft it again with /ipayout:new";
  if (d.createdId) return `the approved draft was already used: #${d.createdId}`;
  if (!(Date.parse(d.expires) > now)) return "the approved draft has expired — approve it again in /ipayout:new";
  if (!input.project || lc(input.project) !== lc(session.project)) return `pass project "${session.project}" (without it Azure DevOps would ask which project to use)`;
  if (lc(input.workItemType) !== lc(d.workItemType)) return `the approved draft is a ${d.workItemType}, not a ${input.workItemType}`;
  const fields = Array.isArray(input.fields) ? input.fields : [];
  const names = fields.map((f) => lc(f?.name));
  if (new Set(names).size !== names.length) return "a field is listed twice";
  const extra = fields.find((f) => !CREATE_FIELDS.includes(lc(f?.name)));
  if (extra) return `${extra?.name} cannot be set when Claude creates a work item`;
  if (fields.length !== d.fields.length) return "the fields differ from the approved draft";
  for (const want of d.fields) {
    const got = fields.find((f) => lc(f.name) === lc(want.name));
    if (!got) return `${want.name} is missing (approved draft)`;
    if (String(got.value) !== String(want.value)) return `${want.name} differs from the approved draft`;
    if ((got.format || null) !== (want.format || null)) return `${want.name}: the format differs from the approved draft`;
  }
  return null;
}
