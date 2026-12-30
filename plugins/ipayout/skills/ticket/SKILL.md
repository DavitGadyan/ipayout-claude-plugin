---
name: ticket
description: Implement one Azure Boards work item of the board project end to end - pick it (only tickets in the board's first column, e.g. Open; the signed-in user's own first, then unassigned), research it and ask what the code does not answer (the ticket creator or the user), plan (challenged by the critic, one approval), build each repository of its Code location in an isolated worktree, run checks, independent code review, final critique, one delivery approval, one draft PR per repository linked to the ticket, ticket to the PR column. Use for "/ipayout:ticket 123", "implement the next ticket", "fix my ticket", "what is assigned to me".
argument-hint: "[work item id]"
---

# /ipayout:ticket — one ticket to linked draft PRs

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get`; none → the `/ipayout:start` procedure in **called by a command** mode, then continue here with `$ARGUMENTS`.
`ado` = Microsoft's Azure DevOps MCP. Ticket and board calls (`wit_*`, `work_*`): `project` = the session (board)
project. Code calls (`repo_*`): `repositoryId` = the repository's id and `project` = its own project (`factory`
`index_get`). Stage markers: `[4/10 Plan] …`. Report only what tools returned.
Ticket work always goes through `ado`. Before the first `ado` call of the session (no `ado` call has succeeded yet in
this conversation): `factory` `guidance` `ado-signin-wait`, then `ado` `core_whoami` — the Microsoft sign-in
opens once; the hook compares the account with the browser's. Any note `ipayout guidance …` → follow it exactly
(CONVENTIONS **Guidance**), then continue where you were.

1. **Ticket** — show "Signed in as <name> <email>" (session user; not known yet → "confirmed at the first ticket
   update"). The board targets must be known (read in `/ipayout:start`; otherwise `factory` `browser_read {what:
   "board"}`, or `ado` `work_board_columns` action `targets`). Id from `$ARGUMENTS`; otherwise find the candidates — in the browser: `factory` `browser_read {what:
   "items"}` (then `ids` for the best 3) — no sign-in needed to choose; without the browser: `wit_work_item`
   `get_type` for each type in `policy.eligible.work_item_types`, then two `wit_query` wiql queries (`top` 50 each): `SELECT [System.Id] FROM
   WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN (<eligible types>) AND
   [System.State] IN (<the incoming state of each type>) AND [System.AssignedTo] = @Me ORDER BY
   [Microsoft.VSTS.Common.Priority] ASC, [System.ChangedDate] DESC`, and the same with `[System.AssignedTo] = ''` →
   `wit_work_item` `get_batch` (Title, State, WorkItemType, Tags, AssignedTo, System.TeamProject, Description).
   Order: **yours → unassigned**; skip items with `claude-active` or an active run. Add your unfinished runs
   (`factory` `run_list` active → "Resume #<id>") and `needs-info` tickets with a reply newer than Claude's question.
   Then the **ticket picker** (CONVENTIONS): one dropdown, recommended ticket first, each option `#id <what it is
   about>` with a one-line description of what it asks, plus **New ticket**; "Other" for any number. Never offer items
   assigned to other people. Nothing found → CONVENTIONS **Nothing to offer**.
   `ado` `wit_work_item` `get` (id, project, expand all) + `list_comments`. Not in the incoming state of its type →
   stop: "#<id> is in <column> — Claude takes tickets only from <first column>. Move it there on the board (or pick
   another ticket)", then the ticket picker. Not found in the board project → "#<id> is not a ticket of <board
   project> that your account can see — check the number" + the ticket picker. Assigned to someone else → stop
   (unless the user named that id and confirms).
   `factory` `run_start` (workItemId, title, requestedBy = CreatedBy {name,email}, requestedAt, url,
   previousAssignee = the AssignedTo you read, "" if none). `resumed: true` → continue that run from its state
   (`/ipayout:runs <runId> resume`). **Claim it at once** (so nobody else starts it): `ado` `wit_work_item_write`
   update — AssignedTo = the signed-in user, add tag `claude-active` (send the full tag list), **no state change** (it
   stays in the first column until the plan is approved). No session user yet → send the tag first, then assign to
   the `System.ChangedBy` uniqueName of its response (never git config, never a guess). Then
   `wit_work_item_comment_write` "🤖 **Claude Code** started this ticket for <name> (run <runId>)" and `wit_work_item`
   get again (with project) — the plugin reads its **Code location** and says if a line is missing, unknown or
   ambiguous. Assigned to someone else now (a parallel claim) → tell the user, `factory` `run_cancel`, stop.
2. **Research and clarify — if in doubt, ask** → `run_update to: discovering_repository`. Launch
   **ipayout:clarifier** (runId): it reads the ticket, compares its Code location with `factory` `index_get`, reads the
   code and answers only what the code and the ticket show. Record its JSON with `factory` `research_record`; the
   plugin decides per question: **✔ answered** (high confidence + evidence) or **? asked** (everything else; work mode
   **deduce**: at most 2 asked, the rest **◆ deduced** / **◐ assumed**). The repositories are settled ONLY by the
   ticket's Code location (every line resolved); otherwise `repositories.question` is one more question — the
   research's repository is only a proposal, never chosen (every mode). Show its `show` lines (one per question);
   `format` set → say in one line what the ticket lacks. Then:
   - **nothing to ask and repositories settled** (`recommendation: proceed`) → no dialog; continue to step 3;
   - otherwise **one AskUserQuestion** (the tool's `next` says how): "<n> open questions — who answers them?" —
     **Ask the ticket creator (Recommended)** / **I answer now**.
     - Ask the ticket creator → CONVENTIONS **Questions to the ticket creator**: ONE comment starting
       `@<creator's email>` with ALL open questions and the researched answers as proposals, tag `needs-info`,
       `run_update to: blocked`, stop. The ticket stays in its first column. The hook says whether the email went
       out; if not, ask whom to ask instead.
     - I answer now → ask them (AskUserQuestion, at most 4 per dialog): per question the researched answer
       (description = its evidence) and its alternatives; the repository question's options = the matching
       repositories of `factory` `index_get` (`Project / Repository — about`; "Other" to type), never one Claude
       picked. Answers → plan `clarifications` `{question, answer, by: "<user>"}` and the Clarified comment (`ado`
       `wit_work_item_comment_write`).
