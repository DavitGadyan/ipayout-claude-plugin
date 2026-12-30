---
name: setup
description: Install, set up and check everything ipayout needs on this computer and for this user - Node.js, Git, the Azure DevOps organization (found on this computer or asked, then saved by Claude), Microsoft's Azure DevOps MCP server, the Microsoft sign-in, the board project, the repository index of the projects and repositories this user can access, board columns, and the Claude browser extension in Chrome, Edge or another Chromium browser (required wherever it can run - ipayout reads projects and boards in the user's signed-in browser). Installs what it can after asking, and tells the user exactly what to do for anything else. Use for "set up ipayout", "install the plugin's dependencies", "ipayout doesn't work", "ado tools missing", "Connection closed".
---

# /ipayout:setup — install and check everything

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` (sections **Guidance**, **Fix it, don't send the user away** and
**When something fails**). Work top to bottom. **Claude does the setup**: it installs (after one question), finds and
saves the organization, opens the extension's install page — the user only does what only they can (a click in the
browser, `/chrome`, a restart). When a step cannot pass, stop there with the one thing to do next — never a list of
guesses. Never install software without asking first. Keep the user posted with one short line per step ("Checking
Git…").

**Called by a command** (another ipayout command, or the SessionStart note "NOT READY"): run only the steps that are not
ready — 1 (when the `factory` tools are missing), 2, 3, and 6 when the `ado` tools are needed — skip the final table,
say "Set up — continuing <the command>" and continue that command with its arguments. A step that needs a restart
ends the turn; after it the user types the command again and it continues.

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
   - Both present but the tools still missing → first type `/reload-plugins` (the plugin's servers start again; then
     "done"); still missing → Claude was started before they were installed: restart.
   - The restart for this system and app: Windows desktop app — right-click the Claude icon near the clock →
     **Quit**, open it again; Mac desktop app — **Cmd+Q**, open it again; terminal — `/exit`, open a new terminal,
     start `claude`; VS Code — restart VS Code. Then type the same command again (it continues the setup). Stop.
2. **Prerequisites and organization** — `factory` `status` → `prerequisites`. A missing Git → offer to install it as in
   step 1 (no restart needed for the rest of the setup). An item with a `code`:
   - `org-missing`, `org-invalid` → `factory` `guidance` with that code and follow it: Claude offers
     `status.organizationCandidates` (git remotes of the open folder, the Azure CLI's default, earlier use) or the user
     types or pastes it → `factory` `org_set` (Claude Code asks to confirm the name) → its `next`: the user types
     `/reload-plugins` and done → continue here. Never pick an organization yourself.
   - `org-corrected` → show its note in one line and go on.
3. **Claude browser extension (required wherever it can run)** — ipayout reads projects, repositories, the board
   and its tickets in the user's own browser, where they are already signed in to Azure DevOps (changes still go
   through the `ado` MCP and its Microsoft sign-in). Supported: **Google Chrome, Microsoft Edge**, and other Chromium
   browsers (Brave, Arc, Vivaldi, Opera). Not Firefox or Safari.
   - **Cannot work here** — `status.browser.environment.supported` is `false` → `factory` `guidance` with its `code`
     (WSL, API key, cloud provider, remote). Result **N/A** — never "Not ready" for this reason; continue.
   - **Connected?** Tools named `mcp__claude-in-chrome__*` available (only `enable__mcp__claude-in-chrome` → call
     it, then check again) → test it: `tabs_context_mcp`, a new tab, `navigate` to `status.browser.azureDevOps`, then
     `factory` `browser_read {what: "me"}` → run the script with `javascript_tool` → "✅ browser: signed in to Azure
     DevOps as <name> <email>". Anything wrong (sign-in page, wrong or personal account, permission, closed browser)
     → the hook adds guidance; follow it (CONVENTIONS **Guidance**), then test again.
   - **Not connected** → `status.browser.detected` (the browsers this user has, and whether the Claude extension is in
     one of their profiles) and `status.browser.next` say what is missing — never ask what the computer already shows:
     - Extension installed (in any browser) → `factory` `guidance` `browser-not-connected` (the user types `/chrome`;
       end the turn).
     - Browsers found, none with the extension → several: AskUserQuestion "Which browser do you use for Azure
       DevOps?" with the detected browsers (most used first: Edge, Chrome); one: use it → `factory` `open_page`
       {page: "extension", browser: its id} (the store page opens there) → follow its guidance
       (`browser-extension-missing`: Done → check the tools; none → `browser-not-connected`).
     - No browser found → `factory` `guidance` `browser-none`.
     - `open_page` could not open it → show its `tell` and the steps below for that browser, numbered, one screen:
       1. Install **Claude** from the Chrome Web Store: `status.browser.install`
          (https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn). **Edge**: open that
          link in Edge → **Allow extensions from other stores** → **Allow** → **Get** → **Add extension**. **Chrome**:
          **Add to Chrome** → **Add extension**. **Opera**: first the "Install Chrome Extensions" add-on.
       2. Pin it (puzzle icon → pin **Claude**), click it and sign in with the **same Claude account** as here, then
          accept the terms and every pop-up until the extension shows its **chat** (before that it cannot be used).
       3. Connect it to Claude Code: type `/chrome` → choose the browser if asked → turn on **Enabled by default**
          (VS Code: `/chrome` in the prompt box → **Enabled by default**). Terminal alternative: start Claude with
          `claude --chrome`.
       4. In that browser, open https://dev.azure.com/<org> once and sign in with the work account.
       Then: "Type done when it is connected" — end the turn; on done, check again (if the tools still do not appear,
       `factory` `guidance` `restart-claude`, then `/ipayout:setup` again).
   - `/chrome` says "disabled by your organization's policy" → `factory` `guidance` `browser-policy`. Result **N/A**.
   Connected and the test read works → ✅. Otherwise **Not ready** (unless N/A).
4. **Board project and board** — `/ipayout:start` steps 3–5 in the browser (or its Microsoft sign-in path when the
   browser is N/A): projects, the board project, `session_set`, board targets. Show "<first column> → <work column>
   (<state>) → <PR column> (<state>) — Claude stops there"; a stage without a column → WARN "tickets will disappear
   from the board while Claude works on them" and offer `/ipayout:board-setup` (one click). `browser_read items`: the
   number of tickets Claude can take.
5. **Repository index** — `/ipayout:start` step 6 (`factory` `index_status`; stale → the `/ipayout:index`
   procedure): number of projects and repositories, and how many have no summary.
6. **Azure DevOps MCP server** — say "Downloading Microsoft's Azure DevOps MCP server (first time: up to a minute)",
   then `factory` `setup_install` — it waits for a download already running in the background
   (`status.adoServer.downloading`) and moves a broken copy from a cut-off download aside itself (`repaired`: say so in
   one line; Node.js is fine then — never tell the user to reinstall it for an `_npx … package.json` error).
   `ok: false` → show `fix` and the last lines of `output`, stop. Then check that the
   `ado` tools are available in this session (ToolSearch "+plugin_ipayout_ado"); if not → `factory` `guidance`
   `ado-reconnect` (the user reconnects it in `/mcp` and types done → check again). If `status.adoServer.problem` is
   set and recent, show it with its `fix`.
7. **Microsoft sign-in (for changes)** — `factory` `guidance` `ado-signin-wait`, then `ado` `core_whoami` →
   "✅ Microsoft sign-in: <name> <email>". The hook compares it with the browser's account (a mismatch is guidance).
   Errors become guidance (the hook adds it). Signed in to the wrong company (a guest account, several tenants) → set
   the plugin option **Microsoft Entra tenant** (Plugins → ipayout → Configure; the tenant ID or domain from the
   admin) and restart Claude. The sign-in needs a web browser on this computer: remote terminals (SSH) and computers
   without a desktop are not supported.
8. **Write access and workspace** — say plainly that permissions are enforced by Azure DevOps on every action, and
   that a run proves them before any code is written (branch creation + ticket update must succeed).
   `status.runWorkspaces`: a temporary local copy per ticket is filled from Azure Repos through the MCP and delivered
   back through the MCP (no git sign-in, nothing pushed by git). On Windows mention that it is kept in a short folder
   because Windows limits paths to 260 characters.

9. **Work mode** — `status.workMode`. Only when it comes from the default (the user never chose): one
   AskUserQuestion "How should Claude work on tickets?" — **Ask when needed (Recommended)**: Claude answers what the
   code shows and asks about everything else (questions go to the ticket creator); one click for the plan and one for
   the delivery / **Deduce — fully automatic**: at most 2 questions, the rest deduced, plan and delivery approved
   automatically; the repository is never guessed → `factory` `mode_set` (deduce: Claude Code asks to confirm).
   Never counts against **Ready**; `/ipayout:mode` changes it later.

Finish with one table `| Check | Result | How to fix |` (Node.js, Git, organization, browser extension (Chrome/Edge;
N/A where it cannot work), board project, board columns, repository index, Azure DevOps MCP server, Microsoft sign-in,
work mode) and **Ready** / **Not ready**. Not ready →
end with one line: **What to do now:** <the single next action>. Ready → "Next: `/ipayout:board`".

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
