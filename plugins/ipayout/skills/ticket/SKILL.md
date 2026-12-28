---
name: ticket
description: Implement one Azure Boards work item of the selected project end to end - pick it (the signed-in user's own tickets first, then unassigned ones in any open state, also Tasks and items the board does not show), clarify with the user, plan (challenged by the critic, approved by the user), create the branch and move the ticket in Azure DevOps, build in an isolated worktree, run checks, independent code review, final critique, user approval, push, draft PR with reviewers, ticket to review. Use for "/ipayout:ticket 123", "implement the next ticket", "fix my ticket", "what is assigned to me".
argument-hint: "[work item id]"
---

# /ipayout:ticket — one ticket to a reviewed draft PR

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get`; none → `/ipayout:start` first.
`ado` = Microsoft's Azure DevOps MCP (always pass `project` = session project). Stage markers: `[4/10 Plan] …`.
Report only what tools returned.

1. **Ticket** — show "Signed in as <name> <email>" (session user; not known yet → "confirmed at the first ticket
   update"). Id from `$ARGUMENTS`; otherwise find the candidates (never from the board alone — it can hide items):
   `wit_work_item` `get_type` for each type in `policy.eligible.work_item_types` (states and their categories), then
   two `wit_query` wiql queries (`top` 50 each): `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] =
   @project AND [System.WorkItemType] IN (<eligible types>) AND [System.State] NOT IN (<Completed- and
   Removed-category names>) AND [System.AssignedTo] = @Me ORDER BY [Microsoft.VSTS.Common.Priority] ASC,
   [System.ChangedDate] DESC`, and the same with `[System.AssignedTo] = ''` → `wit_work_item` `get_batch` (Title,
   State, WorkItemType, Tags, AssignedTo, System.TeamProject, System.BoardColumn). Order: **yours in a To Do
   (Proposed) state → yours in a later state → unassigned To Do → unassigned in a later state**; skip items with
   `claude-active` or an active run. AskUserQuestion (≤4 + "Other" for an id): `#id title — state, type` with where
   it came from ("assigned to you" / "unassigned", "not on the board" when `System.BoardColumn` is empty);
   "(Recommended)" on the first To Do item; add **Describe a new change** → `/ipayout:new`. Never offer items
   assigned to other people. Nothing found → say so and offer `/ipayout:new`.
   `ado` `wit_work_item` `get` (expand all) + `list_comments`. Stop if done/removed or assigned to someone else
   (unless the user named that id and confirms). The item is in a later state (e.g. QA Testing, Doing, Development)
   → AskUserQuestion "#<id> is already <state> — take it? (its state is kept)" Take it / Pick another.
   `factory` `run_start` (workItemId, title, requestedBy = CreatedBy {name,email}, requestedAt, url).
2. **Clarify** → `run_update to: discovering_repository`. Definition of Ready; unclear → AskUserQuestion (≤4,
   concrete options, recommendation first, + "Ask the ticket author"). Answers → plan `clarifications` and the
   Clarified comment (`ado` `wit_work_item_comment_write`). "Ask the author" → Questions comment mentioning the
   author, tag `needs-info` (`wit_work_item_write` update, keep other tags), `run_update to: blocked`, stop.
3. **Repository** → `run_update repo:{name} to: planning`. From the `repo:` tag if it names one of the session's
   repositories — then no question. Only one session repository → use it and say so. Otherwise **recommend**:
   for each session repository read (read-only, `ado`) `README.md`, `CLAUDE.md`, `.ipayout.json` (`repo_file`),
   its top-level folders (`repo_file` list_directory, not recursive), recent PR titles (`repo_pull_request` list,
   top 10), and which repo similar earlier tickets went to (`wit_query` wiql on `repo:` tags + similar title words,
   top 20). Match the ticket's stack, area words and folders against each repo. One AskUserQuestion (also in auto
   mode — a wrong repo is costly): best match first with "(Recommended)", every option with a one-line reason from
   that evidence (e.g. "Python/Flask, has /api, ticket #2 went here"); only session repositories, never a guess
   from memory. Then add the `repo:<name>` tag (keep other tags). Read its `CLAUDE.md`, `README.md`,
   `.ipayout.json` and the relevant code with `ado` `repo_file` (read-only). Empty repo (no default branch) → stop:
   "ask a project admin to initialize the repository with a README".
4. **Plan** → `run_update plan:{summary, acceptanceCriteria, clarifications, changes (exact files, one folder),
   checks [{name, run, cwd}], risks} to: awaiting_plan_approval`. Only create/update text files — deleting or
   renaming files and binaries cannot be delivered through the MCP (say so in the plan if the ticket needs it).
   Launch **ipayout:critic** (stage plan) → `critique_record`. Show plan + critic points. Then by `status.approvalMode`:
   **ask** → one AskUserQuestion Approve / Change / Cancel → `run_approve gate: plan` (no second confirmation);
   **auto** → `run_approve gate: plan` directly (summary "auto"); a critic **block** always stops and asks.
