---
name: setup
description: Install and check everything ipayout needs on this computer and for this user - Node.js, Git, Microsoft's Azure DevOps MCP server, the organization option, the Microsoft sign-in, the projects and repositories this user can access, board states, and (optional) the Claude in Chrome extension. Installs what it can after asking, and tells the user exactly what to do for anything else. Use for "set up ipayout", "install the plugin's dependencies", "ipayout doesn't work", "ado tools missing", "Connection closed".
---

# /ipayout:setup — install and check everything

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` (section **When something fails**). Work top to bottom. When a
step cannot pass, stop there and tell the user the one thing to do next — never a list of guesses. Never install
software without asking first. Keep the user posted with one short line per step ("Checking Git…").

1. **Can the plugin run?** If the `factory` tools are not available (missing, or "Connection closed"), Claude cannot
   start the plugin's Node.js programs. Find the operating system and check with the shell (PowerShell on Windows,
   Bash/zsh elsewhere): `node --version` (needs v20+), `git --version`; Windows also `winget --version`, macOS `brew --version`.
   - Node.js 20+ or Git missing → AskUserQuestion "Install <what is missing> now?" — **Install (Recommended)** /
     **IT installs it for me** / **Not now**. Install, show each command's result:
     - **Windows**: `winget install --id OpenJS.NodeJS.LTS --exact --source winget --accept-package-agreements --accept-source-agreements`
       and `winget install --id Git.Git --exact --source winget --accept-package-agreements --accept-source-agreements`
       (Windows shows an approval prompt; without administrator rights → IT must run them).
     - **macOS**: `brew install node git` when Homebrew exists; otherwise the user installs the LTS package from
       https://nodejs.org and runs `xcode-select --install` (both open an installer window).
     - **Linux**: never run `sudo` yourself (it needs the user's password). Show the commands for the user to run in
       their own terminal — Debian/Ubuntu: `sudo apt-get install -y git` and
       `curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs`;
       Fedora/RHEL: `sudo dnf install -y git nodejs` (then `node --version` must show v20 or later).
   - Both present but the tools still missing → Claude was started before they were installed.
   - Either way finish with the restart for this system and app: Windows desktop app — right-click the Claude icon
     near the clock → **Quit**, open it again; Mac desktop app — **Cmd+Q**, open it again; terminal — `/exit`, open
     a new terminal, start `claude`; VS Code — restart VS Code. Then `/ipayout:setup` again. Stop.
2. **Prerequisites** — `factory` `status` → `prerequisites`. For every item with `ok: false` show its `fix`; a missing
   Git → offer to install it as in step 1. Organization not set → "Plugins → ipayout → Configure → Azure DevOps
   organization", stop.
3. **Azure DevOps MCP server** — say "Downloading Microsoft's Azure DevOps MCP server (first time: up to a minute)",
   then `factory` `setup_install`. `ok: false` → show `fix` and the last lines of `output`, stop. Then check that the
   `ado` tools are available in this session; if not → "type `/mcp`, choose **plugin:ipayout:ado → Reconnect** (or
   quit and reopen Claude), then run `/ipayout:setup` again", stop. If `status.adoServer.problem` is set and recent,
   show it with its `fix`.
4. **Sign in** — `/ipayout:start` steps 2–6 (the Microsoft sign-in opens in the browser). Any error → match it with
   **When something fails** and show that fix; also check `factory` `status` → `adoServer.problem`. Signed in to the
   wrong company (a guest account, several tenants) → set the plugin option **Microsoft Entra tenant** (Plugins →
   ipayout → Configure; the tenant ID or domain from the admin) and restart Claude.
5. **Board** — `ado` `wit_query` (wiql: open items of the project, top 50): number of open tickets and how many
   have a `repo:` tag. `ado` `wit_work_item` action `get_type` for one eligible type → its states and categories;
   Board: `ado` `work_board_columns` action `targets` (team and board as in `/ipayout:start` step 6b) → show
   "Open → Doing (<state>) → PR (<state>) → Done"; a stage without a column → WARN "tickets will disappear from the
   board while Claude works on them" and offer `/ipayout:board-setup` (one click).
6. **Write access** — say plainly that permissions are enforced by Azure DevOps on every action, and that a run
   proves them before any code is written (branch creation + ticket update must succeed).
7. **Workspace** — `status.runWorkspaces`: a temporary local copy per ticket is filled from Azure Repos through the
   MCP and delivered back through the MCP (no git sign-in, nothing pushed by git). On Windows mention that it is kept
   in a short folder because Windows limits paths to 260 characters.
   The Microsoft sign-in needs a web browser on this computer: remote terminals (SSH) and computers without a
   desktop are not supported.
8. **Claude in Chrome (optional)** — ipayout does not need it: the Microsoft sign-in opens in the normal browser.
   Connected when tools named `mcp__claude-in-chrome__*` (or `enable__mcp__claude-in-chrome`) are available → "✅
   connected". Otherwise, only if the user wants it: install **Claude** from the Chrome Web Store
   (https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn), sign in to it with the same
   Claude account, then connect it to Claude (in a terminal session: `/chrome`). It needs a Claude plan, not an API
   key. Never counts against **Ready**.

9. **Work mode** — `status.workMode`. Only when it comes from the default (the user never chose): one
   AskUserQuestion "How should Claude work on tickets?" — **Ask when needed (Recommended)**: only critical
   questions, one click for the plan and one for the delivery / **Deduce — fully automatic**: at most 2 critical
   questions, plan and delivery approved automatically → `factory` `mode_set` (deduce: Claude Code asks to confirm).
   Never counts against **Ready**; `/ipayout:mode` changes it later.

Finish with one table `| Check | Result | How to fix |` (Node.js, Git, organization, Azure DevOps MCP server, sign-in,
project and repositories, board review state, Claude in Chrome — optional, work mode) and **Ready** / **Not ready**. Not ready →
end with one line: **What to do now:** <the single next action>. Ready → "Next: `/ipayout:board`".

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
