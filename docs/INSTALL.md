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
| Claude (desktop app, terminal or VS Code) | Yes | Claude Code 2.1.119 or later (keep it updated). The desktop app exists for Windows and macOS; on Linux use the terminal or VS Code. |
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
**Work mode** — keep `ask` (only critical questions, one click for the plan and one for the delivery; `deduce` =
fully automatic — you can switch any time with `/ipayout:mode`). Leave **Microsoft Entra tenant** empty unless the sign-in later picks the wrong
company (guests, people in several tenants): then enter the tenant your admin gives you. Then restart Claude again
(step 2).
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
4. **Pick a ticket from the dropdown** that follows: the recommended ticket first, then two more and "New ticket" —
   each with a short title of what it is about. One click starts the work. Or use the commands:

| Command | What it does |
|---|---|
| `/ipayout:board` | Your tickets, unassigned ones (also Tasks and items the board hides) and what needs attention |
| `/ipayout:ticket 123` | Takes ticket 123 to a draft pull request. Without a number: a dropdown, recommended ticket first, each with a short title |
| `/ipayout:new <change>` | Creates a new work item in the ticket format below (Claude writes it, asks only critical values, you approve the draft with one click), then implements it |
| `/ipayout:triage` | Suggests the right state for every open work item; after you approve, Claude sets them |
| `/ipayout:board-setup` | Reads the team board and adds a missing **Doing** or **PR** column (one click; existing columns never change) |
| `/ipayout:pr-fix <repo> <pr>` | Handles review comments and a failed build on a pull request |
| `/ipayout:mode [ask\|deduce]` | How much Claude asks: `ask` (default — only critical questions, one click each for plan and delivery) or `deduce` (fully automatic — at most 2 questions, approvals automatic) |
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
| Tag | `repo:<repository>` | `repo:payments-api` |

Vague criteria ("works", "is fixed", "faster") are refused. With `/ipayout:new`, Claude writes the criteria from
your words and you accept them with the draft (one click). Money, fees, limits and rounding always with exact values
— never guessed. Admins can add this format as an Azure
Boards template (`/ipayout:admin`; text: `plugins/ipayout/templates/ticket-template.md`). A ticket that misses parts:
the clarifier names them, fills minor gaps as assumptions, and asks only critical ones.

## Your board

Claude follows the team board — **Open → Doing → PR → Done**: work starts → the **Doing** column's state (e.g.
Development); the pull request opens → the **PR** column's state (e.g. Code Review); a person merges → **Done**
(keep "Complete associated work items after merging" checked). More columns and states are followed as they are. A
board without Doing or PR: `/ipayout:board-setup` adds the column with one click (Team or Project Administrator);
existing columns never change.

## What happens on a ticket

1. Claude **claims the ticket at once** (assigned to you, tag `claude-active`), so nobody else starts it. A
   **clarifier** agent then researches the ticket: the repository, the code it is about, and an answer to each open
   question — from evidence, or for minor points a decision that the plan lists as an assumption (Deny at plan
   approval to change it). You are asked only **critical** questions that stay unclear — money, security,
   compliance, data, the wrong repository, an unclear purpose — at most 3, usually none. Each has **Ask the ticket
   author**. If you choose it, Claude posts one comment that @mentions the
   ticket's creator — **Azure DevOps emails them** — tags the ticket `needs-info` and waits. Claude tells you if the
   address was not found (then nobody was emailed). The author answers in the ticket's Discussion; `/ipayout:board`
   shows 💬, and `/ipayout:runs <run> resume` reads the answer and continues.
2. It writes a plan (and warns if other open pull requests change the same files); a **critic** challenges it;
   **you approve with one click** in Claude Code's prompt.
3. A ticket branch is created and the ticket moves to *in progress*.
4. The code is copied into a temporary folder, changed, and the repository's checks are run.
5. An independent **reviewer** checks the code (up to 3 fix rounds); the critic checks the result; **you approve
   delivery with one click** — the prompt shows the files, checks, review and the reviewers Claude will add.
6. The reviewed files are committed to the branch, a **draft pull request** is opened, and the ticket moves to
   *In Review*. Claude never merges.

Payout code (folders your team marks in `.ipayout.json`) always gets your explicit approval and a `payout-code` label.

## Where to see what changed (everyone)

- **In the pull request:** the change record `changes/<requester>/<date>-wi<id>.md` — who asked, the plan, who
  approved and when, every check with its result, the review rounds and a timeline.
- **On the ticket:** the run's audit record as an attachment (also when a run was blocked or cancelled).
- **`/ipayout:history`:** every request in your project, by requester, read from Azure Repos.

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
| The sign-in picks the wrong company | Set the plugin option **Microsoft Entra tenant** (ask your admin), restart Claude. |
| A ticket stays assigned to you with `claude-active` after you stopped | `/ipayout:runs <run> cancel` releases it (within 15 minutes); later, remove the tag on the board. |
| "plugin updated … while Claude was running" | Quit Claude completely and open it again. |
| "line endings changed" | An editor switched the file between Windows (CRLF) and Unix (LF) line endings; keep the original. |

## Updating and removing

- **Update:** update the marketplace and the plugin from the Plugins screen (terminal:
  `/plugin marketplace update ipayout-tools`), then restart Claude.
- **Remove:** uninstall **ipayout** from the Plugins screen (terminal: `/plugin uninstall ipayout@ipayout-tools`).
  The plugin keeps run records in `.ipayout` in your home folder, and temporary ticket copies in `.ipayout` inside
  your work folder or in `ipayout-work` in your home folder; delete them if you no longer need them.

## Data rules

Keep card data, customer personal information and secrets out of tickets and repositories used with Claude. Projects
in PCI-DSS scope need your compliance team's approval first.
