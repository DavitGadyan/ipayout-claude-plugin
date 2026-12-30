# ipayout — AI Software Factory for Azure DevOps (Claude plugin)

**Pick a ticket on your Azure Board, and Claude turns it into a tested, independently reviewed draft pull request —
you approve the plan and the delivery, and a human always merges.**

A plugin for the **Code tab of Claude Desktop** (also Claude Code CLI and VS Code). It works with any company's Azure
DevOps: nothing about an organization, project, user or credential is built in.

## What matters most
- **One ticket → reviewed draft PRs, up to 5 repositories.** Claude reads the ticket, asks about what is unclear,
  plans, codes, runs the checks and opens one draft PR per repository, each linked to the ticket.
- **Tickets on one board, code in other projects.** The tickets live on one board project; the code lives in
  repositories of other projects of the same organization. Each ticket names its code in a **Code location** section:
  one line per repository, `Project / Repository`. `/ipayout:index` keeps a list of all repositories you can access,
  with one line about each, on your computer.
- **Claude follows the board, then stops.** It takes tickets only from the first column (e.g. *Open*), moves the
  ticket to the work column after the plan click (e.g. *Development*) and to the PR column when every PR is open
  (e.g. *DEV Testing*). People move it on. Claude never moves a ticket further, back or to Done.
- **Reads in your signed-in browser.** Projects, repositories, the board and its tickets are read in your own
  Chrome or Edge through the **Claude browser extension** — you are already signed in there, so no extra sign-in to
  look around. Read-only: the plugin's guard blocks clicks, typing and other scripts in your Azure DevOps tabs.
- **Your own Microsoft sign-in for changes, per session.** Claiming a ticket, branches, code and PRs go through
  Microsoft's Azure DevOps MCP server as *you*. No tokens, no PATs, no git credentials, no app registration; the
  sign-in ends with the session.
- **Strict access.** Tickets come only from the board project; changes go only to the repositories in the ticket's
  Code location that you can access, the folders each repo allows and the ticket you approved. Create, delete, vote
  and merge are blocked by code.
- **If in doubt, Claude asks.** A **clarifier** agent reads the ticket and the code and answers what they show. All
  other questions go to the ticket creator in **one** comment with an @mention (Azure DevOps emails them; tag
  `needs-info`; the ticket stays in *Open*) — or you answer at once if you know. Claude never guesses the repository.
  `/ipayout:mode deduce` lets Claude decide most points itself.
- **Tickets in one format.** `/ipayout:new` always writes Goal, What should change, scope, Code location, notes and
  checkable acceptance criteria (a Bug: steps to reproduce, expected, actual). How to write such a ticket yourself,
  and an Azure Boards template for it: the guide, section "Write a good ticket", and
  `plugins/ipayout/templates/ticket-template.md`.
- **You decide twice.** You approve the plan and the delivery, one click each — also when the ticket changes several
  repositories. A **critic** agent challenges both; an independent **reviewer** agent checks the real code.
- **Reviewers come from Azure DevOps.** Claude adds no PR reviewers. The branch policy "Automatically included
  reviewers" of each repository adds them.
- **Nothing claimed that didn't happen.** Ticket states, commits and the PRs are recorded from Azure DevOps's own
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
1. Install **Git** and **Node.js 20+** with one command (the Claude app needs Git to add the plugin; the plugin needs
   Node.js). Windows PowerShell:
   `irm https://raw.githubusercontent.com/DavitGadyan/ipayout-claude-plugin/main/install.ps1 | iex` ·
   macOS / Linux Terminal:
   `curl -fsSL https://raw.githubusercontent.com/DavitGadyan/ipayout-claude-plugin/main/install.sh | bash`.
   It installs only what is missing, downloads Microsoft's Azure DevOps server, opens the Claude browser extension in
   Edge or Chrome, and adds or updates the plugin when the `claude` command exists. Then **restart Claude
   completely**. i-payout's organization and ticket board project (`IPSDevelopmentBoard`) come from `company.json` —
   nobody types them.
