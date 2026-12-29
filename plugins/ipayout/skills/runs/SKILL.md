---
name: runs
description: List ipayout runs, show a run's report and audit trail, resume an interrupted run safely, cancel it (releasing the ticket), lift a review block after the user decides, or clean up old local workspaces.
argument-hint: "[run id] [resume|cancel|unblock|audit] | cleanup"
---

# /ipayout:runs — inspect, resume or cancel

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get` (none → `/ipayout:start`; runs of other projects are only listed). Arguments: `$ARGUMENTS`.

- No run id → `factory` `run_list` (`active: true`, then the last 10 of all). Table: run · ticket · state ·
  updated · PR · problem.
- `<run id>` or `<run id> audit` → `run_get` (`audit` when asked). Show `report` verbatim, then the last
  20 audit events as `time · actor · event/tool · result`.
- `<run id> cancel` → confirm with the user, then `run_cancel`, then do its `release` steps right away (within 15
  minutes): remove `claude-active`, give the ticket back if the run had assigned it, post the comment, and attach the
  audit record (`audit_export` → attachment upload → link). The branch stays for inspection.
- `<run id> unblock` → only for a run blocked by its review (limit reached / needs human review): show the
  findings, ask the user what to do; continue → `run_unblock` {reason in the user's words} (Claude Code asks them to
  confirm) → fix → `run_checks` → reviewer again. Otherwise cancel.
- `cleanup` → `runs_cleanup` (default: workspaces of finished runs older than 14 days); show what was removed.
- `<run id> resume` → `run_get`, then continue the `/ipayout:ticket` procedure from the step that matches
  the state. Before any remote action, check it was not already done (avoid duplicates):
  - `pushing_branch` (delivery interrupted) → `delivery_files` returns only the files not yet committed; write
    them with `ado` `repo_file_write`, then `delivery_verify`.
  - `creating_pull_request` → first `ado` `repo_pull_request` list for the run branch; if a PR exists, do not
    create another (its id is recorded when you read it back with the create call's result).
  - `updating_work_item` → re-read the work item; only apply the updates that are missing.
  - `blocked` → continue only where it stopped (an outside problem: permission, Azure DevOps error) with
    `run_update to: <that state>`; a review block → `<run id> unblock` above. Never skip ahead.
  - waiting for the author (`needs-info`) → CONVENTIONS **Questions to the ticket author** → Resume: read the new
    comments, show them, use them as clarifications, remove `needs-info`. No answer yet → say so and stop.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
