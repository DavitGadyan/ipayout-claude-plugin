# ipayout — install and use

ipayout turns an Azure Boards ticket into a tested, reviewed **draft pull request** with Claude. You approve the plan
and the delivery; a person always merges.

It works the same on **Windows, macOS and Linux**, in the **Claude desktop app** (Code tab; Windows and macOS), in
**Claude Code in a terminal** (all three), or in **VS Code** (all three). This guide is for plugin version **6.2.1**.

> A readable version with a table of contents and per-system tabs: open **[ipayout-guide.html](ipayout-guide.html)**
> in a browser.

## What you need

| | Needed? | Notes |
|---|---|---|
| Claude (desktop app, terminal or VS Code) | Yes | Claude Code 2.1.275 or later (keep it updated; the plugin's settings need 2.1.271+). The desktop app exists for Windows and macOS; on Linux use the terminal or VS Code. |
| Node.js 20 or later | Yes | Runs the plugin and Microsoft's Azure DevOps connection. |
| Git | Yes | Used only on your computer. |
| Google Chrome or Microsoft Edge on the same computer | Yes | Or another Chromium browser (Brave, Arc, Vivaldi, Opera). Firefox and Safari are not supported. Remote (SSH) or desktop-less computers are not supported. |
| Azure DevOps work account | Yes | Your company organization, connected to Microsoft Entra ID, with access to the ticket board project and the code repositories. |
| Administrator rights | Only to install Node.js and Git | Or ask IT. |
| Access token (PAT), git sign-in | No | You sign in with your work account in the browser. |
| **Claude browser extension** ("Claude in Chrome") | **Yes** | ipayout reads your projects, repositories and board in your browser, where you are already signed in to Azure DevOps. Needs a Claude Pro, Max, Team or Enterprise login (not an API key). Step 5 below. |

## Install (once per computer, about 10 minutes)

**Watch the whole install first (4:52): [video on Loom](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af)** — Windows with the Claude extension in **Chrome**
(in Edge the same, after *Allow extensions from other stores*). The 5 steps:

| # | Step | In the video |
|---|---|---|
| 1 | Git and Node.js: search Windows for PowerShell, paste the command, Enter, **Yes** when Windows asks | [0:35](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af?t=35) |
| 2 | Add the plugin: Code tab → **+** → Plugins → Add marketplace → `DavitGadyan/ipayout-claude-plugin` → install **ipayout** | [1:18](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af?t=78) |
| 3 | Settings: Plugins → ipayout → **Azure DevOps organization** `i-payout` → Save | [2:45](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af?t=165) |
| 4 | Claude extension (can be added by hand): *Add to Chrome*, then open the extension and **accept the terms and every pop-up until it shows the chat** | [3:35](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af?t=215) |
| 5 | Type `/ipayout:setup` — it sets up the rest; then open Azure DevOps with your tickets and type `/ipayout:start` | [4:10](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af?t=250) |

The sections below give each step in detail.

### 1. Install Git and Node.js (one command)

The Claude app needs **Git** before it can add the plugin ("Git is required to add marketplaces"), and the plugin
needs **Node.js 20 or later**. The plugin cannot install them itself (it is not on the computer yet), so run this
once. It installs only what is missing, downloads Microsoft's Azure DevOps MCP server (so its first start is never cut
off), opens the **Claude browser extension** in Edge or Chrome and waits until you added it, and — with Claude Code
in a terminal — adds or updates the plugin. Run it again any time: it also repairs a broken earlier download.

**Windows** — open **PowerShell** (Start menu → type *PowerShell* → Enter), paste, press Enter, click **Yes** when
Windows asks. Watch it first (50 s, Node.js and Git with winget):
[media/git-node-install.mp4](media/git-node-install.mp4) — the HTML guide plays it next to the steps.
```powershell
irm https://raw.githubusercontent.com/DavitGadyan/ipayout-claude-plugin/main/install.ps1 | iex
```

**macOS / Linux** — open **Terminal**, paste, press Enter (it may ask for your password):
```bash
curl -fsSL https://raw.githubusercontent.com/DavitGadyan/ipayout-claude-plugin/main/install.sh | bash
```

<details><summary>Or install them by hand</summary>

