---
name: new
description: Create a new Azure Boards work item from the user's description of a change (asks the type and who it is assigned to, drafts title, description and acceptance criteria, the user approves once), then implement it with the normal /ipayout:ticket flow. Use for "create a ticket for X and fix it", "make a new task", "log a bug and fix it", "/ipayout:new <description>".
argument-hint: "<what should change>"
---

# /ipayout:new — new work item, then the ticket flow

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get`; none → `/ipayout:start` first. Always
pass `project` = session project. The request: `$ARGUMENTS` (empty → ask what should change).
Show "Signed in as <name> <email>" (from the session).

1. **Type** — `ado` `core_list_project_teams` → `wit_backlog` action `list` → the project's work item types, limited to
   `policy.new_ticket.work_item_types`; `wit_work_item` action `get_type` for each candidate (its fields decide where
   the text goes). AskUserQuestion "What kind of work item?" with the types, the best fit first "(Recommended)" from the
   wording (something broken → Bug; a small chore → Task; a feature → Issue / User Story / Product Backlog Item).
2. **Assignee** — AskUserQuestion "Assign it to …": **Me (<name>)** (Recommended) / **Unassigned** / **Someone else**
   (type a name or email in "Other"; resolve with `ado` `core_get_identity_ids`; several matches → ask again; the
   plugin needs the email, so prefer the email the user typed or a "Name <email>" seen on project items). If the
   session has no user yet, offer Unassigned instead of Me — the ticket flow assigns it to the user when work starts.
3. **Repository** — as `/ipayout:ticket` step 3 (repo tag or recommendation from the session repositories).
4. **Draft** — title (one line), description in the user's words, acceptance criteria (Definition of Ready: never
   invent them — unclear → AskUserQuestion), priority only if the user said so. Bug with
   `Microsoft.VSTS.TCM.ReproSteps` → `descriptionField` = that field. Type without
   `Microsoft.VSTS.Common.AcceptanceCriteria` → `acceptanceField: null` (criteria go into the description).
5. `factory` `ticket_draft` {...}. Show the preview (type, title, assignee, every field) and say that Claude Code will
   ask to confirm it.
6. `factory` `ticket_draft_approve` {draftId, title, workItemType exactly as in the preview} — Claude Code shows the
   draft as the plugin stored it; **Allow** = create, **Deny** → ask what to change (back to step 4) or cancel. Then
   `ado` `wit_work_item_write` with exactly the returned `call`, once. The plugin then reports the new id from Azure DevOps'
   answer (a blocked or failed create: show the message, stop — never retry or create it another way).
7. Assigned to the user or unassigned → continue with the `/ipayout:ticket <new id>` procedure from step 1 (the
   ticket's author is the user). Assigned to someone else → stop: "Created #<id> for <person>".

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
