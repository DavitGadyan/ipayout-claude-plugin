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
   `claude-active` or an active run. Then the **ticket picker** (CONVENTIONS): one dropdown, recommended ticket
   first, each option `#id <what it is about>` with a one-line description of what it asks, plus **New ticket**;
   "Other" for any number. Never offer items assigned to other people. Nothing found → say so and offer New ticket.
   `ado` `wit_work_item` `get` (expand all) + `list_comments`. Stop if done/removed or assigned to someone else
   (unless the user named that id and confirms). The item is in a later state (e.g. QA Testing, Doing, Development)
   → AskUserQuestion "#<id> is already <state> — take it? (its state is kept)" Take it / Pick another.
   `factory` `run_start` (workItemId, title, requestedBy = CreatedBy {name,email}, requestedAt, url,
   previousAssignee = the AssignedTo you read, "" if none). **Claim it at once** (so nobody else starts it):
   `ado` `wit_work_item_write` update — AssignedTo = the signed-in user, add tag `claude-active` (send the full tag
   list), state unchanged — and `wit_work_item_comment_write` "🤖 **Claude Code** started this ticket for <name>
   (run <runId>)". Then `wit_work_item` get again: assigned to someone else now (a parallel claim) → tell the user,
   `factory` `run_cancel`, stop.