2. Desktop app: **Code** tab → **+** → **Plugins** → **Add marketplace** → **`DavitGadyan/ipayout-claude-plugin`**
   → install **ipayout**. Terminal/VS Code: `/plugin marketplace add DavitGadyan/ipayout-claude-plugin`, then
   `/plugin install ipayout@ipayout-tools`. Enter your **Azure DevOps organization** (the part after
   `dev.azure.com/`; not sure → leave it empty, `/ipayout:start` finds or asks it) — and, if your admin gives them,
   **Ticket board project**, **PR column** and **Work column** — then restart Claude.
3. Install the **Claude browser extension** in **Chrome or Edge**
   ([Chrome Web Store](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn) — in Edge
   allow extensions from other stores), sign in to it with the same Claude account and **accept the terms and every
   pop-up until it shows the chat**, then **`/chrome`** → **Enabled by default**. Required: ipayout reads Azure DevOps
   in your signed-in browser. Video of the whole install (4:52): [Loom](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af).
4. **`/ipayout:setup`** — checks and fixes everything (Node.js, Git, Microsoft's Azure DevOps MCP server, the
   organization, the browser extension, your Microsoft sign-in) and ends with **Ready** or the one thing to do next.
   Skipped a step? Any ipayout command sets up what is missing first: Claude installs after one question, saves the
   organization you name, and opens the extension's install page in your browser.
