# Company setup — once per company (admin, ~20 minutes)

The ipayout plugin is a **blueprint**: it contains no organization, project, user, reviewer or credential.
Each company connects it to its own Azure DevOps with these steps. Users then sign in as themselves.

## How sign-in and access work
- Claude talks to Azure DevOps only through **Microsoft's Azure DevOps MCP server** (`@azure-devops/mcp`, started
  by the plugin). On the first Azure DevOps call of a session a **Microsoft sign-in** opens in the browser; each user
  signs in with their **own work account**. The token lives only in that server process and ends with the session —
  shared or swapped laptops keep nothing. The plugin never sees or stores credentials; no PATs, no app registration,
  no git sign-in.
- Code is read **and delivered** through the same MCP: files are fetched with `repo_file` into a temporary local
  copy for building and testing, and the reviewed changes are committed to the ticket branch with
  `repo_file_write`. Nothing is pushed with git.
- Azure DevOps enforces each user's own permissions on every call. The plugin adds a second layer: each session is
  limited to the **one project the user chose**, to the **repositories Azure DevOps listed for that user**, and to
  writes that belong to an **active, approved run** (its ticket, its branch, the reviewed files, a draft PR; no
  creating/deleting items, no vote/complete/merge).
- Outside a ticket run Claude changes Azure DevOps only in two ways, both after the user approves in a dialog and
  each at most once and confirmed in Claude Code's own prompt: `/ipayout:triage` sets the **state** of the work
  items the user picked (never to Done/Closed,
  with a revision check so a ticket changed meanwhile is not overwritten), and `/ipayout:new` **creates** exactly the
  work item draft the user approved. Both act as the signed-in user, so Azure DevOps permissions still apply.
- Limits of MCP delivery: text files created or updated (no deletes/renames/binaries); repositories up to
  `workspace.max_files` files (default 400) for the local test copy.

## 1. Organization must use Microsoft Entra ID
Organization settings → **Microsoft Entra** must show a connected directory (company orgs normally do). Personal
Microsoft account organizations cannot use the Microsoft sign-in.

## 2. Nothing to register
The MCP server uses Microsoft's own sign-in app. If your tenant restricts user consent to apps, an admin grants
consent once when the first user signs in (the sign-in page asks for it).

## 3. Give the plugin to your users
1. Users add the marketplace **`DavitGadyan/ipayout-claude-plugin`** in Claude Desktop (Code tab → **+** → Plugins → Add marketplace),
   install **ipayout**, and enter your **Azure DevOps organization** when asked. Nothing company-specific is in the
   plugin; that one value is all.
2. Want to control updates? Fork the repository (GitHub, or import it into Azure Repos) and give users your copy's URL.
3. Optional (Team/Enterprise plan): install it for everyone with managed settings:
   ```json
   {
     "extraKnownMarketplaces": { "ipayout-tools": { "source": { "source": "github", "repo": "DavitGadyan/ipayout-claude-plugin" }, "autoUpdate": true } },
     "enabledPlugins": { "ipayout@ipayout-tools": true }
   }
   ```
   Each user is still asked for the organization once.

## 4. Per product repository (by the team, normal PR)
`.ipayout.json` on the default branch:
```json
{ "paths": ["src/"], "checks": [ { "name": "tests", "run": "npm ci && npm test", "cwd": "." } ] }
```
`checks` are the only commands Claude may run besides those in a user-approved plan. Reviewers are chosen per PR:
at delivery Claude asks who should review and offers people from Azure DevOps (ticket author, recent PR reviewers and
committers of that repo, or any name you type); they are added to the draft PR and @mentioned. An optional
`"reviewers"` list in `.ipayout.json` adds team defaults to the options. Add a `CLAUDE.md` with the repo's rules (template: `plugins/ipayout/templates/CLAUDE.md.template`).