2. **Research and clarify — ask only what is critical** → `run_update to: discovering_repository`. Launch
   **ipayout:clarifier** (runId): it reads the original ticket, finds the repository and the code sections it is
   about, and answers the open questions itself — from evidence (code, ticket, comments, earlier tickets and PRs) or,
   for minor points, by a reasonable decision. Record its JSON with `factory` `research_record`; the plugin decides per
   question: **✔ answered** (high confidence + evidence), **◐ assumed** (not critical — Claude's answer is used and
   listed in the plan approval prompt) or **? asked** (critical — money, security, compliance, data, the wrong
   repository or an unclear purpose — and not clear; at most 3). Show its `show` lines (one per question); when the
   ticket lacks parts of the **Ticket format** (`format`), say so in one line. Then:
   - **nothing to ask** (the usual case) → no dialog; continue to the plan;
   - otherwise **one AskUserQuestion** (the tool's `next` says how), in every mode, with ONLY the asked questions
     — plus the repository question when neither the `repo:` tag, a single session repository nor the research
     (high confidence) settles it. Per question: the researched answer (description = its evidence), its
     alternatives, and **always "Ask the ticket author"** ("(Recommended)" on it). Never ask about ✔ or ◐ items —
     the user changes an assumption by Deny at plan approval.
   Answers the user chose → plan `clarifications` `{question, answer, by: "<user>"}` and the Clarified comment (`ado`
   `wit_work_item_comment_write`). Any "Ask the ticket author" → CONVENTIONS **Questions to the ticket author**: one
   comment starting `@<creator's email>` (a real @mention — Azure DevOps emails them) with only those questions and
   the researched answers as proposals, tag `needs-info`, `run_update repo` (if chosen) then `to: blocked`, stop. The
   hook says whether the email went out; if not, ask whom to ask instead.
3. **Repository** → `run_update repo:{name} to: planning` — the one from the `repo:` tag, the single session
   repository, the research's repository (high confidence) or the user's choice in step 2 (never a guess from memory). Add the `repo:<name>` tag (keep other tags). Read its `CLAUDE.md`, `README.md`,
   `.ipayout.json` and the relevant code with `ado` `repo_file` (read-only). Empty repo (no default branch) → stop: "ask a project admin to initialize it
   (Repos → Initialize, with a README) and add .ipayout.json and CLAUDE.md (templates: /ipayout:admin)".
4. **Plan** — **Overlap check first:** `ado` `repo_pull_request` list (repositoryId, status Active, top 20) → for
   each `repo_pull_request` get with `includeChangedFiles` → planned files that open PRs also change ("#<pr> by
   <author> also changes <file>") go into the plan's `risks`. Then `run_update plan:{summary, acceptanceCriteria,
   clarifications, changes (exact files, one folder), checks [{name, run, windows?, cwd}], risks} to:
   awaiting_plan_approval`. Only create/update text files — deleting or renaming files and binaries cannot be
   delivered through the MCP (say so in the plan if the ticket needs it). Files under the repo's `.ipayout.json`
   `sensitive.paths` are **payout code**: name them in the plan. Launch **ipayout:critic** (stage plan) →
   `critique_record`. Show the plan and the critic's points, then call `run_approve gate: plan` — **Claude Code shows
   the stored plan in its own prompt and the user clicks Allow** (one click; no question dialog). Deny → ask what to
   change (Change plan / Cancel). Without approval prompts (work mode **deduce**, or the option `auto`) there is no
   prompt: show the plan in a few lines and continue at once — except for payout code or a critic block (the plugin
   always asks then).
5. **Start in Azure DevOps** (the answers are recorded automatically and prove the user's write access):
   - `ado` `repo_create_branch` (branchName = `plannedBranch`, source = default branch);
   - `ado` `wit_work_item_write` update: State = the board's **active** state for the type (session board targets
     from `/ipayout:start`, else `ado` `work_board_columns` action `targets` — the **Doing** column's state; without
     board data: the first **InProgress**-category state) **only if its current state is in the Proposed category** —
     an item already further (QA Testing, Doing, …) keeps its state, never moved back; add tag `claude-active`; AssignedTo = the signed-in user (already
     the user → leave it). If the session has no user yet, do the state/tag update first and then assign to the
     `System.ChangedBy` uniqueName from its response — that is the signed-in user as Azure DevOps reports it (never
     git config, never a guess). `run_approve` tells you which.
   Either fails → show the Azure DevOps error (usually a missing permission), `run_update to: blocked`, stop.
   **Board check** (after this move and after the move to review in step 10): read `System.BoardColumn` from the
   update's response (or `wit_work_item` get). Empty, or still the column it had before (e.g. "Open") → the board
   has no column for that state, so the card is hidden. Tell the user in one line, without stopping the run:
   "#<id> is now **<state>**, but your board has no column for it, so the card is hidden — `/ipayout:board-setup`
   adds the column (one click)."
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
   Payout code (`git_commit` returns `payoutCode`): add the `.ipayout.json` `sensitive.reviewers` to the defaults.
   Re-run the overlap check of step 4 on the changed files. Then `run_approve gate: delivery` with `reviewers` = the
   defaults ({name, email}) — **Claude Code shows the files, checks, review, critic and reviewers in one prompt; the
   user clicks Allow** (one click). Deny → AskUserQuestion: Change reviewers (multiSelect of the candidates with where
   each came from; "Other" to type a name, resolved with `ado` `core_get_identity_ids`) / Fix first / Not yet, then
   approve again. **No candidate at all** (new repo, the user is its only contributor) → ask "Who should review the
   PR?" first, in every mode. Never open a PR without a reviewer.
10. **Deliver** — `factory` `delivery_files` (adds the change record; returns the changed files) → `ado`
    `repo_file_write` for each file, one at a time, with `content: "@ipayout:file"` — **never paste file contents**;
    the plugin inserts the exact reviewed file; if the guard blocks a write, stop and show its message (never paste
    the content instead) → `factory` `delivery_verify` (repeat for any pending). Then `ado` `repo_pull_request_write` create:
    `isDraft: true`, source = run branch, target = default branch, title `#<id> <title>`, `workItems: "<id>"`,
    description (ticket, changes, checks with exit codes, review, critic points, risks, run id, where the change
    record is) and, when the research has ◐ assumed or ◆ deduced items, a section **Decided by Claude — please
    check** listing each `question → answer` (deduced ones first). Payout code → `labels: ["<sensitive.label, default payout-code>"]` (the plugin refuses the PR
    without it) and a "⚠ Touches payout code: <files>" section.
    Reviewers = the people chosen in step 9 (without approval prompts: the defaults). Look each one up with
    `ado` `core_get_identity_ids`, add them (`repo_pull_request_write` update_reviewers, add, `reviewerIds`) and
    @mention them in a PR comment (`repo_pull_request_thread_write` create; for a history-based default add
    "chosen from recent activity in this repo"). Adding fails → show the Azure DevOps error and stop; the factory
    refuses to move on until at least one reviewer is recorded on the PR.
    `run_update to: updating_work_item`. Ticket: State = the board's **review** state for the type (board targets —
    the **PR** column's state, e.g. Code Review) unless the item is already in that column or a later one (never moved
    back); no review state → keep the state. Tags `-claude-active +in-review`, comment with the PR link
    (`wit_work_item_write`, `wit_work_item_comment_write`). Board check as in step 5.
    **Done comes from the merge:** the PR is linked to the ticket, so when a person completes it with **Complete
    associated work items after merging** checked (the default), Azure DevOps moves the ticket to the board's **done**
    state itself. Say so in the PR description ("Merging completes #<id> → <done state>") and in the final message.
    **Audit record to the ticket:** `factory` `audit_export` → `ado` `wit_work_item_attachment_upload` with exactly
    its `upload.input` (content `"@ipayout:audit"` — the plugin inserts the record) → `wit_work_item_attachment_link`
    with the URL the plugin reports. `run_update to: completed` → show `factory` `run_get` report verbatim.
    Run blocked or cancelled at any step → also `audit_export` + attach, so the board shows what happened.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