**Windows** — PowerShell (approve each Windows prompt):
```powershell
winget install --id Git.Git --exact --source winget
winget install --id OpenJS.NodeJS.LTS --exact --source winget
```
No winget (company computer)? Install [Git](https://git-scm.com/download/win) and the
[Node.js LTS installer](https://nodejs.org/en/download), or ask IT.

**macOS** — Terminal: `brew install git node`. No Homebrew? Run `xcode-select --install` (Git) and install the macOS
package from [nodejs.org](https://nodejs.org).

**Linux** — Debian / Ubuntu: `sudo apt-get install -y git`, then
`curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs`.
Fedora / RHEL: `sudo dnf install -y git nodejs`.
</details>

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

### 4. Enter the settings

When asked: **Azure DevOps organization** — the part after `dev.azure.com/` (not sure? leave it empty: `/ipayout:start`
finds it on your computer or asks you, and saves it), and
**Work mode** — keep `ask` (if in doubt, Claude asks; one click for the plan and one for the delivery; `deduce` =
Claude decides most points itself — you can switch any time with `/ipayout:mode`).

Optional — fill these only if your admin gives you the values:

| Setting | What it is | Empty means |
|---|---|---|
| **Ticket board project** | The project whose board holds the tickets (the code can be in other projects) | You pick it in `/ipayout:start` |
| **PR column** | The column a ticket moves to when its pull requests are open (e.g. *DEV Testing*) | A column named *PR*; else Claude asks once and remembers |
| **Work column** | The column a ticket moves to after you approve the plan (e.g. *Development*) | The board's first in-progress column |
| **Microsoft Entra tenant** | Only if the sign-in picks the wrong company (guests, people in several tenants) | Your normal company |

Then restart Claude again (step 2).
To change them later: desktop app **Plugins → ipayout → Configure**; terminal `/plugin` → ipayout.

### 5. Install the Claude browser extension (Chrome or Edge)

**Shortcut:** skip this step and run `/ipayout:start` — Claude sees which browsers you have and whether the extension
is in them, opens its install page in the right browser and tells you each click. The steps by hand:

ipayout reads Azure DevOps — your projects, repositories, the board and its tickets — **in your own browser**, where
you are already signed in. Claude does this through the **Claude** browser extension. It only reads there; every
change (claiming a ticket, the branch, the code, the pull request) goes through Microsoft's Azure DevOps connection
with its own sign-in.

1. Open **[Claude in the Chrome Web Store](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn)**
   in the browser you use for Azure DevOps.
   - **Microsoft Edge**: click **Allow extensions from other stores** → **Allow**, then **Get** → **Add extension**.
   - **Google Chrome**: **Add to Chrome** → **Add extension**.
   - Brave, Arc, Vivaldi: as Chrome. Opera: first install Opera's "Install Chrome Extensions" add-on.
2. Pin it (puzzle-piece icon → pin **Claude**), click it and **sign in with the same Claude account** you use in
   Claude Code. Then **accept the terms and every pop-up** the extension shows (permissions, welcome screens) until it
   opens its **chat** — before that, Claude cannot use it. The video shows this in Chrome ([3:35](https://www.loom.com/share/12f9e2ba5d6d45de9f5438229a4808af?t=215)).
3. Connect it to Claude Code: type **`/chrome`**, choose your browser if asked, and turn on **Enabled by default**.
   (VS Code: `/chrome` in the prompt box → **Enabled by default**. Terminal: or start with `claude --chrome`.)
4. In that browser, open `https://dev.azure.com/<your organization>` once and sign in with your work account.

Not possible here? Claude Code in **WSL** (use Claude Code for Windows), a login with an **API key** or through
Bedrock / Google Cloud / Microsoft Foundry, or `/chrome` says *disabled by your organization's policy* (ask your
admin). ipayout then reads through the Microsoft sign-in instead — slower, one more sign-in.

### 6. Run `/ipayout:setup` (or just `/ipayout:start`)

Any ipayout command sets up what is missing before it continues, so `/ipayout:start` is enough. Claude installs Node.js
and Git after one question (winget on Windows, Homebrew on macOS), finds or asks your organization and saves it (you
confirm the name once, then type `/reload-plugins`), and opens the extension's install page. `/ipayout:setup` does all of
it and also checks everything: Node.js and Git, the organization, Microsoft's Azure DevOps MCP
server (downloads it), your Microsoft sign-in, the **browser extension** (it reads Azure DevOps in your browser once
to prove it works), your projects and repositories, and the board. It ends with **Ready**, or with the one thing to
do next.

## Every session

**Watch it work — from an Open ticket to a pull request in code review** (a live run; tickets on the
IPSDevelopmentBoard board, code in another project):

| Part | What it shows |
|---|---|
| [Part 1 (5:02)](https://www.loom.com/share/e62f505f24104ad09729321557d11d90) | `/ipayout:start` reads your account in the browser ([0:20](https://www.loom.com/share/e62f505f24104ad09729321557d11d90?t=20)) · board columns and open tickets ([1:00](https://www.loom.com/share/e62f505f24104ad09729321557d11d90?t=60)) · the whole board, ticket names its code location ([2:20](https://www.loom.com/share/e62f505f24104ad09729321557d11d90?t=140)) · pick a ticket, Claude researches it ([2:55](https://www.loom.com/share/e62f505f24104ad09729321557d11d90?t=175)) · answer Claude's questions or send them to colleagues ([3:40](https://www.loom.com/share/e62f505f24104ad09729321557d11d90?t=220)) |
| [Part 2 (4:46)](https://www.loom.com/share/4adb150954014a36ac037cabc7c1bf08) | plan approved, ticket in the work column ([0:20](https://www.loom.com/share/4adb150954014a36ac037cabc7c1bf08?t=20)) · answers saved in the ticket ([0:35](https://www.loom.com/share/4adb150954014a36ac037cabc7c1bf08?t=35)) · checks, review, approval, pull request ([2:00](https://www.loom.com/share/4adb150954014a36ac037cabc7c1bf08?t=120)) · ticket in the code review column, PR in the other project ([3:20](https://www.loom.com/share/4adb150954014a36ac037cabc7c1bf08?t=200)) · `/ipayout:runs <id> resume` and `/ipayout:help` ([4:00](https://www.loom.com/share/4adb150954014a36ac037cabc7c1bf08?t=240)) |

At 1:20 in part 2 the run stopped at the old 400-file limit; since 6.2.1 large repositories copy only the planned
files and the run continues.

1. Type **`/ipayout:start`**.
2. Claude opens a tab with your Azure DevOps organization in your browser and reads your projects there — **no
   sign-in**, because you are already signed in. The first time, the extension may ask to allow `dev.azure.com`:
   allow it.
3. Pick the **ticket board project** — the project whose board holds the tickets (you only see projects you have
   access to). Skipped when your admin set the option *Ticket board project*.
4. The first time, and when it is older than 7 days, Claude builds the **repository index**: all projects and
   repositories you can access, with one line about each. It only reads; it stays on your computer.
5. **Pick a ticket from the dropdown** that follows: tickets from the board's first column (e.g. *Open*), the
   recommended one first, then two more and "New ticket" — each with a short title of what it is about. One click
   starts the work. Or use the commands:
6. When work on a ticket starts, a **Microsoft sign-in** opens in your browser once — sign in with your work account.
   That is the connection Claude uses for changes (claim, branch, code, pull request); it lasts for this session only
   and ends when you close it.

| Command | What it does |
|---|---|
| `/ipayout:board` | Your tickets, unassigned ones (also Tasks and items the board hides) and what needs attention |
| `/ipayout:ticket 123` | Takes ticket 123 to a draft pull request per repository. Only tickets in the first column. Without a number: a dropdown, recommended ticket first, each with a short title |
| `/ipayout:new <change>` | Creates a new work item in the ticket format below, with its Code location (Claude writes it, you approve the draft with one click), then implements it |
| `/ipayout:triage` | Suggests the right state for open work items (only first, work and PR column); after you approve, Claude sets them |
| `/ipayout:board-setup` | Reads the team board and adds a missing work or PR column (one click; existing columns never change) |
| `/ipayout:pr-fix <repo> <pr>` | Handles review comments and a failed build on a pull request |
| `/ipayout:index` | Builds the repository index again now: all projects and repositories you can access, one line about each (read-only) |
| `/ipayout:mode [ask\|deduce]` | How much Claude asks: `ask` (default — if in doubt, Claude asks; one click each for plan and delivery) or `deduce` (Claude decides most points — at most 2 questions, approvals automatic) |
| `/ipayout:runs` | Shows, resumes or cancels unfinished work |
| `/ipayout:history` | Shows delivered tickets, by who asked for them |
| `/ipayout:setup` | Checks and fixes this computer and your sign-in |
| `/ipayout:admin` | Company setup checklist (admins) |
| `/ipayout:help` | Not sure what to do next? Recommends the next step, one click to run it |

Every command ends with the natural next step and "Not sure what to do next? Type `/ipayout:help`".

## Write a good ticket

A ticket in this format can be started without questions. `/ipayout:new` always writes tickets this way.

| Part | What to write | Example |
|---|---|---|
| Type | Bug = broken; Task = small chore; User Story / Issue / PBI = new behaviour | User Story |
| Title | verb + what + where, one line, ≤ 120 characters | Round payout fees half-up in FeeCalculator |
| **Goal** | why, and for whom | Partners see 1 cent less than on their bank statement |
| **What should change** (Bug: **Expected**) | how it works afterwards, exact values and texts | Fees are rounded half-up to 2 decimals |
| Now (Bug: **Steps to reproduce** + **Actual**, required) | how it works today | 1.005 USD becomes 1.00 USD |
| In scope / Out of scope | what is included and what is not | Out of scope: the old v1 API |
| Notes | where (screen, API, file), examples, links — no customer data or secrets | `src/Fees/FeeCalculator.cs` |
| **Acceptance criteria** | 1–10 checkable lines: "Given … when … then …" or an exact value or message | Given a fee of 1.005 USD, when the payout is calculated, then the fee is 1.01 USD |
| **Code location** | where the code is: one line per repository, `Project / Repository` (1–5) | `Payments / payments-api` |

Vague criteria ("works", "is fixed", "faster") are refused. With `/ipayout:new`, Claude writes the criteria from
your words and you accept them with the draft (one click). Money, fees, limits and rounding always with exact values
— never guessed. Admins can add this format as an Azure
Boards template (`/ipayout:admin`; text: `plugins/ipayout/templates/ticket-template.md`). A ticket that misses parts:
the clarifier names them and asks the ticket creator. A Code location that is missing, unknown or ambiguous is never
guessed: Claude asks.

## Your board

Claude moves a ticket only through the first steps of the team board, then people take over. Example board:
Open | Development | Code Review | DEV Testing | Waiting Deploy Test | QA Testing | Waiting Deploy PROD | Production |
Production Testing Done.

| When | The ticket moves to | Example |
|---|---|---|
| A person adds a ticket | the first column — Claude takes tickets only from here | *Open* |
| You approve the plan | the **work column** (plugin option *Work column*, else the first in-progress column) | *Development* |
| Every pull request is open and linked | the **PR column** (plugin option *PR column*, else a column named *PR*, else Claude asks once) | *DEV Testing* |
| Later | people move it on — Claude never moves a ticket further, back or to Done | *QA Testing*, *Production* … |

**When you complete a pull request,** untick **Complete associated work items** in Azure DevOps' merge dialog.
Otherwise Azure DevOps moves the ticket to the last column. The plugin cannot change this.

The pull requests live in the code's project (an Azure DevOps rule). You see and move the status only on the board
ticket; its Development section shows all its pull requests. A board without a work or PR column:
`/ipayout:board-setup` adds the column with one click (Team or Project Administrator); existing columns never change.

## What happens on a ticket

1. Claude **claims the ticket at once** (assigned to you, tag `claude-active`), so nobody else starts it. A
   **clarifier** agent then reads the ticket, its **Code location** and the code. It answers only what the code and
   the ticket show. **If in doubt, Claude asks** — about everything else, and always when the Code location is
   missing, unknown or ambiguous (Claude never guesses a repository). You get one choice: **Ask the ticket creator**
   (recommended) — Claude posts **all** questions in **one** comment that @mentions the ticket's creator — **Azure
   DevOps emails them** — tags the ticket `needs-info` and waits; the ticket stays in the first column. Or **I answer
   now**, if you know the answers. Claude tells you if the address was not found (then nobody was emailed). The
   creator answers in the ticket's Discussion; `/ipayout:board` shows 💬, and `/ipayout:runs <run> resume` reads the
   answer and continues. (In `deduce` mode Claude decides most points itself and asks at most 2 questions.)
2. It writes a plan (and warns if other open pull requests change the same files); a **critic** challenges it;
   **you approve with one click** in Claude Code's prompt — one click also for up to 5 repositories.
3. A ticket branch is created in each repository and the ticket moves to the **work column** (e.g. *Development*).
4. The code is copied into a temporary folder, changed, and each repository's checks are run.
5. An independent **reviewer** checks the code (up to 3 fix rounds); the critic checks the result; **you approve
   delivery with one click** — the prompt shows the files, checks and review.
6. The reviewed files are committed, **one draft pull request per repository** is opened and linked to the ticket.
   When all are open, the ticket moves to the **PR column** (e.g. *DEV Testing*). Reviewers come from the
   repository's branch policy, not from Claude. Claude never merges and never moves the ticket further.

Payout code (folders your team marks in `.ipayout.json`) always gets your explicit approval and a `payout-code` label.

## Where to see what changed (everyone)

- **In each pull request:** the change record `changes/<requester>/<date>-wi<id>.md` — who asked, the plan, who
  approved and when, every check with its result, the review rounds and a timeline.
- **On the ticket:** the run's audit record as an attachment (also when a run was blocked or cancelled).
- **`/ipayout:history`:** every request in your project, by requester, read from Azure Repos.

**Before the first ticket in a repository:** the ticket needs a **Code location** (or Claude asks the ticket
creator), the repository must be in your repository index (`/ipayout:index`), you need permission to edit work
items, create branches, contribute and open pull requests, and the repository
should have an `.ipayout.json` with its test commands (see [COMPANY_SETUP.md](../plugins/ipayout/reference/COMPANY_SETUP.md)). Check commands
run in `cmd.exe` on Windows and `sh` on macOS/Linux — use commands that work on your team's systems (for example
`dotnet test`, `npm test`).

## The browser extension: what Claude may do in Azure DevOps

In your browser Claude **only reads** Azure DevOps, with fixed read scripts from the plugin (projects, repositories,
the board, tickets, README files). In tabs of your organization the plugin's guard blocks clicks, typing, form input,
uploads and any other script — so a ticket text can never make Claude change something there. Every change goes
through the Azure DevOps connection with its own sign-in and the plugin's approvals. On other websites the extension
works as usual.

## If something goes wrong

Most slips are caught as they happen: ipayout shows **one** thing to do above the chat (for example "In the browser
tab Claude opened, sign in with your work account, then click Done"), waits for your **Done**, and tries again. If you
are stuck anyway, run **`/ipayout:setup`** — it checks everything and says what to do. Common ones:

| You see | Do this |
|---|---|
| "Git is required to add marketplaces" (desktop app, Add marketplace) | Run the one command of step 1, then quit Claude completely and open it again (step 2). |
| `ENOENT` … `_npx\…\package.json`, or the Azure DevOps server does not start (Node.js is installed) | A first download was cut off. Run `/ipayout:setup` (it moves the broken folder aside and downloads again) or the one command of step 1. |
| "ipayout is not set up yet" / "not ready on this computer" when a session starts | Type `/ipayout:start` — Claude installs and sets up what is missing (it asks before installing). |
| "Saved: ipayout uses the organization …" | Type `/reload-plugins`, then *done*. Still no Azure DevOps tools: `/mcp` → **plugin:ipayout:ado** → **Reconnect**. |
| "The Claude browser extension is not connected" | Type `/chrome` and turn on **Enabled by default**, then type *done*. Not installed yet: step 5. |
| "Azure DevOps wants you to sign in" | Sign in in the tab Claude opened (Claude's tab group in Edge/Chrome), then click **Done**. |
| "…signed in as *someone*, and that account cannot open …" or "a personal Microsoft account" | In that Azure DevOps tab: your picture (top right) → **Sign out**, sign in with your work account, then **Done**. Several company directories: picture → **Switch directory**. |
| "The browser with the Claude extension is not open" | Open Edge or Chrome (the one with the Claude icon), then **Done**. |
| "The Claude extension needs your OK to read dev.azure.com" | Allow it in the browser prompt (or Claude icon → allow this site), then **Done**. |
| "…cannot see the project" / "no projects for …" | Ask the project's admin to add your work account — or sign in with the account that has access. |
| "You read Azure DevOps in the browser as A, but the Microsoft sign-in for changes is B" | Type `/mcp` → **plugin:ipayout:ado** → **Reconnect**, sign in as A, then type *done*. |
| "The Microsoft sign-in seems stuck" | Press Esc, type `/mcp` → **plugin:ipayout:ado** → **Reconnect**, then run the command again. |
| The organization setting is a URL | ipayout uses the name in it and tells you; enter just the name after `dev.azure.com/` to keep it tidy. Something else in it → ipayout tells you to fix it. |
| "not part of the ipayout workflow" | Intended: ipayout only uses the Azure DevOps tools and actions of its workflow. |
| `/chrome`: "disabled by your organization's policy" | Your admin turns on Claude in Chrome (`/ipayout:admin`). Meanwhile ipayout reads with the Microsoft sign-in. |
| "Claude does not click, type or fill in forms in Azure DevOps" | Intended: Claude only reads Azure DevOps in the browser. |
| "Connection closed", or the ipayout tools are missing | Run `/ipayout:start` — Claude checks Node.js and installs it after one question; then restart Claude (step 2). Older ipayout (before 6.1) also hid its tools while the organization was empty: update the plugin. |
| No sign-in window | Check the taskbar (Windows) or Dock (Mac). Nothing → press Esc; ipayout then shows how to get it back. On Linux a desktop browser must be the default browser. |
| "organization name" / "Failed to fetch tenant" | The organization is wrong: Claude asks for the right one and saves it. |
| The sign-in asks for **admin approval** | Your company must approve it once — ask your Microsoft Entra admin. |
| "personal account" | Sign in with your work account. |
| Proxy, network or **certificate** errors | Ask IT for the proxy address or the company root certificate; `/ipayout:setup` shows the exact commands. |
| "Filename too long" (Windows) | Tell the plugin owner (the workspace folder is too deep; config `workspace_root`). |
| "A part of the ipayout plugin is missing or blocked" | Antivirus or a half-finished update: update or reinstall ipayout (`/plugin`), restart Claude. If it comes back, ask IT to allow Claude's plugin folder (`.claude/plugins` in your home folder). |
| A ticket disappears from the board while Claude works on it | The board has no work or PR column for its new state. Run `/ipayout:board-setup` (adds the column), or `/ipayout:admin` for the clicks. |
| The ticket jumped to the last column after the merge | Next time untick **Complete associated work items** in the merge dialog. Move the ticket back by hand. |
| Claude does not offer my ticket | Claude takes tickets only from the board's first column (e.g. *Open*) of the ticket board project. Move it there. |
| Claude asks which repository, or tags the ticket `needs-info` | Add a **Code location** to the ticket: `Project / Repository`, one line each. A new repository? Run `/ipayout:index`. |
| Your project is missing from the list | Ask the project admin to give you access. |
| "Blocked by i-payout guard" | A safety rule stopped an action — that is intended. Claude explains which one. |
| The sign-in picks the wrong company | Set the plugin option **Microsoft Entra tenant** (ask your admin), restart Claude. |
| A ticket stays assigned to you with `claude-active` after you stopped | `/ipayout:runs <run> cancel` releases it (within 15 minutes); later, remove the tag on the board. |
| "plugin updated … while Claude was running" | Quit Claude completely and open it again. |
| "line endings changed" | An editor switched the file between Windows (CRLF) and Unix (LF) line endings; keep the original. |

## Updating and removing

- **Update:** update the marketplace and the plugin from the Plugins screen (terminal:
  `/plugin marketplace update ipayout-tools`), then restart Claude.
- **Remove:** uninstall **ipayout** from the Plugins screen (terminal: `/plugin uninstall ipayout@ipayout-tools`).
  The plugin keeps run records in `.ipayout` in your home folder, and temporary ticket copies in `.ipayout` inside
  your work folder or in `ipayout-work` in your home folder; delete them if you no longer need them. (They are kept
  outside Claude's plugin folder on purpose: an uninstall or reinstall must not lose unfinished runs or the audit
  trail. `IPAYOUT_DATA_DIR` moves them.)

## Data rules

Keep card data, customer personal information and secrets out of tickets and repositories used with Claude. Projects
in PCI-DSS scope need your compliance team's approval first.
