---
name: board
description: Show what needs attention in the selected project - your own tickets, unassigned tickets in any open state (also Tasks and items the board does not show), tickets in progress, tickets waiting for the author with new replies, tickets in review, unfinished runs, and items that look to be in the wrong state. Read-only, limited to the project chosen with /ipayout:start.
argument-hint: "[repo name]"
---

# /ipayout:board — what needs attention

Read-only. Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get`; none → run `/ipayout:start`.
Optional repo filter: `$ARGUMENTS`. Start with "Signed in as <name> <email>" (from the session).

1. `ado` `wit_work_item` `get_type` for each type in `policy.eligible.work_item_types` (states and categories) →
   `wit_query` action `wiql` (project = session project, top 200):
   `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN (<eligible
   types>) AND [System.State] NOT IN (<Completed- and Removed-category state names>) ORDER BY
   [Microsoft.VSTS.Common.Priority] ASC, [System.CreatedDate] ASC`
   → `ado` `wit_work_item` action `get_batch` (Title, State, Tags, WorkItemType, AssignedTo, CreatedBy, CreatedDate,
   System.TeamProject, System.BoardColumn). The query finds items the board hides too.
2. Sections (repo filter on the `repo:` tag; only repositories in the session):
   - **For you** — assigned to the signed-in user, any open state.
   - **Unassigned** — any open state, also Tasks; To Do (Proposed category) first; "⚠ no repo tag".
   - **In progress** (`claude-active`, with its assignee = who claimed it; claimed > 24 h ago and no pull request
     linked → "⚠ stale — release it on the board or ask <assignee>"), **Waiting for author** (`needs-info`; newer
     comment than Claude's question → "💬 replied"), **In review** (`in-review`), **Unfinished runs** (`factory`
     `run_list active`).
   - **Open pull requests** — `ado` `repo_pull_request` list (each session repository, status Active, top 20):
     `!id · title · author · draft? · age`, so parallel work on the same repository is visible.
   Mark "👁 not on the board" when `System.BoardColumn` is empty (the board has no column for that state) and offer
   `/ipayout:board-setup` (adds the missing column, one click). **In review** items whose linked PR is already
   completed but not Done → "merged — move to Done on the board (the merge did not complete the work item)".
3. Compact tables. Then one line when items look misplaced (e.g. many in states without a board column, or open PRs
   but still To Do): "Looks misplaced: N — `/ipayout:triage` suggests and sets the right states". **End with the
   ticket picker** (CONVENTIONS): one dropdown — recommended ticket first, two more, **New ticket** — each option a
   short "what it is about" title with a one-line description. The choice starts the work at once. (The board
   itself stays read-only until the user picks.)

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
