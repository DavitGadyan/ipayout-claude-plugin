# Company setup — once per company (admin, ~20 minutes)

The ipayout plugin is a **blueprint**: it contains no organization, project, user, reviewer or credential.
Each company connects it to its own Azure DevOps with these steps. Users then sign in as themselves.

## How sign-in and access work
- **Reading** — projects, repositories, the board and its tickets — happens in the user's **own browser** (Chrome,
  Edge or another Chromium browser) through the **Claude browser extension**, where the user is already signed in to
  Azure DevOps. The plugin generates fixed read-only scripts (`factory browser_read`); a hook accepts an answer only
  when exactly such a script produced it, and the guard blocks clicks, typing, form input, uploads and any other
  script in the organization's tabs. No token is read or copied from the browser.
- **Changes** go through **Microsoft's Azure DevOps MCP server** (`@azure-devops/mcp`, started by the plugin). On the
  first such call of a session (when work on a ticket starts) a **Microsoft sign-in** opens in the browser; each user
  signs in with their **own work account**. The browser cannot lend its session to this separate program. Without the
  browser extension the MCP server also does the reading. The token lives only in that server process and ends with the session —
  shared or swapped laptops keep nothing. The plugin never sees or stores credentials; no PATs, no app registration,
  no git sign-in.
- Code is read **and delivered** through the same MCP: files are fetched with `repo_file` into a temporary local
  copy for building and testing, and the reviewed changes are committed to the ticket branch with
  `repo_file_write`. Nothing is pushed with git.
- Azure DevOps enforces each user's own permissions on every call. The plugin adds a second layer: tickets come only
  from the **one ticket board project** (plugin option *Ticket board project*, else chosen in `/ipayout:start`);
  code only from the **repositories in the ticket's Code location** that Azure DevOps lists for that user (in any
  project of the organization); and writes only for an **active, approved run** (its ticket, its branches, the
  reviewed files, one draft PR per repository, up to 5; no creating/deleting items, no reviewers, no
  vote/complete/merge).
- **Repository index:** `/ipayout:index` (and `/ipayout:start` when the index is older than 7 days) lists all
  projects and repositories the user can access, with one line per repository from its README.md and files. It is
  read-only in Azure DevOps and stays on the user's computer (`%USERPROFILE%\.ipayout\index`). Claude compares a
  ticket's Code location with it and never guesses a repository.
- Outside a ticket run Claude changes Azure DevOps only in two ways, both after the user approves in a dialog and
  each at most once and confirmed in Claude Code's own prompt: `/ipayout:triage` sets the **state** of the work
  items the user picked (only between the first, work and PR columns,
  with a revision check so a ticket changed meanwhile is not overwritten), and `/ipayout:new` **creates** exactly the
  work item draft the user approved. Both act as the signed-in user, so Azure DevOps permissions still apply.
