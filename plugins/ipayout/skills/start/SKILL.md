---
name: start
description: Start an ipayout session - sign in to Azure DevOps through the ado MCP server (the user's own Microsoft account), pick the organization's project from the ones this user can access, and limit every later step to that project and its repositories. Run first in every session; other ipayout commands call it when no project is selected.
---

# /ipayout:start — sign in and choose a project

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`.

1. **Prerequisites** — `factory` `status`. `ready: false` → show the `fix` of each `prerequisites` item with
   `ok: false`, offer `/ipayout:setup` (it installs what is missing), stop. No `factory` tools at all → Node.js is
   missing or Claude must be restarted: run `/ipayout:setup` step 1.
2. **Sign in** — tell the user: "A Microsoft sign-in window may open in your browser — sign in with your work
   account." Then call `ado` `core_list_projects`. The first `ado` call opens Microsoft's sign-in (the plugin never
   sees it); it lasts for this session only. Being signed in to Azure DevOps in a browser does not replace it.
   - `ado` tools missing or not connected → `factory` `status` → `adoServer`: show its `problem` and `fix` if set;
     otherwise "run `/ipayout:setup` — it downloads the Azure DevOps MCP server and reconnects it". Stop.
   - Any error → find it in CONVENTIONS **When something fails** and tell the user that fix in one or two
     sentences (also check `status.adoServer.problem`). Never retry the sign-in more than once on your own.
3. **Project** — the projects returned are exactly the ones this user may see. One → confirm it; several →
   AskUserQuestion (up to 4, most recent first; "Other" lets them type a name from the list). Never offer a
   project that was not returned.
4. **Who is signed in** — never ask and never use git settings: ask Azure DevOps. `ado` `wit_query` action `wiql`
   (project = chosen project, top 1), first
   `SELECT [System.Id] FROM WorkItems WHERE [System.ChangedBy] = @Me ORDER BY [System.ChangedDate] DESC`,
   then (if empty) the same with `[System.CreatedBy] = @Me`, then `[System.AssignedTo] = @Me`. Read that item
   (`wit_work_item` get) and take the matching field (ChangedBy / CreatedBy / AssignedTo) as user {name, email}.
   Nothing found (new user) → leave `user` out: Azure DevOps reports the signed-in user on the first ticket update
   and the plugin records it.
5. **Repositories** — `ado` `repo_repository` action `list` for that project → the repositories this user can read.
6. `factory` `session_set` {org (`status.organization`), project, user (only if step 4 found it), repos
   [{name, id, remoteUrl, defaultBranch}]}.
7. Show a short summary: signed in as <name/email from Azure DevOps, or "confirmed at the first ticket update">, project, repositories, open runs for this project (`run_list active`), and
   "Next: `/ipayout:board` or say *implement the next ticket*". If the company policy says per-session sign-in,
   mention that signing out happens automatically when the session ends.
