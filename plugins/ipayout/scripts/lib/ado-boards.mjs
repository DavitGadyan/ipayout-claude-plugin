// Used INSIDE Microsoft's Azure DevOps MCP server: lib/ado-hook.mjs puts a small module in place of the server's
// dist/tools.js that wraps the server's configureAllTools with withBoardTools. The server's own tools are configured
// unchanged; then two tools for board columns are added that use the server's own signed-in connection — so there is
// no second sign-in and no token ever leaves the server process:
//   work_board_columns        (read)  list_boards | get_columns | plan (the plugin's own proposal, with a hash)
//   work_board_columns_write  (write) apply exactly the plan with that hash: the board is read again first, and
//                                     nothing is written when it changed; the result is read back and verified.
// Claude can never send its own column list. If anything here fails, the server's own tools keep working.
// No top-level await here: this module is part of the server's start (its import order has a cycle back to index.js).
import { loadConfig } from "./settings.mjs";
import { boardTargets, describeColumns, planColumns, planHash, verifyColumns } from "./board-columns.mjs";

const json = (o) => ({ content: [{ type: "text", text: JSON.stringify(o, null, 2) }] });
const fail = (message) => ({ content: [{ type: "text", text: `Error: ${message}` }], isError: true });
const toText = (e) => String(e?.message || e).replace(/Bearer\s+[\w.-]+/gi, "Bearer [hidden]").slice(0, 600);

/** Wrap the server's configureAllTools: run it unchanged, then add the board column tools (never break the server). */
export function withBoardTools(serverConfigureAllTools, z) {
  return function configureAllTools(server, tokenProvider, connectionProvider, userAgentProvider, enabledDomains) {
    serverConfigureAllTools(server, tokenProvider, connectionProvider, userAgentProvider, enabledDomains);
    if (!z || !enabledDomains?.has?.("work")) return;
    try { registerBoardTools(server, connectionProvider, z); } catch (e) { process.stderr.write(`ipayout: board column tools not available (${toText(e)})\n`); }
  };
}

/** Read the board and the states of its work item types, and build the plan. */
export async function readPlan(connection, { project, team, board }, policy = loadConfig()) {
  const work = await connection.getWorkApi();
  const ctx = { project, team };
  const boards = await work.getBoards(ctx);
  const ref = (boards || []).find((b) => [b.id, b.name].some((x) => String(x).toLowerCase() === String(board).toLowerCase()));
  if (!ref) throw new Error(`board "${board}" not found for team "${team}" (boards: ${(boards || []).map((b) => b.name).join(", ") || "none"})`);
  const columns = await work.getBoardColumns(ctx, ref.id);
  const wit = await connection.getWorkItemTrackingApi();
  const types = [...new Set((columns || []).flatMap((c) => Object.keys(c.stateMappings || {})))];
  const statesByType = {};
  for (const t of types) statesByType[t] = ((await wit.getWorkItemTypeStates(project, t)) || []).map((s) => ({ name: s.name, category: s.category }));
  const { after, changes, problems, skipped } = planColumns({ columns, statesByType, policy });
  const boardRef = { id: ref.id, name: ref.name };
  return { work, ctx, project, team, board: boardRef, before: columns, after, changes, problems, skipped, hash: planHash(boardRef, columns, after), statesByType, targets: boardTargets({ columns, statesByType, policy }) };
}

export function registerBoardTools(server, connectionProvider, z) {
  const base = {
    project: z.string().describe("The Azure DevOps project (the session project)."),
    team: z.string().describe("The team that owns the board, e.g. '<Project> Team' (core_list_project_teams)."),
  };
  server.tool("work_board_columns",
    "Board columns (ipayout). list_boards: the team's boards. get_columns: a board's columns and their state mappings. targets: per work item type the state (and column) for each stage, decided by the board — active (work starts), review (PR opened), done (PR merged); column null = that state has no column. plan: the plugin's own proposal for the missing Doing/PR columns — keeps every existing column; returns before, after, changes, problems and a hash for work_board_columns_write.",
    { action: z.enum(["list_boards", "get_columns", "targets", "plan"]), ...base, board: z.string().optional().describe("Board name or id (get_columns, plan), e.g. 'Issues', 'Stories', 'Backlog items'.") },
    async ({ action, project, team, board }) => {
      try {
        const connection = await connectionProvider();
        if (action === "list_boards") return json({ project, team, boards: (await (await connection.getWorkApi()).getBoards({ project, team })) || [] });
        if (!board) return fail("board is required");
        if (action === "get_columns") {
          const p = await readPlan(connection, { project, team, board });
          return json({ project, team, board: p.board, columns: p.before });
        }
        if (action === "targets") {
          const p = await readPlan(connection, { project, team, board });
          const hidden = Object.entries(p.targets).flatMap(([t, x]) => ["active", "review"].filter((k) => x[k] && !x[k].column).map((k) => `${t} ${k}: "${x[k].state}" has no column`));
          return json({
            kind: "ipayout-board-targets", project, team, board: p.board, targets: p.targets, columns: describeColumns(p.before),
            next: hidden.length ? `Cards would disappear (${hidden.join("; ")}) — offer /ipayout:board-setup (adds the missing column, one click).` : "Use these states: active when work starts, review when the PR opens; done comes from Azure DevOps when a person merges the PR.",
          });
        }
        const p = await readPlan(connection, { project, team, board });
        return json({
          kind: "ipayout-columns-plan", project, team, board: p.board, hash: p.hash, changes: p.changes, problems: p.problems, skipped: p.skipped, targets: p.targets,
          before: describeColumns(p.before), after: describeColumns(p.after), states: p.statesByType,
          next: p.problems.length ? "Show the problems and the manual steps (/ipayout:admin step 3); nothing can be written."
            : p.changes.length ? `work_board_columns_write {project, team, board: "${p.board.name}", hash: "${p.hash}"} — Claude Code shows the before/after and the user confirms.`
              : "Every state Claude uses already has a column — nothing to change.",
        });
      } catch (e) { return fail(toText(e)); }
    });
  server.tool("work_board_columns_write",
    "Save the board columns of an ipayout plan (work_board_columns action plan) — only that exact plan, identified by its hash. The board is read again first; when it changed, nothing is written. Existing columns are kept; the result is read back and verified. Needs Team or Project Administrator rights.",
    { ...base, board: z.string().describe("Board name or id, as in the plan."), hash: z.string().describe("The plan's hash.") },
    async ({ project, team, board, hash }) => {
      try {
        const connection = await connectionProvider();
        const p = await readPlan(connection, { project, team, board });
        if (p.hash !== hash) return fail("the board or its states changed since the plan — plan again (work_board_columns action plan); nothing was written");
        if (p.problems.length) return fail(`the plan cannot be applied: ${p.problems.join("; ")}`);
        if (!p.changes.length) return fail("nothing to change — every state Claude uses already has a column");
        const saved = await p.work.updateBoardColumns(p.after, p.ctx, p.board.id);
        const actual = saved && saved.length ? saved : await p.work.getBoardColumns(p.ctx, p.board.id);
        const added = p.after.filter((c) => !c.id);
        const mappedNames = new Set(p.changes.filter((c) => c.kind === "map").map((c) => c.column.toLowerCase()));
        const problems = verifyColumns(p.before, [...added, ...p.after.filter((c) => mappedNames.has(String(c.name).toLowerCase()))], actual);
        return json({ kind: "ipayout-columns-saved", project, team, board: p.board, hash, verified: problems.length === 0, problems, changes: p.changes, before: describeColumns(p.before), after: describeColumns(actual) });
      } catch (e) { return fail(toText(e)); }
    });
}