5. Every session: **`/ipayout:start`** → Claude reads your projects in your browser (no sign-in) → pick the ticket
   board project (skipped when the option is set) → **`/ipayout:board`**, then **`/ipayout:ticket`** (or just say *"implement the next
   ticket"*). The first `/ipayout:start` also builds the repository index (refreshed when older than 7 days). When
   work on a ticket starts, the Microsoft sign-in opens once for the session.

See it work, from an Open ticket to a pull request in code review: **[part 1](https://www.loom.com/share/e62f505f24104ad09729321557d11d90)** (5:02) ·
**[part 2](https://www.loom.com/share/4adb150954014a36ac037cabc7c1bf08)** (4:46).

Step-by-step guide with troubleshooting: **[docs/INSTALL.md](docs/INSTALL.md)** — or download
**[docs/ipayout-guide.html](docs/ipayout-guide.html)** and open it in a browser (table of contents, Windows / macOS /
Linux tabs, copy buttons, printable).

## For the company admin (once)
- The Azure DevOps organization must be connected to Microsoft Entra ID (company orgs normally are).
- In each code repository add `.ipayout.json` — which folders tickets may change and the check commands:
  ```json
  { "paths": ["src/"], "checks": [{ "name": "tests", "run": "npm ci && npm test", "cwd": "." }] }
  ```
- PR reviewers: on each code repository's default branch, a branch policy **Automatically included reviewers**
  (e.g. a team group). Claude adds no reviewers.
- The board: a first column (e.g. *Open*), a work column and a PR column. Give users the plugin options **Ticket board
  project**, **PR column** and **Work column**, or let `/ipayout:board-setup` add a missing column.
- Whoever completes a PR unticks **Complete associated work items** in the merge dialog — else Azure DevOps moves the
  ticket to the last column.
- Optional: install for everyone with Claude managed settings. Step by step: [plugins/ipayout/reference/COMPANY_SETUP.md](plugins/ipayout/reference/COMPANY_SETUP.md).

## Commands
| Command | What it does |
|---|---|
| `/ipayout:start` | Microsoft sign-in, pick the ticket board project, refresh the repository index, then pick a ticket from a dropdown |
| `/ipayout:board` | Your tickets, unassigned ones (also off-board and Tasks), work in progress, answered questions, draft PRs |
| `/ipayout:ticket [id]` | One ticket from the first column → approved plan → tested, reviewed draft PR per repository (no id: a dropdown, recommended ticket first) |
| `/ipayout:new <change>` | Create a work item in the ticket format, with its Code location (Claude writes it, one-click approval), then implement it |
| `/ipayout:triage` | Suggest the right state for open work items (first, work and PR column only); you approve; Claude sets them |
| `/ipayout:board-setup` | Reads the team board and adds a missing work or PR column (one click; existing columns never change) |
| `/ipayout:pr-fix <repo> <pr>` | Act on PR review comments and failed builds |
| `/ipayout:index` | List all projects and repositories you can access, one line about each (on your computer; read-only) |
| `/ipayout:mode [ask\|deduce]` | How much Claude asks: *ask* (default: if in doubt, ask) or *deduce* (Claude decides most points, ≤ 2 questions) |
| `/ipayout:runs` · `/ipayout:history` | Run audit trail, resume/cancel · every request by requester |
| `/ipayout:setup` · `/ipayout:admin` | Install and check everything · company setup checklist |
| `/ipayout:help` | Not sure what to do next? It looks at where you are and recommends the next step |

Every command ends with the natural next step (a dropdown when you choose) and a pointer to `/ipayout:help`.

## Good to know
- Changes are delivered by creating or updating **text files**; deleting, renaming or binary files are left to a person.
- **Work mode** (`/ipayout:mode`, each user's choice): *ask* (default) = Claude answers only what the code and the
  ticket show and asks about everything else (all questions to the ticket creator in one comment), one click before
  coding and one before delivery, in Claude Code's own prompt; *deduce* = Claude decides most points itself (at most
  2 questions; its decisions are listed in the PR for checking), plan and delivery approved automatically. In every
  mode the repository is never guessed, and payout code, critic blocks, review blocks, triage and new tickets need the
  user.
- **The board decides the states — Claude uses only the first three steps.** Example board: Open | Development |
  Code Review | DEV Testing | Waiting Deploy Test | QA Testing | Waiting Deploy PROD | Production | Production Testing
  Done. Claude takes tickets from *Open*, moves them to *Development* (plan approved) and to *DEV Testing* (every PR
  open). The PR column: plugin option **PR column**, else a column named *PR*, else Claude asks once and remembers.
  `/ipayout:board-setup` adds a missing work or PR column inside Microsoft's Azure DevOps server, with the same sign-in.
- **PRs live in the code's project** (an Azure DevOps rule); you see and move the status only on the board ticket.
- Claude never publishes, approves or merges a PR.
- **Guided all the way.** When something is not right — Azure DevOps not open, the sign-in page, a wrong or personal
  account, the extension not connected, a hidden Microsoft sign-in — the plugin (not the model) decides the words:
  the user sees ONE action above the chat, clicks **Done**, and Claude tries again; repeated slips escalate
  (`plugins/ipayout/scripts/lib/guidance.mjs`).

## Quality checks
- **Unit tests** (free, every push — CI on Windows, macOS, Linux × Node 20/22/24):
  `node --test plugins/ipayout/tests/*.test.mjs`. They cover the guard, the gates, the guidance catalogue, the browser
  read script (in a simulated browser), the manifests and every skill's frontmatter.
- **Plugin validation** (CI): `claude plugin validate plugins/ipayout --strict` and `claude plugin validate . --strict`.
- **Model behaviour** (by hand, costs model usage): `claude plugin eval plugins/ipayout --trust-plugin` — before a
  release and once per new Claude model (`--model`). See `plugins/ipayout/evals/README.md`.
- **Model independence:** no model IDs in the plugin (a test enforces it); the agents use the session's model
  (`model: inherit`); the user-facing guidance is code, not model prose.
- **Pinned dependencies:** Microsoft's Azure DevOps MCP server is pinned (`ADO_MCP_VERSION`); the guard knows each of
  its tools and actions (`scripts/lib/ado-tools.mjs`) and blocks anything new until it is classified — a live CI test
  compares the list with the real server.
