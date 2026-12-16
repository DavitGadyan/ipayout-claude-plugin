---
name: start
description: Start an ipayout session - sign in to Azure DevOps through the ado MCP server (the user's own Microsoft account), pick the organization's project from the ones this user can access, and limit every later step to that project and its repositories. Run first in every session; other ipayout commands call it when no project is selected.
---

# /ipayout:start — sign in and choose a project

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`.

1. **Prerequisites** — `factory` `status`: Node and git present (else tell the user what to install). If
   `organization` is not set: "Plugins → ipayout → Configure → Azure DevOps organization", stop.
2. **Sign in** — tell the user: "A Microsoft sign-in window may open — sign in with your work account." Then call
   `ado` `core_list_projects`. The first `ado` call opens Microsoft's sign-in in the browser (the plugin never sees
   it); it lasts for this session only. If the ado tools are missing: "Plugins → ipayout must be enabled and Node.js
   installed; restart Claude." Errors about personal accounts → the organization must use Microsoft Entra ID.
3. **Project** — the projects returned are exactly the ones this user may see. One → confirm it; several →
   AskUserQuestion (up to 4, most recent first; "Other" lets them type a name from the list). Never offer a
   project that was not returned.
4. **User** — ask once with AskUserQuestion: "Which work email should tickets be assigned to?" with the email from
   `git config user.email` (if any) as the first option. (Used for assignment and the change record only.)
5. **Repositories** — `ado` `repo_repository` action `list` for that project → the repositories this user can read.
6. `factory` `session_set` {org (from `status.policy`/plugin option), project, user {name, email}, repos
   [{name, id, remoteUrl, defaultBranch}]}.
7. Show a short summary: signed-in project, repositories, open runs for this project (`run_list active`), and
   "Next: `/ipayout:board` or say *implement the next ticket*". If the company policy says per-session sign-in,
   mention that signing out happens automatically when the session ends.
