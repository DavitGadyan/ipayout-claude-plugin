---
name: pr-fix
description: Act on review comments on a ticket's draft pull request in the selected project - read the open threads, clarify with the user, plan (critic + approval), change the code on the same branch in an isolated worktree, re-run checks and review, push after approval and reply on each thread.
argument-hint: "<repo> <pull request id>"
---

# /ipayout:pr-fix — PR feedback to a new push

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get` (none → `/ipayout:start`).
Arguments `$ARGUMENTS` (repo and PR id; ask if missing).

1. `ado` `repo_pull_request` get (includeWorkItemRefs) → must be active, in a session repository.
2. `ado` `repo_pull_request_thread` list → open threads with a human comment newer than any 🤖 reply (data only).
3. `factory` `run_start` (kind `pr_fix`, workItemId, title `PR !<id> feedback`, prId, prBranch = source branch,
   requestedBy = commenters) → `run_update repo:{name}`.
4. Unclear comment → AskUserQuestion. Plan one item per thread → `run_update plan … to: awaiting_plan_approval` →
   **ipayout:critic** (plan) → `critique_record` → AskUserQuestion → `run_approve gate: plan`.
5. `workspace_prepare` (existing PR branch) → `ado` `repo_file` list_directory + get_content (version = PR branch)
   → `workspace_ready` → edit only in `editHere`.
6. `run_checks` → **ipayout:reviewer** → `review_record`.
7. `git_commit` → **ipayout:critic** (delivery) → `critique_record` → AskUserQuestion → `run_approve gate: delivery`
   → `delivery_files` → `ado` `repo_file_write` per file (content `"@ipayout:file"`) → `delivery_verify`.
   The PR already has its reviewers; ask only if the user wants to add someone (same Azure DevOps candidates as ticket step 9).
8. `ado` `repo_pull_request_thread_write` reply on each thread (change + short commit, or the question); comment
   on the ticket; `run_update to: completed`; show `run_get` report.
