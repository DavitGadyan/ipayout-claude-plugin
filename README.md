# ipayout — AI Software Factory for Azure DevOps (Claude plugin)

**Pick a ticket on your Azure Board, and Claude turns it into a tested, independently reviewed draft pull request —
you approve the plan and the delivery, and a human always merges.**

A plugin for the **Code tab of Claude Desktop** (also Claude Code CLI and VS Code). It works with any company's Azure
DevOps: nothing about an organization, project, user or credential is built in.

## What matters most
- **One ticket → one reviewed draft PR.** Claude reads the ticket, asks you about anything unclear, plans, codes,
  runs the checks and opens a draft PR linked to the ticket; the ticket moves to *in progress* and *In Review*.
- **Your own Microsoft sign-in, per session.** Everything in Azure DevOps goes through Microsoft's Azure DevOps MCP
  server as *you*. No tokens, no PATs, no git credentials, no app registration; the sign-in ends with the session.
- **Strict access.** You pick a project you can access; every step is limited to it, your repositories, the folders
  the repo allows and the ticket you approved. Create, delete, vote and merge are blocked by code.
- **Few questions.** A **clarifier** agent reads the ticket, finds the repository and the code it is about, and
  answers the open questions itself — from evidence, or for minor points by a decision listed as an assumption in the
  plan you approve. You are asked only critical questions that stay unclear (money, security, compliance, data, the
  wrong repository) — at most 3, usually none — each with "Ask the ticket author" (an @mention — Azure DevOps emails them).
- **Tickets in one format.** `/ipayout:new` always writes Goal, What should change, scope, notes and checkable
  acceptance criteria (a Bug: steps to reproduce, expected, actual). How to write such a ticket yourself, and an
  Azure Boards template for it: the guide, section "Write a good ticket", and `plugins/ipayout/templates/ticket-template.md`.
- **You decide twice.** You approve the plan and the delivery, one click each. A **critic** agent challenges both;
  an independent **reviewer** agent checks the real code.
- **Nothing claimed that didn't happen.** Ticket states, commits and the PR are recorded from Azure DevOps's own
  answers.
- **Everyone sees who changed what.** Each PR carries a change record with a full timeline, each ticket gets its run's
  audit record, and `/ipayout:history` reads everyone's records from Azure Repos.
- **One click per approval, enforced.** Plan and delivery are approved in Claude Code's own prompt (built from the
  stored plan, not Claude's words). Payout code always needs your explicit approval and gets a `payout-code` label.
- **Built for teams.** A ticket is claimed the moment someone picks it; open PRs touching the same files are flagged;
  failed PR builds are read by `/ipayout:pr-fix`.

Spec compliance, item by item: [docs/SPEC_COMPLIANCE.md](docs/SPEC_COMPLIANCE.md).

Process map: open [docs/ipayout-phase1-architecture.html](docs/ipayout-phase1-architecture.html) in a browser.

## Install (each user, ~10 minutes — Windows, macOS or Linux)
Works in the Claude desktop app (Windows, macOS), Claude Code in a terminal and VS Code (all three systems).
1. Install **Node.js 20+** and **Git** (or let `/ipayout:setup` do it) — Windows:
   `winget install --id OpenJS.NodeJS.LTS --exact --source winget` and `winget install --id Git.Git --exact --source winget`;
   macOS: `brew install node git`; Linux: your package manager (see the guide). Then **restart Claude completely**.
2. Desktop app: **Code** tab → **+** → **Plugins** → **Add marketplace** → **`DavitGadyan/ipayout-claude-plugin`**
   → install **ipayout**. Terminal/VS Code: `/plugin marketplace add DavitGadyan/ipayout-claude-plugin`, then
   `/plugin install ipayout@ipayout-tools`. Enter your **Azure DevOps organization** (the part after
   `dev.azure.com/`) and restart Claude.
3. **`/ipayout:setup`** — checks and fixes everything (Node.js, Git, Microsoft's Azure DevOps MCP server, the
   organization, your Microsoft sign-in) and ends with **Ready** or the one thing to do next.
4. Every session: **`/ipayout:start`** → sign in with your work account → pick your project →
   **`/ipayout:board`**, then **`/ipayout:ticket`** (or just say *"implement the next ticket"*).

Step-by-step guide with troubleshooting: **[docs/INSTALL.md](docs/INSTALL.md)** — or download
**[docs/ipayout-guide.html](docs/ipayout-guide.html)** and open it in a browser (table of contents, Windows / macOS /
Linux tabs, copy buttons, printable).

## For the company admin (once)
- The Azure DevOps organization must be connected to Microsoft Entra ID (company orgs normally are).
- In each product repository add `.ipayout.json` — which folders tickets may change and the check commands
  (PR reviewers: from the file's `reviewers`, the ticket's author and people who recently changed the same code —
  shown in the delivery prompt, Deny to change them):
  ```json
  { "paths": ["src/"], "checks": [{ "name": "tests", "run": "npm ci && npm test", "cwd": "." }] }
  ```
- Recommended: an **In Review** state between *Doing* and *Done* — `/ipayout:admin` walks you through it.
- Optional: install for everyone with Claude managed settings. Step by step: [docs/COMPANY_SETUP.md](docs/COMPANY_SETUP.md).

## Commands
| Command | What it does |
|---|---|
| `/ipayout:start` | Microsoft sign-in, pick a project you can access, then pick a ticket from a dropdown |
| `/ipayout:board` | Your tickets, unassigned ones (also off-board and Tasks), work in progress, answered questions, draft PRs |
| `/ipayout:ticket [id]` | One ticket → approved plan → tested, reviewed draft PR (no id: a dropdown, recommended ticket first) |
| `/ipayout:new <change>` | Create a work item in the ticket format (Claude writes it, asks only critical values, one-click approval), then implement it |
| `/ipayout:triage` | Suggest the right state for every open work item; you approve; Claude sets them |
| `/ipayout:board-setup` | Reads the team board and adds a missing **Doing** or **PR** column (one click; existing columns never change) |
| `/ipayout:pr-fix <repo> <pr>` | Act on PR review comments and failed builds |
| `/ipayout:mode [ask\|deduce]` | How much Claude asks: *ask* (default) or *deduce* (fully automatic, ≤ 2 questions) |
| `/ipayout:runs` · `/ipayout:history` | Run audit trail, resume/cancel · every request by requester |
| `/ipayout:setup` · `/ipayout:admin` | Install and check everything · company setup checklist |
| `/ipayout:help` | Not sure what to do next? It looks at where you are and recommends the next step |

Every command ends with the natural next step (a dropdown when you choose) and a pointer to `/ipayout:help`.

## Good to know
- Changes are delivered by creating or updating **text files**; deleting, renaming or binary files are left to a person.
- **Work mode** (`/ipayout:mode`, each user's choice): *ask* (default) = only critical questions (≤ 3), one click
  before coding and one before delivery, in Claude Code's own prompt; *deduce* = fully automatic: at most 2 critical
  questions, everything else deduced and listed in the PR for checking, plan and delivery approved automatically.
  Payout code, critic blocks, review blocks, triage and new tickets still need the user in every mode.
- **The board decides the states:** work starts → the **Doing** column's state, PR opened → the **PR** column's state,
  merged by a person → **Done** (Azure DevOps "complete associated work items"). More columns are followed as they are;
  `/ipayout:board-setup` adds a missing Doing/PR column inside Microsoft's Azure DevOps server, with the same sign-in.
- Claude never publishes, approves or merges a PR.
- Tests: `node --test plugins/ipayout/tests/*.test.mjs` (CI runs them on Windows, macOS and Linux).