5. **Start in Azure DevOps** (the answers are recorded automatically and prove the user's write access):
   - `ado` `repo_create_branch` (branchName = `plannedBranch`, source = default branch);
   - `ado` `wit_work_item_write` update: State = first **InProgress**-category state of the type (from
     `get_type`) **only if its current state is in the Proposed category** — an item already further (QA Testing,
     Doing, …) keeps its state, never moved back; add tag `claude-active`; AssignedTo = the signed-in user (already
     the user → leave it). If the session has no user yet, do the state/tag update first and then assign to the
     `System.ChangedBy` uniqueName from its response — that is the signed-in user as Azure DevOps reports it (never
     git config, never a guess). `run_approve` tells you which.
   Either fails → show the Azure DevOps error (usually a missing permission), `run_update to: blocked`, stop.
   **Board check** (after this move and after the move to review in step 10): read `System.BoardColumn` from the
   update's response (or `wit_work_item` get). Empty, or still the column it had before (e.g. "Open") → the board
   has no column for that state, so the card is hidden. Tell the user in one line, without stopping the run:
   "#<id> is now **<state>**, but your board has no column for it, so the card is hidden. Fix once (1 minute):
   Board settings → Columns → add **In Progress** mapped to **<state>** — or run `/ipayout:admin`."
6. **Build** — `factory` `workspace_prepare` → `ado` `repo_file` list_directory (recursive, version = planned
   branch, versionType Branch; if the repo's `.ipayout.json` lists `paths`, list only those folders and also fetch
   `/.ipayout.json` and `/CLAUDE.md`) → `ado` `repo_file` get_content for every listed file (same version; skip binaries)
   — the plugin writes each file into the workspace (a hook message "was NOT written" → stop, CONVENTIONS **When
   something fails**) — → `factory` `workspace_ready` (skipped = binaries).
   Then edit **only under `editHere`**, only planned files.
7. **Checks** — `run_checks` until `allPassed: true` (show commands, exit codes).
8. **Code review** — **ipayout:reviewer** → `review_record` **before touching any file** (edits are blocked while a
   review is pending). Want to fix findings, even minor ones? Record `changes_requested` (one fix cycle), then edit,
   `run_checks`, review again. Otherwise record `approved` and list the minor findings for the PR. `blocked` → stop.
9. **Final critique, reviewers and approval** — `git_commit`; **ipayout:critic** (stage delivery) → `critique_record`.
   **Reviewer candidates — only from Azure DevOps, never from memory, git or a guess:** the ticket's author
   (`System.CreatedBy`), people who reviewed recent PRs in this repo (`ado` `repo_pull_request` list, status All,
   top 20 → their reviewers), authors of recent commits to it (`ado` `repo_search_commits`, top 20), plus any
   `reviewers` in the repo's `.ipayout.json`. Drop the signed-in user and duplicates; rank the rest by how often
   they appear; keep up to 4, most relevant first. **Default reviewers** = `.ipayout.json` reviewers + the ticket's
   author; if that is empty (e.g. the signed-in user wrote the ticket) → the top history candidate (most frequent
   recent PR reviewer, else most frequent commit author). **A PR always gets at least one reviewer.**
   **ask** → one AskUserQuestion with two questions: "Push and open a draft PR?" (Push / Fix first / Not yet) and
   "Who should review the PR?" (**multiSelect**, defaults first marked "(Recommended)", each with where it came
   from; the user can type another name in "Other" — resolve it with `ado` `core_get_identity_ids`; if several
   match, ask again). Push → `run_approve gate: delivery`. **auto** → `run_approve gate: delivery` unless the
   critic blocked; reviewers = the defaults; say who and where they came from in the report.
   **No candidate at all** (new repo, the user is its only contributor) → ask "Who should review the PR?" even in
   auto mode (type a name in "Other", resolved as above). Never open a PR without a reviewer.
10. **Deliver** — `factory` `delivery_files` (adds the change record; returns the changed files) → `ado`
    `repo_file_write` for each file, one at a time, with `content: "@ipayout:file"` — **never paste file contents**;
    the plugin inserts the exact reviewed file; if the guard blocks a write, stop and show its message (never paste
    the content instead) → `factory` `delivery_verify` (repeat for any pending). Then `ado` `repo_pull_request_write` create:
    `isDraft: true`, source = run branch, target = default branch, title `#<id> <title>`, `workItems: "<id>"`,
    description (ticket, changes, checks with exit codes, review, critic points, risks, run id).
    Reviewers = the people chosen in step 9 (auto mode: the defaults). Look each one up with
    `ado` `core_get_identity_ids`, add them (`repo_pull_request_write` update_reviewers, add, `reviewerIds`) and
    @mention them in a PR comment (`repo_pull_request_thread_write` create; for a history-based default add
    "chosen from recent activity in this repo"). Adding fails → show the Azure DevOps error and stop; the factory
    refuses to move on until at least one reviewer is recorded on the PR.
    `run_update to: updating_work_item`. Ticket: State = first **Resolved**-category state if the type has one and
    the item is not already in a Resolved or later state (never moved back), tags `-claude-active +in-review`, comment
    with the PR link (`wit_work_item_write`, `wit_work_item_comment_write`).
    Board check as in step 5 (column **In Review** mapped to that state).
    `run_update to: completed` → show `factory` `run_get` report verbatim.
