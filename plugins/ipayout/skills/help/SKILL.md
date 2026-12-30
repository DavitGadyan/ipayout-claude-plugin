---
name: help
description: Advice on what to do next with ipayout - looks at where the user is (not set up, no project selected, an unfinished or blocked run, tickets waiting) and recommends the next step as a one-click choice, with a short table of every command and when to use it. Use for "/ipayout:help", "what now", "what should I do next", "which command", "how do I …", "what does /ipayout:x do".
argument-hint: "[question]"
---

# /ipayout:help — what to do next

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md`. Question, if any: `$ARGUMENTS` — answer it first in two or three
plain sentences (from the table below and CONVENTIONS), then continue.

1. **Where is the user?** `factory` `status` (no factory tools → Node.js missing or Claude not restarted: offer to
   fix it now — the `/ipayout:setup` procedure, step 1), `factory` `session_get`, `factory` `run_list` (active). No
   Azure DevOps calls needed.
2. **Recommend the next step** — the first that applies:
   - not ready (`status.ready` false) → set it up now: the `/ipayout:setup` procedure in **called by a command** mode
     (Claude installs after one question and asks only what it cannot find — e.g. the organization);
   - no `mcp__claude-in-chrome__*` tools (the browser extension that reads Azure DevOps is not connected) and
     `status.browser.environment.supported` is not `false` → `/ipayout:setup` (where it cannot work — WSL, API key,
     cloud provider — never recommend it for the browser: ipayout uses the Microsoft sign-in there);
   - no project selected → `/ipayout:start`;
   - the repository index is empty or old (`status.repositoryIndex.stale`) → `/ipayout:index`;
   - an unfinished run → continue it (`/ipayout:runs <id> resume`) or cancel it;
   - a run blocked by its review → `/ipayout:runs <id> unblock` (the user decides);
   - a run waiting for the ticket creator → `/ipayout:runs <id> resume` (reads their answer, if any);
   - otherwise → pick a ticket (the **ticket picker**, CONVENTIONS).
3. **Commands** — one compact table:

   | Command | What it does | When |
   |---|---|---|
   | `/ipayout:setup` | Installs and checks everything — Node.js, Git, the Claude browser extension (Chrome/Edge), the Microsoft sign-in | First time, or when something fails |
   | `/ipayout:start` | Reads Azure DevOps in your signed-in browser, picks the board project, updates the repository index, offers tickets | Start of every session |
   | `/ipayout:index` | Lists every project and repository you can access, one line each about what it holds | When a repository is missing |
   | `/ipayout:board` | Tickets Claude can take, tickets in progress, PRs, stale claims | To see the whole picture |
   | `/ipayout:ticket [id]` | One ticket from the first column → plan → code → checks → review → a draft PR per repository | To work on a ticket |
   | `/ipayout:new <change>` | Creates a work item from your words, then implements it | When there is no ticket yet |
   | `/ipayout:pr-fix <repo> <pr>` | Acts on review comments and failed builds | After reviewers commented or a build failed |
   | `/ipayout:triage` | Suggests and sets the right state of every open item | When the board looks wrong |
   | `/ipayout:board-setup` | Reads the board, adds a missing work or PR column (one click) | A ticket disappeared from the board |
   | `/ipayout:runs` | Shows, resumes, cancels or unblocks runs; cleanup | After an interruption |
   | `/ipayout:mode [ask\|deduce]` | ask = Claude answers what the code shows and asks the rest (to the ticket creator), one click each for plan and delivery; deduce = at most 2 questions, approvals automatic; the repository is never guessed | To get fewer questions, or to approve again yourself |
   | `/ipayout:history` | Every delivered request, by requester, from Azure Repos | To see who changed what |
   | `/ipayout:admin` | Company setup checklist | Admins, once |
   | `/ipayout:help` | This advice | Any time |

4. **AskUserQuestion** "What would you like to do?" — up to 4 options fitted to step 2, the recommended one first with
   "(Recommended)", each a short label and one line of what happens (e.g. "Pick a ticket (Recommended) — Claude shows
   your best tickets", "Create a new ticket", "Show the board", "Fix board statuses"). The choice runs that command
   at once; "Other" lets the user ask anything.
