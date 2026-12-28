# ipayout — install and use

ipayout turns an Azure Boards ticket into a tested, reviewed **draft pull request** with Claude. You approve the plan
and the delivery; a person always merges.

It works the same on **Windows, macOS and Linux**, in the **Claude desktop app** (Code tab; Windows and macOS), in
**Claude Code in a terminal** (all three), or in **VS Code** (all three). Use plugin version **5.7.0 or later**.

> A readable version with a table of contents and per-system tabs: open **[ipayout-guide.html](ipayout-guide.html)**
> in a browser.

## What you need

| | Needed? | Notes |
|---|---|---|
| Claude (desktop app, terminal or VS Code) | Yes | The desktop app exists for Windows and macOS; on Linux use the terminal or VS Code. |
| Node.js 20 or later | Yes | Runs the plugin and Microsoft's Azure DevOps connection. |
| Git | Yes | Used only on your computer. |
| A web browser on the same computer | Yes | For the Microsoft sign-in. Remote (SSH) or desktop-less computers are not supported. |
| Azure DevOps work account | Yes | Your company organization, connected to Microsoft Entra ID, with access to your project. |
| Administrator rights | Only to install Node.js and Git | Or ask IT. |
| Access token (PAT), git sign-in | No | You sign in with your work account in the browser. |
| Claude in Chrome extension | No (optional) | ipayout does not use it. |

## Install (once per computer, about 10 minutes)

### 1. Install Node.js and Git

*Prefer not to type commands? Skip to step 3: `/ipayout:setup` (step 5) offers to install them on Windows and macOS
and shows the exact commands on Linux.*

**Windows** — PowerShell (approve each Windows prompt):
```powershell
winget install --id OpenJS.NodeJS.LTS --exact --source winget
winget install --id Git.Git --exact --source winget
```

**macOS** — Terminal:
```bash
brew install node git
```
No Homebrew? Install the macOS package from [nodejs.org](https://nodejs.org), then run `xcode-select --install`.

**Linux** — terminal. Debian / Ubuntu:
```bash
sudo apt-get install -y git
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
```
Fedora / RHEL:
```bash
sudo dnf install -y git nodejs
```

Check: `node --version` shows **v20** or later and `git --version` shows a version.

### 2. Restart Claude

Claude only finds newly installed programs after a full restart:

| You use | Restart |
|---|---|
| Desktop app on Windows | Right-click the Claude icon near the clock → **Quit** (closing the window is not enough), open it again |
| Desktop app on macOS | **Cmd+Q**, open it again |
| Terminal (any system) | Type `/exit`, open a **new** terminal, run `claude` |
| VS Code (any system) | Quit and reopen VS Code |

### 3. Add the plugin

- **Desktop app:** Code tab → choose a work folder (for example `Documents/ai-work`) → **+** → **Plugins** →
  **Add marketplace** → `DavitGadyan/ipayout-claude-plugin` → install **ipayout**.
- **Terminal or VS Code:**
  ```
  /plugin marketplace add DavitGadyan/ipayout-claude-plugin
  /plugin install ipayout@ipayout-tools
  ```

### 4. Enter the two settings

When asked: **Azure DevOps organization** — the part after `dev.azure.com/` (your admin can tell you), and
**Approval mode** — keep `ask`. Then restart Claude again (step 2).
To change them later: desktop app **Plugins → ipayout → Configure**; terminal `/plugin` → ipayout.

### 5. Run `/ipayout:setup`

It checks everything and fixes what it can: Node.js and Git, the organization setting, Microsoft's Azure DevOps MCP
server (downloads it), your Microsoft sign-in, your projects and repositories, and the board. It ends with **Ready**,
or with the one thing to do next.

## Every session

1. Type **`/ipayout:start`**.
2. A **Microsoft sign-in** opens in your browser — sign in with your work account. Being signed in to Azure DevOps
   in your browser is not enough; this sign-in is for Claude, lasts for this session only and ends when you close it.
3. Pick your **project** (you only see projects you have access to).
4. Work with tickets:

| Command | What it does |
|---|---|
| `/ipayout:board` | Your tickets, unassigned ones (also Tasks and items the board hides) and what needs attention |
| `/ipayout:ticket 123` | Takes ticket 123 to a draft pull request. Without a number: shows your tickets first, then unassigned ones, and asks which |
| `/ipayout:new <change>` | Creates a new work item (asks the type and who it is for, you approve the draft), then implements it |
| `/ipayout:triage` | Suggests the right state for every open work item; after you approve, Claude sets them |
| `/ipayout:pr-fix <repo> <pr>` | Handles review comments on a pull request |
| `/ipayout:runs` | Shows, resumes or cancels unfinished work |
| `/ipayout:history` | Shows delivered tickets, by who asked for them |
| `/ipayout:setup` | Checks and fixes this computer and your sign-in |
| `/ipayout:admin` | Company setup checklist (admins) |

## What happens on a ticket

1. Claude reads the ticket and asks you about anything unclear.
2. It writes a plan; a **critic** challenges it; **you approve** it.
3. A ticket branch is created and the ticket moves to *in progress*, assigned to you.
4. The code is copied into a temporary folder, changed, and the repository's checks are run.
5. An independent **reviewer** checks the code; the critic checks the result; **you approve** delivery and choose
   reviewers.
6. The reviewed files are committed to the branch, a **draft pull request** is opened, and the ticket moves to
   *In Review*. Claude never merges.

**Before the first ticket in a repository:** the ticket needs a `repo:<name>` tag (or Claude asks which repository),
you need permission to edit work items, create branches, contribute and open pull requests, and the repository
should have an `.ipayout.json` with its test commands (see [COMPANY_SETUP.md](COMPANY_SETUP.md)). Check commands
run in `cmd.exe` on Windows and `sh` on macOS/Linux — use commands that work on your team's systems (for example
`dotnet test`, `npm test`).

