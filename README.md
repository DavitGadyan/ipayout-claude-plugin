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
- **You decide twice.** You approve the plan and the delivery. A **critic** agent challenges both; an independent
  **reviewer** agent checks the real code.
- **Nothing claimed that didn't happen.** Ticket states, commits and the PR are recorded from Azure DevOps's own
  answers; every request gets a change record and an audit trail.

Process map: open [docs/ipayout-phase1-architecture.html](docs/ipayout-phase1-architecture.html) in a browser.

## Install on Claude Desktop (each user, ~5 minutes)
1. Have **Node.js LTS** (nodejs.org) and **Git** (git-scm.com) installed — most developer laptops already do.
   Restart Claude Desktop after installing them.
2. Claude Desktop → **Code** tab → **Select folder** → a work folder (e.g. `Documents/ai-work`).
3. Click **+** → **Plugins** → **Add marketplace** → enter **`DavitGadyan/ipayout-claude-plugin`** →
   **Browse plugins** → **ipayout** → **Install**.
   (Typing works too: `/plugin marketplace add DavitGadyan/ipayout-claude-plugin`, then `/plugin install ipayout@ipayout-tools`.)
4. Claude asks for **Azure DevOps organization** — enter your company's organization (the part after `dev.azure.com/`).
5. Start a new session → **`/ipayout:start`** → sign in with your work account → pick your project →
   **`/ipayout:board`**, then **`/ipayout:ticket`** (or just say *"implement the next ticket"*).

Details and troubleshooting: [docs/INSTALL.md](docs/INSTALL.md).

## For the company admin (once)
- The Azure DevOps organization must be connected to Microsoft Entra ID (company orgs normally are).
- In each product repository add `.ipayout.json` — which folders tickets may change and the check commands
  (reviewers are chosen per PR: Claude asks who should review and offers people from Azure DevOps):
  ```json
  { "paths": ["src/"], "checks": [{ "name": "tests", "run": "npm ci && npm test", "cwd": "." }] }
  ```
- Recommended: an **In Review** state between *Doing* and *Done* — `/ipayout:admin` walks you through it.
- Optional: install for everyone with Claude managed settings. Step by step: [docs/COMPANY_SETUP.md](docs/COMPANY_SETUP.md).

## Commands
| Command | What it does |
|---|---|
| `/ipayout:start` | Microsoft sign-in, pick a project you can access, limit the session to it |
| `/ipayout:board` | Eligible tickets, work in progress, answered questions, draft PRs |
| `/ipayout:ticket [id]` | One ticket → approved plan → tested, reviewed draft PR |
| `/ipayout:pr-fix <repo> <pr>` | Act on PR review comments |
| `/ipayout:runs` · `/ipayout:history` | Run audit trail, resume/cancel · every request by requester |
| `/ipayout:setup` · `/ipayout:admin` | Readiness check · company setup checklist |

## Good to know
- Changes are delivered by creating or updating **text files**; deleting, renaming or binary files are left to a person.
- **Approval mode** (plugin setting): *ask* (default) = one question before coding and one before delivery;
  *auto* = no stops, except when the critic blocks, checks fail, the review isn't approved or the ticket is unclear
  (reviewer = the ticket's author). In *ask* mode Claude also asks **who should review**, with people from Azure DevOps.
- Claude never publishes, approves or merges a PR.
- Tests: `node --test plugins/ipayout/tests/*.test.mjs`
