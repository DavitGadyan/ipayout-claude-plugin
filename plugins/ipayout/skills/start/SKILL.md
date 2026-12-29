---
name: start
description: Start an ipayout session - sign in to Azure DevOps through the ado MCP server (the user's own Microsoft account), pick the organization's project from the ones this user can access, and limit every later step to that project and its repositories. Run first in every session; other ipayout commands call it when no project is selected.
---

# /ipayout:start — sign in and choose a project

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`.

1. **Prerequisites** — `factory` `status`. Stop only when the organization is not set ("Plugins → ipayout →
   Configure → Azure DevOps organization") or Node.js is missing or older than 20 (→ `/ipayout:setup`). Any other
   `prerequisites` item with `ok: false` (Git, npx): show its `fix` in one line and **continue to the sign-in** —
   it matters later for tickets, not for signing in. No `factory` tools at all → Node.js is missing or Claude was not
   restarted after installing or updating: run `/ipayout:setup` step 1. `status` without a `prerequisites` list →
   the plugin was updated while Claude was running: tell the user to restart Claude completely, then continue.
2. **Sign in** — tell the user first: "A Microsoft sign-in opens in your browser — sign in with your work account.
   If you don't see it, check the taskbar (Windows) or Dock (Mac) for the browser. If nothing appears within a
   minute, press Stop and run `/ipayout:start` again." Then call `ado` `core_list_projects`. (On Windows the plugin
   skips the Windows account pop-up, which often stayed hidden and made the sign-in wait forever.) The first `ado` call opens Microsoft's sign-in (the plugin never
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
6b. **Board** — the team board decides the ticket states (CONVENTIONS **Tickets**): `ado` `core_list_project_teams`
   (the project's default team "<project> Team", else the user's team; several → pick the default, no question) →
   `ado` `work_board_columns` action `list_boards` → the board of the eligible types (e.g. Issues, Stories, Backlog
   items) → action `targets`. Show one line: "Board: Open → Doing (<state>) → PR (<state>) → Done". A stage without a
   column (`next` says so) → offer `/ipayout:board-setup` in the summary. The tool missing (old plugin process) →
   skip silently; the category rule applies.
7. Show a short summary: signed in as <name/email from Azure DevOps, or "confirmed at the first ticket update">,
   project, repositories, work mode (`status.workMode` in a few words — "change with `/ipayout:mode`"), open runs for this project (`run_list active`; one is unfinished → offer to resume it first).
   If the company policy says per-session sign-in, mention that signing out happens automatically when the session
   ends. Then go straight to the **ticket picker** (CONVENTIONS) — the user's next step is choosing a ticket, not
   typing a command. Mention in one line that `/ipayout:board` shows everything and `/ipayout:triage` fixes statuses.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
