// Every tool (and action) of the `ado` MCP server the ipayout workflow knows: Microsoft's @azure-devops/mcp at the
// pinned version (lib/prereqs.mjs ADO_MCP_VERSION) with the domains the launcher enables, plus the plugin's own tools
// inside that server (lib/ado-boards.mjs). Anything not listed — a new tool or action in a later version — is
// blocked by the guard until someone classifies it here: a write can never pass as a read because of its name.
// tests/boards.test.mjs (live, CI) compares this list with the real server.
//   read  — allowed inside the session's projects (and without a session where the guard says so)
//   write — allowed only through the guard's run/approval gates (guard.mjs checkAdoGate)
//   never — not part of the workflow
// "*" = every action (tools without an `action` parameter).

export const ADO_TOOLS_VERSION = "2.11.1";

export const ADO_TOOLS = {
  core_list_project_teams: { read: "*" },
  core_list_projects: { read: "*" },
  core_get_identity_ids: { read: "*" },
  work: { read: ["list_iterations", "list_team_iterations", "get_team_settings", "get_team_capacity", "get_iteration_capacities"] },
  work_iteration_write: { never: ["create", "assign"] },
  work_capacity_write: { never: ["update"] },
  pipelines_build: { read: ["list", "get_status", "get_changes"] },
  pipelines_build_log: { read: ["list", "get_content"] },
  pipelines_definition: { read: ["list", "list_revisions"] },
  pipelines_run: { read: ["get", "list"] },
  pipelines_artifact: { never: ["list", "download"] },
  pipelines_write: { never: ["run_pipeline", "create_pipeline", "rename_pipeline", "update_build_stage"] },
  repo_repository: { read: ["get", "list"] },
  repo_pull_request: { read: ["get", "list", "list_by_commits"] },
  repo_pull_request_org: { read: "*" },
  repo_pull_request_thread: { read: ["list", "list_comments"] },
  repo_branch: { read: ["get", "list", "list_mine"] },
  repo_file: { read: ["get_content", "list_directory"] },
  repo_file_write: { write: ["create", "update"] },
  repo_search_commits: { read: "*" },
  repo_pull_request_write: { write: ["create"], never: ["update", "update_reviewers", "vote"] },
  repo_pull_request_thread_write: { write: ["create", "reply", "update", "update_status"] },
  repo_create_branch: { write: "*" },
  wit_work_item: { read: ["get", "get_batch", "list_comments", "my", "list_revisions", "list_for_iteration", "get_type"] },
  wit_query: { read: ["get", "get_results", "wiql"] },
  wit_backlog: { read: ["list", "list_work_items"], never: ["reorder"] },
  wit_work_item_attachment: { read: "*" },
  wit_work_item_attachment_upload: { write: "*" },
  wit_work_item_attachment_link: { write: "*" },
  wit_work_item_write: { write: ["create", "update"], never: ["update_batch", "add_child"] },
  wit_work_item_comment_write: { write: ["add", "update"] },
  wit_work_item_link_write: { write: ["link_to_pull_request"], never: ["link", "unlink", "add_artifact_link"] },
  // the plugin's own tools inside the server (lib/ado-boards.mjs)
  work_board_columns: { read: ["list_boards", "get_columns", "targets", "plan"] },
  work_board_columns_write: { write: "*" },
  core_whoami: { read: "*" },
};

/** "read" | "write" | "never" | "unknown" for a tool name (with or without the mcp__…__ prefix) and its action. */
export function classifyAdo(tool, action) {
  const name = String(tool || "").split("__").pop();
  const t = ADO_TOOLS[name];
  if (!t) return "unknown";
  const has = (list) => list === "*" || (Array.isArray(list) && action !== undefined && action !== null && list.includes(String(action)));
  if (has(t.never)) return "never";
  if (has(t.write)) return "write";
  if (has(t.read)) return "read";
  // no action given (the real server requires one and refuses the call): the strictest class that still has rules —
  // a tool that can write goes through the write gates; a read-only tool is a read
  if (action === undefined || action === null || action === "") {
    if (t.write) return "write";
    if (t.read && !t.never) return "read";
    if (t.never) return "never";
  }
  return "unknown";
}