3. **Repositories** → `run_update {runId, repos, to: "planning"}`: each line of the Code location as `{id, source:
   "ticket"}` (ids from `factory` `index_get`), or `{id, source: "person", by: "<who>"}` for a repository the user or
   the ticket creator named. Never Claude's guess, in every mode; 1–5 repositories. "default branch unknown" → `ado`
   `repo_repository` action `get` {repositoryNameOrId: <id>, project: <its project>}, then again. Empty repository (no
   default branch) → stop: "ask a project admin to initialize it (Repos → Initialize, with a README) and add
   .ipayout.json and CLAUDE.md (templates: /ipayout:admin)". Read each repository's `CLAUDE.md`, `README.md`,
   `.ipayout.json` and the relevant code with `ado` `repo_file` (repositoryId, project; read-only).
4. **Plan** — **Overlap check first**, per repository: `ado` `repo_pull_request` list (repositoryId, project, status
   Active, top 20) → for each `repo_pull_request` get with `includeChangedFiles` → planned files that open PRs also
   change ("#<pr> by <author> also changes <file>") go into the plan's `risks`. Then `run_update plan:{summary,
   acceptanceCriteria, clarifications, changes (exact files), checks [{name, run, windows?, cwd}], risks} to:
   awaiting_plan_approval`. A repository with more than 400 files gets a copy of the planned files only (step 6), so
   include at least one check that works on those files alone (e.g. a syntax or content check of the changed
   YAML/JSON) — the pull request's build checks the rest. **Several repositories** → also `parts: [{repoId, summary, changes[], checks[]}]`, exactly
   one per repository (`changes` still lists every file, as `<project>/<repository>: <file>`). Only create/update text
   files — deleting or renaming files and binaries cannot be delivered through the MCP (say so in the plan if the
   ticket needs it). Files under a repo's `.ipayout.json` `sensitive.paths` are **payout code**: name them in the plan.
   Launch **ipayout:critic** (stage plan) → `critique_record`. Show the plan and the critic's points, then call
   `run_approve gate: plan` on the ticket run — **Claude Code shows the stored plan in its own prompt and the user
   clicks Allow** (one click for every repository; no question dialog). Deny → ask what to change (Change plan /
   Cancel). Without approval prompts (work mode **deduce**, or the option `auto`) there is no prompt: show the plan in
   a few lines and continue at once — except for payout code, a critic block or a repository named by a person (the
   plugin always asks then, with a ⚠ line).
5. **Start in Azure DevOps** — follow `run_approve`'s `next` (the answers are recorded automatically and prove the
   user's write access):
   - **Move the ticket** (once, on the ticket run): `ado` `wit_work_item_write` update {id, project, updates:
     `[{"op":"test","path":"/fields/System.State","value":"<state as last read>"},{"op":"add","path":"/fields/System.State","value":"<targets.<type>.active.state>"}]`}
     — only from the incoming state; a ticket a person moved meanwhile keeps its state (never moved back).
   - **One repository** → `ado` `repo_create_branch` {repositoryId, project, branchName = `plannedBranch`,
     sourceBranchName = the default branch}.
   - **Several repositories** → the answer lists each **part** {runId, repository, branch}; each part creates its own
     branch in step 6.
   Either fails → show the Azure DevOps error (usually a missing permission), `run_update to: blocked`, stop.
   **Board check** (after this move and after the move to the PR column in step 10): read `System.BoardColumn` from
   the update's response (or `wit_work_item` get). Empty, or still the column it had before (e.g. "Open") → the board
   has no column for that state, so the card is hidden. Tell the user in one line, without stopping the run:
   "#<id> is now **<state>**, but your board has no column for it, so the card is hidden — `/ipayout:board-setup`
   adds the column (one click)."
6. **Build** — once per repository: one repository → the ticket run; several → each part's `runId` in turn (a part
   has its own branch, workspace, checks, review and commit; it never changes the ticket). A part first creates its
   branch: `ado` `repo_create_branch` exactly as its line in `run_approve`'s `next`. Then `factory`
   `workspace_prepare {runId}` → `ado` `repo_file` list_directory (repositoryId, project, recursive, version = planned
   branch, versionType Branch; if the repo's `.ipayout.json` lists `paths`, list only those folders and also fetch
   `/.ipayout.json` and `/CLAUDE.md`) → `ado` `repo_file` get_content for every listed file (same repositoryId,
   project and version; skip binaries) — the plugin writes each file into the workspace (a hook message "was NOT
   written" → stop, CONVENTIONS **When something fails**) — → `factory` `workspace_ready` (skipped = binaries).
   **A large repository** (more than 400 files, or the list is too large to show): do not copy it all and never ask
   the team to change the repository — get_content `/.ipayout.json` and each file of the approved plan in this
   repository (a NEW file answers "not found": fine) → `factory` `workspace_ready {scope: "planned", files: [those
   paths]}`. Only those files may then change; read other files with `repo_file` without copying them.
   Then edit **only under `editHere`**, only planned files of that repository.
7. **Checks** — `run_checks {runId}` until `allPassed: true` (show commands, exit codes).
8. **Code review** — **ipayout:reviewer** (runId) → `review_record` **before touching any file** (edits are blocked
   while a review is pending). Want to fix findings, even minor ones? Record `changes_requested` (one fix cycle),
   then edit, `run_checks`, review again. Otherwise record `approved` and list the minor findings for the PR.
   `blocked` → stop. Several repositories → steps 6–8 and `git_commit` for each part before step 9.
9. **Final critique and approval** — `git_commit {runId, message}` on each run with code (the ticket run, or every
   part). **ipayout:critic** (stage delivery, runId = the ticket run; several repositories → also give it the part
   runIds from `run_approve`'s answer — it reads every part's diff) → `critique_record` on the ticket run. Re-run the
   overlap check of step 4 on the changed files. Then `run_approve gate: delivery` on the ticket run (never on a part
   — refused) — **Claude Code shows the files, checks, review and critic of every repository in one prompt; the user
   clicks Allow** (one click). Deny → AskUserQuestion: Fix first / Not yet. Claude never chooses reviewers: the
   repository's branch policy adds them to the PR.
10. **Deliver** — per run with code (the ticket run, or each part in turn):
    `factory` `delivery_files {runId}` (adds the change record; returns the changed files) → `ado` `repo_file_write`
    for each file, one at a time, with `content: "@ipayout:file"` — **never paste file contents**; the plugin inserts
    the exact reviewed file; if the guard blocks a write, stop and show its message (never paste the content instead)
    → `factory` `delivery_verify {runId}` (repeat for any pending). Then, as its `next` says:
    - `ado` `repo_pull_request_write` action `create` {repositoryId, project = the repository's project,
      sourceRefName `refs/heads/<branch>`, targetRefName = the default branch, `isDraft: true`, title `#<id> <title>`,
      description} — **no `workItems`, no reviewers** (the guard refuses `workItems`; the branch policy adds the
      reviewers). The create fails or times out → first `ado` `repo_pull_request` action `list` {repositoryId, project}:
      the plugin records a PR from this branch (its answer was lost) — never create a second one. Description: a link
      to the ticket in the board project
      (`https://dev.azure.com/<org>/<board project>/_workitems/edit/<id>`), changes, checks with exit codes, review,
      critic points, risks, run id, where the change record is, the ticket's other repositories (if any), and "The
      ticket stays in <PR column>; people move it on." When the research has ◐ assumed or ◆ deduced items, a section
      **Decided by Claude — please check** listing each `question → answer` (deduced ones first). Payout code →
      `labels: ["<sensitive.label, default payout-code>"]` (the plugin refuses the PR without it) and a "⚠ Touches
      payout code: <files>" section.
    - `ado` `wit_work_item_link_write` {action: "link_to_pull_request", workItemId, projectId: <board project id>,
      pullRequestProjectId: <the repository's project id>, repositoryId: <repository id>, pullRequestId} — the ids
      as `delivery_verify`'s `next` gives them. The ticket shows the PR in its Development section.
    - a part → `run_update {runId: <part>, to: "completed"}`; then the next part.
    **When every PR is open and linked:** `run_update {runId: <ticket run>, to: "updating_work_item"}`. Read the
    ticket again (`wit_work_item` get), then ONE `wit_work_item_write` update: State to the PR column's state —
    `[{"op":"test","path":"/fields/System.State","value":"<state as read>"},{"op":"add","path":"/fields/System.State","value":"<targets.<type>.review.state>"}]`
    (only from the incoming or work state; a person moved it further → keep that) — and tags `-claude-active
    +in-review` (the full list, `op: "replace"` — `add` cannot remove a tag); then a comment with the PR link(s) (`wit_work_item_comment_write`). No PR column
    known (`review` null) → ask the user once which column means "PR opened" (as in `/ipayout:start`). Board check as
    in step 5. Claude's work ends in the PR column; people move the ticket on.
    **Audit record to the ticket:** `factory` `audit_export` on the ticket run (it covers every part) → `ado`
    `wit_work_item_attachment_upload` with exactly its `upload.input` (content `"@ipayout:audit"` — the plugin
    inserts the record) → `wit_work_item_attachment_link` with the URL the plugin reports. `run_update to: completed`
    → show `factory` `run_get` report verbatim.
    Run blocked or cancelled at any step → also `audit_export` + attach, so the board shows what happened.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
