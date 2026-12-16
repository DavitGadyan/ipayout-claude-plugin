---
name: setup
description: Check that ipayout is ready on this computer and for this user - prerequisites, Azure DevOps sign-in through the ado MCP server, the projects and repositories this user can access, board states - and explain how to fix anything missing.
---

# /ipayout:setup — readiness check

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. Run `/ipayout:start` steps 1–6 first, then add:

- **Board** — `ado` `wit_query` (wiql: open items of the project, top 50): number of open tickets and how many
  have a `repo:` tag. `ado` `wit_work_item` action `get_type` for one eligible type → its states and categories;
  WARN when no **Resolved**-category state ("ask an admin to run /ipayout:admin").
- **Write access** — say plainly that permissions are enforced by Azure DevOps on every action, and that a run
  proves them before any code is written (branch creation + ticket update must succeed).
- **Workspace** — `status.workspaceRoot`: a temporary local copy per ticket is filled from Azure Repos through the
  MCP and delivered back through the MCP (no git sign-in, nothing pushed by git).

Finish with one table `| Check | Result | How to fix |` and **Ready** / **Not ready**.
