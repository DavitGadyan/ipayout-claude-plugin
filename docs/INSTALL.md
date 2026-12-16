# User guide — ipayout in Claude Desktop

You need your company's **Azure DevOps organization** name (the part after `dev.azure.com/`). No tokens, no git
setup and no passwords besides your own Microsoft sign-in.

## Once per computer
1. Install **Node.js LTS** (nodejs.org) and **Git** (git-scm.com, used only locally for diffs). Restart Claude Desktop.
2. Claude Desktop → **Code** tab → **Select folder** → a workspace folder (e.g. `Documents/ai-work`). Claude keeps a
   temporary copy of each ticket's code in it; your own folders are never touched.
3. If the plugin is not already installed by your admin: **+** → Plugins → Add marketplace → **`DavitGadyan/ipayout-claude-plugin`** (or the
   repository your admin gave) → install **ipayout** → enter the organization when asked.

## Every session
1. Type **`/ipayout:start`**.
2. A **Microsoft sign-in** opens in your browser on the first Azure DevOps call — sign in with your work account.
   (Microsoft's sign-in; the plugin never sees it. It lasts for this session only.)
3. Pick your **project** from the list — it shows only projects you can access. Confirm your work email.
4. Work: `/ipayout:board`, `/ipayout:ticket` (or *"implement the next ticket"*), `/ipayout:pr-fix`, `/ipayout:runs`,
   `/ipayout:history`.
5. When the session ends the sign-in ends with it — the next person on this computer signs in as themselves.

## What happens on a ticket
Claude reads the ticket → asks you about anything unclear (dialog) → plan → **critic** checks it → **you approve**
→ branch created and ticket moved to *in progress* in Azure DevOps (this also proves your permissions) → code copied
through the MCP into a temporary folder → changes + checks → independent **code review** → **critic** checks the
result → **you approve** → changed files committed to the branch through the MCP → **draft PR** with reviewers
@mentioned → ticket to *In Review*. Claude never merges.

## Troubleshooting
| Message | Fix |
|---|---|
| "choose the organization and project first" | Run `/ipayout:start`. |
| No sign-in window / ado tools missing | Check Node.js is installed and the plugin is enabled; restart Claude. |
| Sign-in asks for admin approval | Your tenant restricts app consent — ask your admin (COMPANY_SETUP step 2). |
| Your project is not in the list | You have no access — ask the project admin to add you. |
| "Branch … not created" / permission error from Azure DevOps | You lack Contribute / Create branch on that repo — ask the project admin. |
| "MCP can only create or update files" | Deletes/renames/binaries must be done by a person in the PR. |
| "Blocked by i-payout guard" / "critic BLOCKED" / "limited to project" | A safety rule stopped an action. Intended. |
