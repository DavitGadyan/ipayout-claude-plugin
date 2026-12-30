---
name: admin
description: Admin guide for a company setting up ipayout - the plugin options (organization, tenant, ticket board project, PR and work column, work mode), check the sign-in, add an "In Review" state between the in-progress state and Done, make sure the team board has a column for every state Claude uses (else tickets disappear; /ipayout:board-setup adds them with one click), the merge setting that keeps tickets in the PR column, per-repository settings (.ipayout.json) and reviewer branch policies, an Azure Boards ticket template in the ipayout ticket format (with Code location), the Claude browser extension every user needs (Chrome/Edge policy, plan), and how the plugin is rolled out. Gives exact steps; it does not change the organization itself.
---

# /ipayout:admin — company setup checklist

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` and `${CLAUDE_PLUGIN_ROOT}/reference/COMPANY_SETUP.md`.

1. **Plugin options** (Plugins → ipayout → Configure; managed settings can preset them): **Azure DevOps
   organization**; **Microsoft Entra tenant** (optional — only if the sign-in picks the wrong company); **Ticket board
   project** (optional — the project whose board holds the tickets when the code lives in other projects; empty →
   each user picks it in `/ipayout:start`); **PR column** (optional — the column a ticket moves to when its pull
   requests are open; empty → a column named "PR", else each user is asked once); **Work column** (optional — the
   column a ticket moves to when its plan is approved; empty → "Doing", else the first in-progress column); **Work
   mode** (ask / deduce). Then `/ipayout:start` (proves the sign-in app and organization work).
2. **Review state** — `ado` `wit_work_item` action `get_type` for each eligible type. If no **Resolved**-category
   state: give the 4 clicks — Organization settings → Process → the project's process → "Create inherited
   process" (if it is Basic/Agile/Scrum/CMMI) → work item type → States → **New state "In Review"**, category
   **Resolved** → Process → Projects → change the project to the inherited process. Offer to re-check.
3. **Board columns** — a card is shown on the board only when its state has a column. Claude takes tickets only from
   the first column, moves them to the work column when the plan is approved and to the PR column when all pull
   requests of the ticket are open and linked — never further (e.g. Open → Development → a test/PR column; the later
   columns are people's work). Run the `/ipayout:board-setup` procedure: it reads the board (`ado`
   `work_board_columns` action `targets`), shows which state each stage uses, and adds a missing work or PR column
   with one click (existing columns never change). Manual fallback (no administrator rights, or the tool is
   missing): **Boards → Boards** → the team's board → **gear icon (Board settings)** → **Columns** → **+ Add column**
   **Doing** (state mapping: the start state, e.g. Development) → **+ Add column** **PR** (the review state, e.g. Code
   Review) → order Open → Doing → PR → Done → **Save**.
   **Merging:** tell the people who complete pull requests to untick **Complete associated work items after
   merging** in the merge dialog — otherwise Azure DevOps moves the ticket to the last column at once. The plugin
   cannot change that setting.
4. **Repositories** — for the repositories tickets name (`factory` `index_get`), check `.ipayout.json` on the default
   branch (`ado` `repo_file` action `get_content`, repositoryId + project). Missing → show the template and say it is
   committed by the team (normal PR), not by Claude:
   `{"paths":["src/"], "checks":[{"name":"tests","run":"<test command>","windows":"<cmd.exe variant, if different>","cwd":"."}],
   "sensitive":{"paths":["src/Payouts/"],"label":"payout-code"}, "maxFiles":400}`.
   **Reviewers:** Claude never adds reviewers — set them per repository with a branch policy on the default branch:
   Repos → Branches → … → Branch policies → **Automatically included reviewers** (the team's group).
   **Payout code:** `sensitive.paths` makes Claude always ask before planning and delivering such changes and label
   the PR; to make two approvals mandatory, add on the same branch policy: **Automatically included reviewers** → the
   payout group, **Required**, path filter `/src/Payouts/*` — and **Require a minimum number of reviewers: 2**. Azure
   DevOps enforces it.
   **Empty repository** (no default branch): Repos → **Initialize** (add a README), then add `.ipayout.json` and
   `CLAUDE.md` (template: `${CLAUDE_PLUGIN_ROOT}/templates/CLAUDE.md.template`) by a normal PR.
   **Process states:** if the board picks the wrong column (e.g. a test state instead of "Development"), set the
   plugin option **Work column** / **PR column** (step 1), or `states.active` / `states.review` in the company's
   `config.json` (a name, or `{"<type>": "<state>"}`).
5. **Ticket template** — tickets written in the browser should have the same format as the ones `/ipayout:new`
   writes (Goal, What should change, scope, Code location, notes, acceptance criteria; a Bug: steps to reproduce,
   expected, actual). Show `${CLAUDE_PLUGIN_ROOT}/templates/ticket-template.md` and the clicks: **Project settings** →
   **Team configuration** → **Templates** → the work item type (Issue / User Story / Product Backlog Item, Bug, Task)
   → **New template** → name "ipayout ticket" → **Add field**: Description (a Bug: Repro Steps) with the section
   skeleton (with **Code location**: `Project / Repository`, one line per repository), Acceptance Criteria with the
   two criteria lines → **Save**. People pick it with **New work item → (template)** or the template's link. A ticket
   with a Code location needs no repository question; well-formed tickets need fewer questions to the creator.
6. **Claude browser extension** — every user needs it: ipayout reads projects, repositories and the board in the
   user's own signed-in browser (Chrome, Edge or another Chromium browser). Give IT the checklist:
   - **Allow or force-install** the extension (id `fcoeoabgfenejglbffodgkkbkcdhcgfn`, Chrome Web Store) with the
     browser policy: Chrome and Edge **ExtensionInstallAllowlist** (allow) or **ExtensionInstallForcelist**
     (`fcoeoabgfenejglbffodgkkbkcdhcgfn;https://clients2.google.com/service/update2/crx`). Edge also needs
     extensions from other stores allowed (or the forcelist entry).
   - **Claude plan**: users sign in to Claude Code and the extension with a Claude Team or Enterprise account (Pro and
     Max work too) — not an API key, Bedrock, Google Cloud or Microsoft Foundry. On an Enterprise organization with
     Claude in Chrome turned off (HIPAA, zero data retention): Organization settings → **Claude in Chrome** → on, or
     users fall back to the Microsoft sign-in for reading.
   - Managed Claude Code settings must not block the `claude-in-chrome` MCP server (`deniedMcpServers`,
     `managed-mcp.json`). Optional: env `CLAUDE_CODE_ENABLE_CFC=1` in managed settings turns it on in every session.
   - Windows: Claude Code for Windows (not WSL).
   - Users then run `/ipayout:setup` once (it tests the extension and Azure DevOps in the browser).
7. **Roll-out** — explain: users install the plugin (or managed settings install it and preset the options), enter
   the organization once and sign in themselves each session. No credentials are distributed. Each user's
   repository index (`/ipayout:index`) lists only what that user can access; `/ipayout:start` refreshes it when it is
   older than 7 days (`index.max_age_days`).

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
