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

**Every one of those states needs a column on the team's board**, or the card disappears while Claude works on it
(a board with only *Open* and *Done* hides it). Boards → Boards → the team's board → gear icon (Board settings) →
Columns → **+ Add column** "In Progress", mapped to the in-progress state (for example *Doing*, *Active* or
*Development*) → **+ Add column** "In Review", mapped to the review state → order Open → In Progress → In Review →
Done → Save. `/ipayout:admin` checks this and gives the clicks.

## 6. Policy (optional)
`plugins/ipayout/config.json` holds only neutral policy: approvals, critic, review fix cycles, branch prefix,
check timeouts, change records, workspace size limit. Change it in your plugin repo if needed.