- Limits of MCP delivery: text files created or updated (no deletes/renames/binaries). The local test copy holds the
  whole repository up to `workspace.max_files` files (default 400); a larger repository gets only the approved plan's
  files (its checks then run on those files, the pull request's build checks the rest) — no repository change needed.

## 1. Organization must use Microsoft Entra ID
Organization settings → **Microsoft Entra** must show a connected directory (company orgs normally do). Personal
Microsoft account organizations cannot use the Microsoft sign-in.

## 2. Nothing to register
The MCP server uses Microsoft's own sign-in app. If your tenant restricts user consent to apps, an admin grants
consent once when the first user signs in (the sign-in page asks for it).

## 3. Give the plugin to your users
1. Users add the marketplace **`DavitGadyan/ipayout-claude-plugin`** in Claude Desktop (Code tab → **+** → Plugins → Add marketplace),
   install **ipayout**, and enter your **Azure DevOps organization** when asked. Nothing company-specific is in the
   plugin; that one value is required. Optional (Plugins → ipayout → **Configure**): **Ticket board project** (the
   project whose board holds the tickets — else each user picks it in `/ipayout:start`), **PR column** (the column a
   ticket moves to when its PRs are open — else a column named *PR*, else Claude asks once and remembers) and
   **Work column** (else the board's first in-progress column). Give users these values.
2. Want to control updates? Fork the repository (GitHub, or import it into Azure Repos) and give users your copy's URL.
3. Optional (Team/Enterprise plan): install it for everyone with managed settings:
   ```json
   {
     "extraKnownMarketplaces": { "ipayout-tools": { "source": { "source": "github", "repo": "DavitGadyan/ipayout-claude-plugin" }, "autoUpdate": true } },
     "enabledPlugins": { "ipayout@ipayout-tools": true }
   }
   ```
   Each user is still asked for the organization once — unless the marketplace has company defaults (4).
4. **Company defaults, no question for anyone** — put a `company.json` at the root of the marketplace repository
   (your fork, or the one your users add). Claude Code keeps the marketplace on each computer, and the plugin uses
   these values wherever a user's own plugin option is empty (the plugin itself stays free of company values):
   ```json
   { "organization": "<your organization>", "boardProject": "<the project whose board holds the tickets>" }
   ```
   Users then never type the organization, and `/ipayout:start` takes tickets from that project while the code stays
   in any project. A user's own option still wins.
5. **The Claude extension for everyone (zero clicks)** — with Intune or Group Policy, force-install it in Edge and
   Chrome: policy `ExtensionInstallForcelist` = `fcoeoabgfenejglbffodgkkbkcdhcgfn;https://clients2.google.com/service/update2/crx`
   (Edge: `Software\Policies\Microsoft\Edge`, Chrome: `Software\Policies\Google\Chrome`). Otherwise the one-command
   installer opens its page in each user's browser.

## 4. Per code repository (by the team, normal PR)
`.ipayout.json` on the default branch (optional — a repository without it works):
```json
{ "paths": ["src/"], "checks": [ { "name": "tests", "run": "npm ci && npm test", "cwd": "." } ] }
```
`checks` are the only commands Claude may run besides those in a user-approved plan. Add a `CLAUDE.md` with the
repo's rules (template: `plugins/ipayout/templates/CLAUDE.md.template`).

**Reviewers come from Azure DevOps, not from Claude.** Claude adds no reviewers to its draft PRs. On each code
repository's default branch: Repos → Branches → … → Branch policies → **Automatically included reviewers** → a
group (for example the team) → Save. The policy adds them to every PR, Claude's and people's.

## 5. The ticket board (recommended)
Tickets live on **one board project** (for example a project that only holds the board); the code lives in
repositories of other projects in the same organization. PRs live in the code's project (an Azure DevOps rule), but
the ticket status is seen and moved only on the board ticket; each PR is linked, so the ticket's Development section
shows all of them. A ticket can change up to 5 repositories: one plan click, one delivery click, one draft PR per
repository.

**Claude moves a ticket only through the first steps.** A person puts a ticket in the **first column** (e.g. *Open*)
→ the user runs `/ipayout:ticket` (Claude takes tickets only from that column) → after the plan click the ticket
moves to the **work column** → after the delivery click Claude opens the draft PRs → when every PR is open and
linked, the ticket moves to the **PR column**. Claude never moves a ticket further, back or to Done; people move it
on. Example board: Open | Development | Code Review | Test | Waiting Deploy | Production | Done — with *Work
column* = Development and *PR column* = Code Review, Claude uses only Open → Development → Code Review. The work column and the PR column each need their own state (Board
settings → Columns).

**Merging:** whoever completes a PR unticks **Complete associated work items** in Azure DevOps' merge dialog.
Otherwise Azure DevOps moves the ticket to the last column. The plugin cannot change this — tell the team.

**Missing columns:** `/ipayout:board-setup` reads the team board and adds a missing work (**Doing**) or **PR**
column with one click (Team or Project Administrator; existing columns never change). It runs inside Microsoft's
Azure DevOps MCP server with the user's own sign-in (`IPAYOUT_ADO_BOARDS=off` turns it off). Without a column for its
new state, a card disappears from the board while Claude works on it. `/ipayout:admin` checks this and gives the
clicks.

**Ticket template (recommended).** Tickets written in the browser should have the same format as the ones
`/ipayout:new` writes — Goal, What should change, scope, **Code location** (one line per repository,
`Project / Repository`, 1–5), notes, acceptance criteria (a Bug: steps to reproduce, expected, actual). Project
settings → Team configuration → **Templates** → the work item type → **New template** → Description (a Bug: Repro
Steps) with the section headings, Acceptance Criteria → Save. Text to paste:
`plugins/ipayout/templates/ticket-template.md`. If the Code location is missing, unknown or ambiguous, Claude never
guesses: it asks the ticket creator in one comment with an @mention (tag `needs-info`; the ticket stays in the first
column).

## 6. Payout (sensitive) code
In the repository's `.ipayout.json`:
```json
{ "sensitive": { "paths": ["src/Payouts/"], "label": "payout-code" } }
```
Then Claude always asks before planning and before delivering changes there (in every work mode), the critic and the
reviewer check money, idempotency and ledger rules strictly, and the draft PR gets the label (the plugin refuses the
PR without it). Claude adds no reviewers: to make the payout reviewers and **two approvals mandatory**, add a branch
policy on the default branch: Repos → Branches → … → Branch policies → **Automatically included reviewers** → the
payout group, **Required**, path filter `/src/Payouts/*`, and **Require a minimum number of reviewers: 2**. Azure
DevOps enforces it on the server, for people and for Claude alike.

## 7. Audit trail — who changed what, visible to everyone
- **In each code repository:** every PR carries its change record `changes/<requester>/<date>-wi<id>.md` — requester,
  acceptance criteria, clarifications, plan, approvals (who, when), critic verdicts, every check with its exit code,
  each review round, payout files, and a timeline including any action the safety guard blocked. It is reviewed with
  the code and kept in git history after the merge.
- **On the ticket:** each run attaches its complete audit record (`ipayout-run-<run>.md`, also for blocked or
  cancelled runs), so the board shows what happened even without a PR. The plugin inserts the exact record — Claude
  cannot edit it on the way.
- **`/ipayout:history`** reads everyone's change records from Azure Repos (no clone needed), grouped by requester,
  exportable as CSV.
- The local run log (`%USERPROFILE%\.ipayout\runs`) stays on the developer's machine; `/ipayout:runs cleanup`
  removes old workspaces.

## 8. Claims and parallel work
`/ipayout:ticket` assigns the ticket and tags it `claude-active` the moment a developer picks it, then checks that
nobody else claimed it at the same time; cancelling gives it back. Before planning and before delivery it lists
other open pull requests that change the same files. `/ipayout:board` shows open PRs and claims older than 24 hours
without a PR.

## 9. Policy (optional)
`plugins/ipayout/config.json` holds only neutral policy, changed in your fork of the plugin repository:
- `states.active` / `states.review`: `"auto"` (the board decides: the work and PR columns) or a state name, or
  `{"Issue": "Development", "*": "Doing"}` when the board rule picks the wrong state of a custom process.
- `multi_repo.max_repos` (5 repositories per ticket), `index.max_age_days` (7), `review.max_fix_cycles` (3),
  `protected_branches`, `branch_prefix`, `eligible.work_item_types`, `triage` limits, `checks` timeouts,
  `workspace.max_files` (a repository can raise it with `.ipayout.json` `maxFiles`), change records.
- Approvals are one Claude Code prompt each. Each user chooses a **work mode** with `/ipayout:mode`: `ask` (default:
  Claude answers only what the code and the ticket show and asks about everything else — all questions to the ticket
  creator in one comment) or `deduce` (Claude decides most points itself: at most 2 questions, plan and delivery
  approved automatically, decisions listed in the PR). The plugin option "Work mode" sets the default (`ask`,
  `deduce`, or the legacy `auto`). No mode guesses the repository or skips payout code, a critic block, triage, new
  tickets or lifting a review block, and switching to deduce is always the user's own click.

## 10. Large companies on Windows — IT checklist
- **Software:** Node.js 20+ and Git on every developer PC (winget, Intune or SCCM).
- **npm:** if the public registry is blocked, mirror `@azure-devops/mcp` (version in `scripts/lib/prereqs.mjs`) in
  your Azure Artifacts feed and set `npm config set registry <feed URL>` for users.
- **Proxy / TLS inspection:** `npm config set proxy …` / `https-proxy …`; the company root certificate in
  `NODE_EXTRA_CA_CERTS`.
- **Antivirus / EDR:** allow `%USERPROFILE%\.claude\plugins`, `%USERPROFILE%\AppData\Local\npm-cache\_npx`,
  `%USERPROFILE%\.ipayout` and `%USERPROFILE%\ipayout-work` (Node starting git, cmd.exe and npx).
- **Sign-in:** the organization must use Microsoft Entra ID; grant admin consent once if users can't; guests or
  people in several tenants set the plugin option *Microsoft Entra tenant*.
- **Claude browser extension (required):** allow or force-install extension `fcoeoabgfenejglbffodgkkbkcdhcgfn` in
  Chrome and Edge (Group Policy / Intune: *ExtensionInstallAllowlist*, or *ExtensionInstallForcelist* with
  `fcoeoabgfenejglbffodgkkbkcdhcgfn;https://clients2.google.com/service/update2/crx`). Users sign in to Claude Code
  and the extension with the company's Claude Team/Enterprise account (not an API key). Enterprise organizations
  that turned Claude in Chrome off: Organization settings → **Claude in Chrome** → on. Managed Claude Code settings
  must not deny the `claude-in-chrome` MCP server; `CLAUDE_CODE_ENABLE_CFC=1` in managed settings turns it on in
  every session. Claude Code for Windows, not WSL.
- **Virtual desktops (AVD, Citrix) with non-persistent profiles:** set the user environment variable
  `IPAYOUT_DATA_DIR` to a persistent folder so unfinished runs survive sign-out.
- **Large repositories:** list the folders tickets may change in `.ipayout.json` `paths` (only those are copied);
  Azure DevOps rate limits (HTTP 429) slow imports of very large folders.
