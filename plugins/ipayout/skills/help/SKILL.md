---
name: help
description: Advice on what to do next with ipayout - looks at where the user is (not set up, no project selected, an unfinished or blocked run, tickets waiting) and recommends the next step as a one-click choice, with a short table of every command and when to use it. Use for "/ipayout:help", "what now", "what should I do next", "which command", "how do I …", "what does /ipayout:x do".
argument-hint: "[question]"
---

# /ipayout:help — what to do next

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. Question, if any: `$ARGUMENTS` — answer it first in two or three
plain sentences (from the table below and CONVENTIONS), then continue.

1. **Where is the user?** `factory` `status` (no factory tools → Node.js missing or Claude not restarted:
   recommend `/ipayout:setup`), `factory` `session_get`, `factory` `run_list` (active). No Azure DevOps calls needed.
2. **Recommend the next step** — the first that applies:
   - not ready (`status.ready` false) → `/ipayout:setup`;
   - no project selected → `/ipayout:start`;
   - an unfinished run → continue it (`/ipayout:runs <id> resume`) or cancel it;
   - a run blocked by its review → `/ipayout:runs <id> unblock` (the user decides);
   - a run waiting for the ticket author → `/ipayout:runs <id> resume` (reads their answer, if any);
   - otherwise → pick a ticket (the **ticket picker**, CONVENTIONS).
3. **Commands** — one compact table:

   | Command | What it does | When |
   |---|---|---|
   | `/ipayout:setup` | Installs and checks everything; Microsoft sign-in test | First time, or when something fails |
   | `/ipayout:start` | Signs in, picks the project, offers tickets | Start of every session |
   | `/ipayout:board` | Your tickets, unassigned ones, PRs, stale claims | To see the whole picture |
   | `/ipayout:ticket [id]` | One ticket → plan → code → checks → review → draft PR | To work on a ticket |
   | `/ipayout:new <change>` | Creates a work item from your words, then implements it | When there is no ticket yet |
   | `/ipayout:pr-fix <repo> <pr>` | Acts on review comments and failed builds | After reviewers commented or a build failed |
   | `/ipayout:triage` | Suggests and sets the right state of every open item | When the board looks wrong |
   | `/ipayout:board-setup` | Reads the board, adds a missing Doing or PR column (one click) | A ticket disappeared from the board |
   | `/ipayout:runs` | Shows, resumes, cancels or unblocks runs; cleanup | After an interruption |
   | `/ipayout:mode [ask\|deduce]` | ask = only critical questions + one click each for plan and delivery; deduce = fully automatic, at most 2 questions | To get fewer questions, or to approve again yourself |
   | `/ipayout:history` | Every delivered request, by requester, from Azure Repos | To see who changed what |
   | `/ipayout:admin` | Company setup checklist | Admins, once |
   | `/ipayout:help` | This advice | Any time |

4. **AskUserQuestion** "What would you like to do?" — up to 4 options fitted to step 2, the recommended one first with
   "(Recommended)", each a short label and one line of what happens (e.g. "Pick a ticket (Recommended) — Claude shows
   your best tickets", "Create a new ticket", "Show the board", "Fix board statuses"). The choice runs that command
   at once; "Other" lets the user ask anything.
