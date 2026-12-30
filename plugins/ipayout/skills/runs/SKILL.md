---
name: runs
description: List ipayout runs, show a run's report and audit trail, resume an interrupted run safely (also a ticket with several repositories and its parts), cancel it (releasing the ticket), lift a review block after the user decides, or clean up old local workspaces.
argument-hint: "[run id] [resume|cancel|unblock|audit] | cleanup"
---

# /ipayout:runs — inspect, resume or cancel

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get`; none → the `/ipayout:start` procedure in **called by a command** mode, then continue here with `$ARGUMENTS` (runs of other projects are only listed). Arguments: `$ARGUMENTS`.
A ticket with several repositories has one **ticket run** (`wi<id>-…`) and one **part** run per repository
(`wi<id>-p<n>-…`). The ticket run owns the ticket, the approvals and the audit record.

- No run id → `factory` `run_list` (`active: true`, then the last 10 of all). Table: run · ticket · state ·
  updated · PR · problem.
- `<run id>` or `<run id> audit` → `run_get` (`audit` when asked). Show `report` verbatim (a ticket run lists each
  part with its repository, state and PR), then the last 20 audit events as `time · actor · event/tool · result`.
- `<run id> cancel` → confirm with the user, then `run_cancel` on the ticket run (it cancels its parts too), then do
  its `release` steps right away (within 15 minutes): remove `claude-active`, give the ticket back if the run had
  assigned it, post the comment, and attach the audit record (`audit_export` on the ticket run → attachment upload →
  link). The branches stay for inspection.
- `<run id> unblock` → only for a run blocked by its review (limit reached / needs human review): show the
  findings, ask the user what to do; continue → `run_unblock` {reason in the user's words} (Claude Code asks them to
  confirm) → fix → `run_checks` → reviewer again. Otherwise cancel.
- `cleanup` → `runs_cleanup` (default: workspaces of finished runs older than 14 days); show what was removed.
- `<run id> resume` → `run_get`, then continue the `/ipayout:ticket` procedure from the step that matches
  the state. Before any remote action, check it was not already done (avoid duplicates):
  - `awaiting_parts` (several repositories) → `run_list` → its parts (`wi<id>-p<n>-…`); continue each part from its
    own state (`/ipayout:ticket` steps 6–10 with the part's runId). Every part `awaiting_delivery_approval` → the
    delivery critique and approval on the ticket run (step 9). Every part `completed` with a linked PR →
    `run_update {runId: <ticket run>, to: "updating_work_item"}` (step 10).
  - `pushing_branch` (delivery interrupted) → `delivery_files` returns only the files not yet committed; write
    them with `ado` `repo_file_write`, then `delivery_verify`.
  - `creating_pull_request` → first `ado` `repo_pull_request` list (repositoryId, project) for the run branch; if a
    PR exists, do not create another (its id is recorded when you read it back with the create call's result). PR
    recorded but "NOT linked" → `wit_work_item_link_write` `link_to_pull_request` as `delivery_verify`'s `next` says.
  - `updating_work_item` → re-read the ticket; only apply the updates that are missing (the move to the PR column
    only from the first or the work column).
  - `blocked` → continue only where it stopped (an outside problem: permission, Azure DevOps error) with
    `run_update to: <that state>`; a review block → `<run id> unblock` above. Never skip ahead.
  - waiting for the ticket creator (`needs-info`) → CONVENTIONS **Questions to the ticket creator** → Resume: read the
    new comments and the ticket again (the plugin reads a Code location added meanwhile), show them, use them as
    clarifications, repositories they named → `run_update repos` (`source: "ticket"` for Code location lines,
    `source: "person", by: "<creator>"` otherwise), remove `needs-info` (System.Tags with `op: "replace"` and the full remaining list). No answer yet → say so and stop.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
