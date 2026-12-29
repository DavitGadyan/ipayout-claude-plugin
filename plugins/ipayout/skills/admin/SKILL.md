---
name: admin
description: Admin guide for a company setting up ipayout - check the sign-in, add an "In Review" state between the in-progress state and Done, make sure the team board has a column for every state Claude uses (else tickets disappear; /ipayout:board-setup adds them with one click), per-repository settings (.ipayout.json), an Azure Boards ticket template in the ipayout ticket format, and how the plugin is rolled out. Gives exact steps; it does not change the organization itself.
---

# /ipayout:admin — company setup checklist

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` and `${CLAUDE_PLUGIN_ROOT}/../../docs/COMPANY_SETUP.md` (if present).

1. `/ipayout:start` (proves the sign-in app and organization work).
2. **Review state** — `ado` `wit_work_item` action `get_type` for each eligible type. If no **Resolved**-category
   state: give the 4 clicks — Organization settings → Process → the project's process → "Create inherited
   process" (if it is Basic/Agile/Scrum/CMMI) → work item type → States → **New state "In Review"**, category
   **Resolved** → Process → Projects → change the project to the inherited process. Offer to re-check.
3. **Board columns** — a card is shown on the board only when its state has a column; i-payout's board is
   **Open | Doing | PR | Done**. Run the `/ipayout:board-setup` procedure: it reads the board (`ado`
   `work_board_columns` action `targets`), shows which state each stage uses, and adds a missing **Doing** or **PR**
   column with one click (existing columns never change). Manual fallback (no administrator rights, or the tool is
   missing): **Boards → Boards** → the team's board → **gear icon (Board settings)** → **Columns** → **+ Add column**
   **Doing** (state mapping: the start state, e.g. Development) → **+ Add column** **PR** (the review state, e.g. Code
   Review) → order Open → Doing → PR → Done → **Save**.
4. **Repositories** — for each session repository, check `.ipayout.json` on the default branch (`ado` `repo_file`
   action `get_content`). Missing → show the template and say it is committed by the team (normal PR), not by Claude:
   `{"paths":["src/"], "checks":[{"name":"tests","run":"<test command>","windows":"<cmd.exe variant, if different>","cwd":"."}],
   "reviewers":["<lead email>"], "sensitive":{"paths":["src/Payouts/"],"reviewers":["<payout lead email>"],"label":"payout-code"},
   "maxFiles":400}`. **Payout code:** `sensitive.paths` makes Claude always ask before planning and delivering such
   changes and label the PR; to make two approvals mandatory, add a branch policy on the default branch:
   Repos → Branches → … → Branch policies → **Automatically included reviewers** → the payout group, **Required**,
   path filter `/src/Payouts/*` — and **Require a minimum number of reviewers: 2**. Azure DevOps enforces it.
   **Empty repository** (no default branch): Repos → **Initialize** (add a README), then add `.ipayout.json` and
   `CLAUDE.md` (template: `${CLAUDE_PLUGIN_ROOT}/templates/CLAUDE.md.template`) by a normal PR.
   **Process states:** if the category rule picks the wrong state (e.g. "DEV Testing" instead of "Development"), set
   `states.active` / `states.review` in the company's `config.json` (a name, or `{"<type>": "<state>"}`).
5. **Ticket template** — tickets written in the browser should have the same format as the ones `/ipayout:new`
   writes (Goal, What should change, scope, notes, acceptance criteria; a Bug: steps to reproduce, expected, actual).
   Show `${CLAUDE_PLUGIN_ROOT}/templates/ticket-template.md` and the clicks: **Project settings** → **Team
   configuration** → **Templates** → the work item type (Issue / User Story / Product Backlog Item, Bug, Task) →
   **New template** → name "ipayout ticket" → **Add field**: Description (a Bug: Repro Steps) with the section
   skeleton, Acceptance Criteria with the two criteria lines, Tags `repo:` → **Save**. People pick it with **New work
   item → (template)** or the template's link. Well-formed tickets need fewer questions to the author.
6. **Roll-out** — explain: users install the plugin (or managed settings install it), enter the organization once and
   sign in themselves each session. No credentials are distributed.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
