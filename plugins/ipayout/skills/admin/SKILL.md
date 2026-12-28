---
name: admin
description: Admin guide for a company setting up ipayout - check the sign-in, add an "In Review" state between the in-progress state and Done, make sure the team board has a column for every state Claude uses (else tickets disappear from the board, e.g. a board with only Open and Done), per-repository settings (.ipayout.json) and how the plugin is rolled out. Gives exact steps; it does not change the organization itself.
---

# /ipayout:admin — company setup checklist

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` and `${CLAUDE_PLUGIN_ROOT}/../../docs/COMPANY_SETUP.md` (if present).

1. `/ipayout:start` (proves the sign-in app and organization work).
2. **Review state** — `ado` `wit_work_item` action `get_type` for each eligible type. If no **Resolved**-category
   state: give the 4 clicks — Organization settings → Process → the project's process → "Create inherited
   process" (if it is Basic/Agile/Scrum/CMMI) → work item type → States → **New state "In Review"**, category
   **Resolved** → Process → Projects → change the project to the inherited process. Offer to re-check.
3. **Board columns** — a card is shown on the board only when its state has a column. A board with just
   **Open** and **Done** hides every ticket the moment Claude moves it to the in-progress state (and again in
   review). For each eligible type take, from `get_type`, the first **InProgress**-category state and the first
   **Resolved**-category state (if any), then check the team board: `ado` `wit_query` wiql
   `SELECT [System.Id], [System.State], [System.BoardColumn] FROM WorkItems WHERE [System.TeamProject] = @project
   AND [System.State] IN ('<in-progress state>', '<resolved state>')` (top 20) → `wit_work_item` `get_batch` with
   those fields. An item whose `System.BoardColumn` is empty, or still a Proposed column such as "Open", means the
   state has no column. Give the exact clicks: **Boards → Boards** → the team's board → **gear icon (Board
   settings)** → **Columns** → **+ Add column** → name **In Progress** → under *State mapping* choose
   **<in-progress state>** for each work item type → (if there is a Resolved state) **+ Add column** → **In Review**
   → map **<resolved state>** → drag the columns into the order Open → In Progress → In Review → Done → **Save**.
   Cards in those states show up again at once. Offer to re-check. (The plugin cannot change board settings itself:
   Microsoft's Azure DevOps MCP server has no tool for it.)
4. **Repositories** — for each session repository, check `.ipayout.json` on the default branch (`ado` `repo_file`
   action `get_content`). Missing → show the template: `{"checks":[{"name":"tests","run":"<test command>","cwd":"."}],
   "reviewers":["<lead email>"]}` and say it is committed by the team (normal PR), not by Claude.
5. **Roll-out** — explain: users install the plugin (or managed settings install it), enter the organization once and
   sign in themselves each session. No credentials are distributed.
