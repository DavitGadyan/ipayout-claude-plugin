---
name: board
description: Show what needs attention on the selected project's board - eligible tickets, tickets in progress, tickets waiting for the author with new replies, tickets in review, and unfinished runs. Read-only, limited to the project chosen with /ipayout:start.
argument-hint: "[repo name]"
---

# /ipayout:board — what needs attention

Read-only. Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get`; none → run `/ipayout:start`.
Optional repo filter: `$ARGUMENTS`.

1. `ado` `wit_query` action `wiql` (project = session project, top 200):
   `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Done','Closed','Removed') ORDER BY [Microsoft.VSTS.Common.Priority] ASC, [System.CreatedDate] ASC`
   → `ado` `wit_work_item` action `get_batch` (Title, State, Tags, WorkItemType, AssignedTo, CreatedBy, CreatedDate).
2. Sections (repo filter on the `repo:` tag; only repositories in the session):
   **Eligible** (type in `policy.eligible.work_item_types`, Proposed-category state, unassigned, no Claude tags;
   "⚠ no repo tag"), **In progress** (`claude-active`, > 24 h "⚠ stale"), **Waiting for author** (`needs-info`;
   newer comment than Claude's question → "💬 replied"), **In review** (`in-review`), **Unfinished runs**
   (`factory` `run_list active`).
3. Compact tables; end with "Next: `/ipayout:ticket <oldest eligible id>`".
