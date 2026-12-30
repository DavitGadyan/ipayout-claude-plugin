---
name: new
description: Create a new Azure Boards work item from the user's description of a change, always in the ipayout ticket format (Goal, What should change, scope, Code location, notes, acceptance criteria; a Bug with steps to reproduce, expected and actual) - asks the type, who it is assigned to, where the code lives (never guessed) and only critical missing values, writes the rest itself, the user approves the whole draft once, then implement it with the normal /ipayout:ticket flow. Use for "create a ticket for X and fix it", "make a new task", "log a bug and fix it", "/ipayout:new <description>".
argument-hint: "<what should change>"
---

# /ipayout:new — new work item, then the ticket flow

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. `factory` `session_get`; none → the `/ipayout:start` procedure in **called by a command** mode, then continue here with `$ARGUMENTS`. Always
pass `project` = session (board) project to `wit_*` calls; the code may live in any project of the repository index.
The request: `$ARGUMENTS` (empty → ask what should change).
Show "Signed in as <name> <email>" (from the session).

These steps use `ado` (Microsoft's sign-in, once per session): before the first `ado` call of the session →
`factory` `guidance` `ado-signin-wait`, then `ado` `core_whoami`. Any note `ipayout guidance …` → follow it exactly
(CONVENTIONS **Guidance**), then continue where you were.

1. **Type** — `ado` `core_list_project_teams` → `wit_backlog` action `list` → the project's work item types, limited to
   `policy.new_ticket.work_item_types`; `wit_work_item` action `get_type` for each candidate (its fields decide where
   the text goes). AskUserQuestion "What kind of work item?" with the types, the best fit first "(Recommended)" from the
   wording (something broken → Bug; a small chore → Task; a feature → Issue / User Story / Product Backlog Item).
2. **Assignee** — AskUserQuestion "Assign it to …": **Me (<name>)** (Recommended) / **Unassigned** / **Someone else**
   (type a name or email in "Other"; resolve with `ado` `core_get_identity_ids`; several matches → ask again; the
   plugin needs the email, so prefer the email the user typed or a "Name <email>" seen on project items). If the
   session has no user yet, offer Unassigned instead of Me — the ticket flow assigns it to the user when work starts.
3. **Code location** — where the code to change lives: 1–5 repositories `{project, repository}` from the repository
   index (`factory` `index_get`, filtered by the user's words; empty or stale → `/ipayout:index` first). The user
   named the repository and the index has exactly one match → use it. Otherwise it is a critical question — never
   guess: AskUserQuestion "Where is the code to change?" (multiSelect) with the matching index repositories as
   options (`Project / Repository — about`; "Other" to type). Read code of a chosen repository with `ado` `repo_file`
   (repositoryId, project).
4. **Draft in the ticket format** (CONVENTIONS **Ticket format** — the plugin writes the sections, Claude fills the
   parts): `title` "<verb> <what> <where>" (≤ 120); `goal` (why, for whom); `change` (what should be different
   afterwards — a Bug: the expected behaviour); `current` (how it works now — a Bug: the actual behaviour, required);
   `steps` (a Bug: steps to reproduce, required); `inScope` / `outOfScope` when the user said so; `notes` (where:
   screen, API, file — a quick look at the repository helps; never customer data); `codeLocation` (step 3; the
   plugin writes the **Code location** section, one `Project / Repository` line each); `acceptanceCriteria` 1–10
   checkable lines ("Given … when … then …" or an exact value or message); priority only if the user said so.
   Take everything from the user's words and the code, and **fill the parts yourself** — write checkable acceptance
   criteria from what the user said, a sensible scope, the notes. **Ask only what is critical** (CONVENTIONS
   **Asking**) — the user approves the whole draft: the goal or the change itself is unclear, or exact money, fee,
   limit, rounding, security or data values are missing — then ONE AskUserQuestion (≤ 3 questions; work mode
   **deduce**: ≤ 2, and only when no reasonable value can be deduced) with concrete proposals, the best first
   "(Recommended)". Everything else the user checks in the draft (one click; Deny → change it).
   Bug with `Microsoft.VSTS.TCM.ReproSteps` → `descriptionField` = that field. Type without
   `Microsoft.VSTS.Common.AcceptanceCriteria` → `acceptanceField: null` (the criteria go into the description).
5. `factory` `ticket_draft` {..., codeLocation: [{project, repository}]} (a refused draft, e.g. a vague criterion or
   a repository not in the index → ask the user, then draft again). Show the preview exactly as returned — title,
   type, assignee, then each section — and say that Claude Code will ask to confirm it.
6. `factory` `ticket_draft_approve` {draftId, title, workItemType exactly as in the preview} — Claude Code shows the
   draft as the plugin stored it; **Allow** = create, **Deny** → ask what to change (back to step 4) or cancel. Then
   `ado` `wit_work_item_write` with exactly the returned `call`, once. The plugin then reports the new id from Azure DevOps'
   answer (a blocked or failed create: show the message, stop — never retry or create it another way).
7. Assigned to the user or unassigned → continue with the `/ipayout:ticket <new id>` procedure from step 1 (the
   ticket's author is the user; a new item usually starts in the board's first column). Assigned to someone else →
   stop: "Created #<id> for <person>".

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
