---
name: admin
description: Admin guide for a company setting up ipayout - check the company sign-in app, add an "In Review" state between the in-progress state and Done, per-repository settings (.ipayout.json) and how the plugin is rolled out. Gives exact steps; it does not change the organization itself.
---

# /ipayout:admin — company setup checklist

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` and `${CLAUDE_PLUGIN_ROOT}/../../docs/COMPANY_SETUP.md` (if present).

1. `/ipayout:start` (proves the sign-in app and organization work).
2. **Review state** — `ado` `wit_work_item` action `get_type` for each eligible type. If no **Resolved**-category
   state: give the 4 clicks — Organization settings → Process → the project's process → "Create inherited
   process" (if it is Basic/Agile/Scrum/CMMI) → work item type → States → **New state "In Review"**, category
   **Resolved** → Process → Projects → change the project to the inherited process. Offer to re-check.
3. **Repositories** — for each session repository, check `.ipayout.json` on the default branch (`ado` `repo_file`
   action `get_content`). Missing → show the template: `{"checks":[{"name":"tests","run":"<test command>","cwd":"."}],
   "reviewers":["<lead email>"]}` and say it is committed by the team (normal PR), not by Claude.
4. **Roll-out** — explain: users install the plugin (or managed settings install it), enter the organization and
   the sign-in app id once, and sign in themselves each session. No credentials are distributed.
