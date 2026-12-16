---
name: runs
description: List ipayout runs, show a run's report and audit trail, resume an interrupted run safely, or cancel it.
argument-hint: "[run id] [resume|cancel|audit]"
---

# /ipayout:runs — inspect, resume or cancel

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get` (none → `/ipayout:start`; runs of other projects are only listed). Arguments: `$ARGUMENTS`.

- No run id → `factory` `run_list` (`active: true`, then the last 10 of all). Table: run · ticket · state ·
  updated · PR · problem.
- `<run id>` or `<run id> audit` → `run_get` (`audit` when asked). Show `report` verbatim, then the last
  20 audit events as `time · actor · event/tool · result`.
- `<run id> cancel` → confirm with the user, then `run_cancel`. If the ticket has `claude-active`, offer to
  remove it and post "🤖 run cancelled".
- `<run id> resume` → `run_get`, then continue the `/ipayout:ticket` procedure from the step that matches
  the state. Before any remote action, check it was not already done (avoid duplicates):
  - `pushing_branch` (delivery interrupted) → `delivery_files` returns only the files not yet committed; write
    them with `ado` `repo_file_write`, then `delivery_verify`.
  - `creating_pull_request` → first `ado` `repo_pull_request` list for the run branch; if a PR exists, do not
    create another (its id is recorded when you read it back with the create call's result).
  - `updating_work_item` → re-read the work item; only apply the updates that are missing.
  - review `blocked` (limit reached / needs human) → do not push. Show the findings and ask the user.