## Optional: Claude in Chrome

ipayout does not need it. If you want Claude to work in your Chrome browser for other tasks: install
[Claude from the Chrome Web Store](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn),
sign in to it with your Claude account, and connect it to Claude (in a terminal session: `/chrome`).
`/ipayout:setup` shows whether it is connected.

## If something goes wrong

Run **`/ipayout:setup`** first — it finds most problems and says what to do. Common ones:

| You see | Do this |
|---|---|
| "ipayout is not ready on this computer" when a session starts | Follow the message, or run `/ipayout:setup`. |
| "Connection closed", or the ipayout tools are missing | Install Node.js (step 1), then restart Claude (step 2). |
| No sign-in window | Run `/ipayout:setup`; it downloads and reconnects the Azure DevOps connection. On Linux a desktop browser must be the default browser. |
| Sign-in waits and nothing happens (Windows) | Update to 5.7.2 or later: the sign-in then always opens in the browser (check the taskbar). Press Stop and run `/ipayout:start` again. |
| "organization name" / "Failed to fetch tenant" | The organization setting is wrong (step 4). |
| The sign-in asks for **admin approval** | Your company must approve it once — ask your Microsoft Entra admin. |
| "personal account" | Sign in with your work account. |
| Proxy, network or **certificate** errors | Ask IT for the proxy address or the company root certificate; `/ipayout:setup` shows the exact commands. |
| "Filename too long" (Windows) | Update the plugin to 5.7.0 or later. |
| Antivirus quarantines or locks a plugin file | Update the plugin to 5.7.1 or later. If it still happens, ask IT to allow Claude's plugin folder (`.claude/plugins` in your home folder). |
| A ticket disappears from the board while Claude works on it | The board has no column for its new state (e.g. only *Open* and *Done*). Board settings → Columns → add **In Progress** mapped to that state (and **In Review** for the review state). `/ipayout:admin` gives the clicks. |
| Your project is missing from the list | Ask the project admin to give you access. |
| "Blocked by i-payout guard" | A safety rule stopped an action — that is intended. Claude explains which one. |

## Updating and removing

- **Update:** update the marketplace and the plugin from the Plugins screen (terminal:
  `/plugin marketplace update ipayout-tools`), then restart Claude.
- **Remove:** uninstall **ipayout** from the Plugins screen (terminal: `/plugin uninstall ipayout@ipayout-tools`).
  The plugin keeps run records in `.ipayout` in your home folder, and temporary ticket copies in `.ipayout` inside
  your work folder or in `ipayout-work` in your home folder; delete them if you no longer need them.

## Data rules

Keep card data, customer personal information and secrets out of tickets and repositories used with Claude. Projects
in PCI-DSS scope need your compliance team's approval first.