## 5. Board review state and columns (recommended)
Organization settings → Process → your process → *Create inherited process* (if it is a system process) → each
ticket type → States → **New state "In Review"**, category **Resolved** → Process → Projects → switch the project.
The plugin moves tickets to the first *In Progress*-category state when work starts and to the first *Resolved*
state when the PR opens.

**Automatic:** `/ipayout:board-setup` reads the team board and adds a missing **Doing** or **PR** column with one
click (Team or Project Administrator; existing columns never change). It runs inside Microsoft's Azure DevOps MCP
server with the user's own sign-in (`IPAYOUT_ADO_BOARDS=off` turns it off). The board then decides the states: Doing
→ work starts, PR → pull request opened, the last column → merged.

**Every one of those states needs a column on the team's board**, or the card disappears while Claude works on it
(a board with only *Open* and *Done* hides it). Boards → Boards → the team's board → gear icon (Board settings) →
Columns → **+ Add column** "In Progress", mapped to the in-progress state (for example *Doing*, *Active* or
*Development*) → **+ Add column** "In Review", mapped to the review state → order Open → In Progress → In Review →
Done → Save. `/ipayout:admin` checks this and gives the clicks.

**Ticket template (recommended).** Tickets written in the browser should have the same format as the ones
`/ipayout:new` writes — Goal, What should change, scope, notes, acceptance criteria (a Bug: steps to reproduce,
expected, actual), tag `repo:<name>`. Project settings → Team configuration → **Templates** → the work item type →
**New template** → Description (a Bug: Repro Steps) with the section headings, Acceptance Criteria, Tags → Save.
Text to paste: `plugins/ipayout/templates/ticket-template.md`. Well-formed tickets need fewer questions to the author.

## 6. Payout (sensitive) code
In the repository's `.ipayout.json`:
```json
{ "sensitive": { "paths": ["src/Payouts/"], "reviewers": ["payout-lead@company.com"], "label": "payout-code" } }
```
Then Claude always asks before planning and before delivering changes there (in every work mode), the critic and the
reviewer check money, idempotency and ledger rules strictly, and the draft PR gets the label and those reviewers
(the plugin refuses the PR without the label). To make **two approvals mandatory**, add a branch policy on the
default branch: Repos → Branches → … → Branch policies → **Automatically included reviewers** → the payout group,
**Required**, path filter `/src/Payouts/*`, and **Require a minimum number of reviewers: 2**. Azure DevOps enforces
it on the server, for people and for Claude alike.

## 7. Audit trail — who changed what, visible to everyone
- **In the repository:** every PR carries its change record `changes/<requester>/<date>-wi<id>.md` — requester,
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
- `states.active` / `states.review`: `"auto"` (by state category) or a state name, or `{"Issue": "Development",
  "*": "Doing"}` when the category rule picks the wrong state of a custom process.
- `review.max_fix_cycles` (3), `protected_branches`, `branch_prefix`, `eligible.work_item_types`,
  `triage` limits, `checks` timeouts, `workspace.max_files` (a repository can raise it with `.ipayout.json`
  `maxFiles`), change records.
- Approvals are one Claude Code prompt each. Each user chooses a **work mode** with `/ipayout:mode`: `ask` (default)
  or `deduce` (fully automatic: at most 2 critical questions, plan and delivery approved automatically, decisions
  listed in the PR). The plugin option "Work mode" sets the default (`ask`, `deduce`, or the legacy `auto`). No mode
  skips payout code, a critic block, triage, new tickets or lifting a review block, and switching to deduce is always
  the user's own click.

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
- **Virtual desktops (AVD, Citrix) with non-persistent profiles:** set the user environment variable
  `IPAYOUT_DATA_DIR` to a persistent folder so unfinished runs survive sign-out.
- **Large repositories:** list the folders tickets may change in `.ipayout.json` `paths` (only those are copied);
  Azure DevOps rate limits (HTTP 429) slow imports of very large folders.
