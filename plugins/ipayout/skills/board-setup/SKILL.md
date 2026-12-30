---
name: board-setup
description: Read the team's Azure Boards columns and add the missing ones Claude needs - the board i-payout uses is Open | Doing | PR | Done - so tickets never disappear when work starts or the PR opens. Shows which state each stage uses (the board decides; more columns and states are followed as they are), then adds only a missing Doing or PR column with one click. Existing columns are never changed. Use for "/ipayout:board-setup", "add board columns", "ticket disappeared from the board", "set up the board", "map the PR column".
argument-hint: "[team] [board]"
---

# /ipayout:board-setup — the board Claude needs

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` (**Tickets**). `factory` `session_get`; none → the `/ipayout:start` procedure in **called by a command** mode, then continue here with `$ARGUMENTS`.
Always pass `project` = session project. Needs Team or Project Administrator rights to save.

These steps use `ado` (Microsoft's sign-in, once per session): before the first `ado` call of the session →
`factory` `guidance` `ado-signin-wait`, then `ado` `core_whoami`. Any note `ipayout guidance …` → follow it exactly
(CONVENTIONS **Guidance**), then continue where you were.

1. **Team and board** — `$ARGUMENTS`, else `ado` `core_list_project_teams` → the default team ("<project> Team"; several
   and no default → AskUserQuestion) → `ado` `work_board_columns` action `list_boards` → the board of the eligible
   work item types (Issues, Stories or Backlog items; several → the one for the requirement level, no question).
2. **Now** — `work_board_columns` action `targets`: a short table `| Stage | State | Column |` per type — Claude
   takes tickets (incoming), plan approved (active), all PRs open and linked (review); the last column (done) only
   for information. `reviewCandidates` → ask the user once which column means "PR opened" (as in `/ipayout:start`
   step 6). Say: "Claude follows this board and stops at the PR column; people move tickets on. More columns and
   states are fine."
3. **Plan** — `work_board_columns` action `plan`. `problems` → show them and the manual steps (`/ipayout:admin`
   step 3), stop. No `changes` → "Every stage has a column — nothing to change", stop. Otherwise show before → after
   in one line each, and any `skipped` column with its reason.
4. **Save** — `ado` `work_board_columns_write` {project, team, board, hash} — Claude Code shows the before/after and
   the user clicks **Allow** (every work mode). The tool reads the board again first and writes nothing when it
   changed (→ plan again); it keeps every existing column and verifies the result.
5. **Result** — saved and verified → show the new columns; then `wit_query` the tickets in the active and review
   states (top 20) → `wit_work_item` `get_batch` `System.BoardColumn` — they are visible again. Not verified → show
   the difference. Refused (no Team/Project Administrator rights) → show Azure DevOps' message and the manual steps:
   **Boards → Boards** → the team's board → **gear icon** → **Columns** → **+ Add column** **Doing** (state
   mapping: the active state) and **PR** (the review state) before **Done** → **Save**.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
