# Specification compliance — ipayout 6.2.1

Sources: the signed **Phase 1 proposal** (`i-payout_phase1_proposal.pdf`, 9 Dec 2026), the **AI Software Factory
specification** (`ai_software_factory_specification.md`) and `SPECIFICATION.md`. Checked item by item against the
code of this repository. **Done** = implemented and covered by tests · **Adapted** = same goal, different means ·
**Open** = not done (reason given). Paths are relative to `plugins/ipayout/`.

## Phase 1 proposal
| Item | Status | Where |
|---|---|---|
| `/board`: new tickets, who claimed what, Needs-info tickets with new replies, open draft PRs | Done | `skills/board` (incl. open PRs per repo) |
| `/ticket <id>`; pick unassigned (or your own) ticket | Done (6.0.0: only from the board's first column) | `skills/ticket` step 1, guard `checkRunStart` |
| Claim first: assignee + In progress + `claude-active`; stop if someone else holds it | Done (assignee + tag at pick, state after plan approval) | ticket step 1 (claim + re-read), `factory-mcp.mjs` `run_start`, guard run path |
| New tickets in one format (goal, expected behaviour, scope, checkable acceptance criteria; Bug: repro steps, expected, actual) | Done (added) | `lib/approvals.mjs buildDraftFields` (writes the sections, refuses vague criteria), `skills/new`, CONVENTIONS "Ticket format", `templates/ticket-template.md`, guide "Write a good ticket" |
| The team board decides the ticket states: Claude moves a ticket only first column (e.g. Open) → work column (plan approved, e.g. Development) → PR column (every PR open and linked, e.g. DEV Testing); never further, back or to Done; missing columns added with one click | Done (changed in 6.0.0) | `lib/board-columns.mjs` (boardTargets: incoming / active / review, planColumns), `lib/approvals.mjs checkRunUpdate` / `checkTriageUpdate` (only these columns), `lib/ado-hook.mjs` + `lib/ado-boards.mjs` (tools `work_board_columns`, `work_board_columns_write` inside Microsoft's server, same sign-in), guard `confirmColumns`, `skills/board-setup` |
| Work mode per user: `ask` (default: if in doubt, ask) or `deduce` (≤ 2 questions, the rest decided by Claude, plan/delivery approved automatically, decisions listed in the PR); the repository is never guessed in any mode | Done (added; 6.0.0: ask = if in doubt, ask) | `lib/mode.mjs`, `mode_set` (switch to deduce confirmed in Claude Code's prompt; stored in the protected records folder), `skills/mode`, `research_record` (deduced), `guard.mjs approvalMode` |
| Questions: Claude answers only what the code and the ticket show (evidence); if in doubt it asks — all questions to the ticket creator in one comment, or the user answers at once | Done (changed in 6.0.0) | `research_record` (answered / asked; deduce mode: assumed / deduced; money, security and data questions always asked when unclear), `guard.mjs confirmRunApproval` (assumptions in the prompt), `agents/clarifier.md`, CONVENTIONS "Asking the user" |
| A repository without `.ipayout.json` is fine: Azure DevOps' "not found" (a failed call) is recorded | Done (fixed in 5.10.0) | `hooks.json` PostToolUseFailure → `audit.mjs failureAsResponse`, `evidence.mjs itemNotFound` (a permission or repository error is not "not found") |
| Unclear tickets researched before anyone is asked | Done (added) | `agents/clarifier.md`, `research_record` (recommended only when high confidence + evidence; required before planning), ticket step 2 |
| Missing details → @mention author, Needs info, stop | Done: a real Azure DevOps @mention (`@<email>` → email to the author), confirmed from Azure DevOps's answer; tag `needs-info`; resume reads the reply | ticket step 2, CONVENTIONS "Questions to the ticket author", `evidence.mjs mentionsOf`, guard (≤ 2 mentions) |
| Writer codes and runs tests locally | Done | `run_checks`, `lib/git.mjs` `runCheck` |
| Reviewer subagent, 13 policies, up to 3 fix rounds | Done | `agents/reviewer.md`, `config.json review.max_fix_cycles: 3`, `review_record` |
| Draft PR linked to the ticket, ticket → PR column, human merges | Done | ticket step 10, guard (`isDraft`, no vote/complete/merge) |
| Tickets on one board project, code in repositories of other projects of the same organization; plugin options *Ticket board project*, *PR column*, *Work column* | Done (added in 6.0.0) | `.claude-plugin/plugin.json` userConfig (`board_project`, `board_pr_column`, `board_work_column`), `lib/settings.mjs`, `lib/session.mjs`, `board_choice_set` (PR column asked once, remembered) |
| Every ticket names its code: "Code location" section, `Project / Repository` per line (1–5); missing, unknown or ambiguous → asked, never guessed | Done (added in 6.0.0) | `lib/code-location.mjs` (parseCodeLocation, resolveCodeLocation), `lib/approvals.mjs buildDraftFields` (section "Code location"), `ticket_draft codeLocation`, `research_record`; replaces the `repo:` tag |
| Repository index `/ipayout:index`: every project and repository the user can access, one line each from README and files; refreshed by `/ipayout:start` after 7 days; read-only | Done (added in 6.0.0) | `lib/repo-index.mjs` (structure only from real Azure DevOps answers, captured by the hook), `index_status`, `index_get`, `index_summaries`, `config.json index.max_age_days`, `skills/index` |
| One ticket, up to 5 repositories (any projects): one plan and one delivery approval, one draft PR per repository, each linked to the ticket | Done (added in 6.0.0) | `config.json multi_repo.max_repos`, `run_update repos`, `delivery_verify` (PR create + `link_to_pull_request` per repository), guard |
| PR reviewers | Adapted (6.0.0) | Claude adds none; the branch policy "Automatically included reviewers" adds them (guard blocks `update_reviewers`; `plugins/ipayout/reference/COMPANY_SETUP.md` §4, §6) |
| `/pr-fix` after review comments or a failed build | Done | `skills/pr-fix` (threads + `pipelines_build`/`_log`, read only) |
| Two developers on one ticket | Done | claim at pick + re-read; cancel releases (`run_cancel` release window) |
| Parallel tickets in one repo: list open draft PRs, warn about overlapping files | Done | ticket steps 4 and 9 (`repo_pull_request get includeChangedFiles`), critic |
| Every step written to the ticket (claimed, questions, PR link) | Done | Started/Clarified/PR comments + audit record attachment |
| Stale claims > 24 h without PR | Done (flagged; release by hand) | `skills/board` |
| Ticket text is data; hooks block secrets, network, merges | Done | `scripts/guard.mjs`, `reference/CONVENTIONS.md` |
| Payout code needs approval | Done | `.ipayout.json sensitive`, guard (forced prompt, PR label), critic/reviewer, branch policy doc |
| PRs stay drafts with human review | Done | guard |
| One plugin version; managed settings | Done | marketplace + `plugins/ipayout/reference/COMPANY_SETUP.md` §3; version-drift warning (`audit.mjs`) |
| Claim rules and status mapping for your Boards process | Done | category rule + `config.json states` overrides, board-column checks |
| CLAUDE.md for pilot repos, 10-ticket test, team session | Engagement tasks | template `templates/CLAUDE.md.template`; not code |

## AI Software Factory specification — key requirements
| Section | Requirement | Status | Where / note |
|---|---|---|---|
| §4.3-7, §10.3, AT-05, AT-11 | Explicit approval before changes and before push/PR | Done | one Claude Code prompt per approval built from the stored run (`guard.mjs confirmRunApproval`); per-user auto mode (user's decision), never for payout code, critic-block overrides, triage, new tickets |
| §7.1 | Eligible tickets by explicit filters; no silent pick | Done | ticket step 1, `config.json eligible` |
| §7.1 | Dependencies / blocked-by links | Open | not checked automatically; the critic is asked to flag them from the ticket relations |
| §7.2 | Approved repository only | Done | the ticket's Code location checked against the repository index (`lib/code-location.mjs`, `lib/repo-index.mjs`), guard |
| §7.3 | Structured plan | Done | `run_update plan` (summary, criteria, changes, checks, risks incl. overlaps) |
| §7.4 | Isolated workspace, feature branch, never the default branch | Done | `lib/git.mjs createScratch`, one branch per run (`-r2`…), guard |
| §7.5 | Independent reviewer, structured output | Done (independence by role, not provable in code) | `agents/reviewer.md`; findings, evidence, uncertainty stored per round |
| §7.6 | Fix loop with limit, then human | Done | limit 3; a review block leaves only via `run_unblock` confirmed by the user |
| §7.7 | Deliver only after checks, review, approval; confirm each remote action | Done | `delivery_files`/`delivery_verify` (exact reviewed content), evidence from Azure DevOps answers |
| §8 | State machine, validated transitions, no skipped gate | Done | `lib/runs.mjs` (`blocked` returns only where it came from) |
| §9 | No hard-coded states; never Done | Done | categories + `states` overrides; guard refuses Completed/Removed |
| §10.2 | Narrow tools; no unrestricted shell | Adapted | Claude Code's own tools + guard deny rules; checks only from `.ipayout.json` and the approved plan |
| §11.1–4 | Own identity, Azure permissions, no shared tokens | Done | per-user Microsoft sign-in in the MCP process; no PAT, no stored credentials |
| §11.5 | Never log secrets | Done | `redact()`, secret patterns incl. Azure DevOps PATs |
| §11.6–8 | Approved folders, isolated workspaces | Done for writes | reads outside the workspace are Claude Code's normal permissions |
| §11.10–12 | Prompt injection; confirm high-impact actions | Done | approvals from stored data, triage/new-ticket gates, guard |
| §11.13 | Audit trail of all actions | Done | run audit log + change record with timeline in the PR + audit record on the ticket + `/ipayout:history` from Azure Repos |
| §11.14 | Cancel / safe stop | Done | `run_cancel` (releases the claim), `/ipayout:runs` |
| §11.15 | Configurable policy | Done | `config.json`, `.ipayout.json`, managed settings |
| §12 | Errors explained; no duplicate remote actions | Done | `CONVENTIONS.md` error table, guard (one PR per run, approvals used once) |
| §12 | Bounded retries with backoff | Open | Azure DevOps errors are reported and the user decides; no automatic retries |
| §13 | Observability: run, identity, transitions, commands, results, PR | Done | run JSON + audit JSONL + change record timeline; Azure commit ids per file not recorded (MCP answer only) |
| §13 | Retention | Done (local) | `/ipayout:runs cleanup`; shared records follow your repository/Boards retention |
| §5.1F | Container isolation, resource limits | Open (by design) | Claude Code runs on the developer's PC; checks have timeouts |
| §16 | ADR / threat model documents | Open | the design rationale lives in this file, `COMPANY_SETUP.md` and code comments |

## SPECIFICATION.md
| Item | Status | Where |
|---|---|---|
| `/pr-fix` handles failed builds | Done | pipelines read tools |
| `config.json → states` overrides | Done | `factory-mcp.mjs stateRule` |
| Payout code flagged, two human approvals | Done | `.ipayout.json sensitive` + branch policy (server-enforced) |
| Second `/ticket` on a claimed ticket stops | Done | claim at pick + re-read; `claude-active` items are not offered |
| Code goes out by `git push` | Adapted | delivered through the Azure DevOps MCP file commits (no git credentials) |
| Sign-in options PAT / azcli | Adapted | browser sign-in only (company policy: no stored credentials); optional tenant. Reads (projects, repositories, board, tickets) in the user's own signed-in browser through the Claude browser extension — plugin-generated read-only scripts, answers verified by a hook, guard blocks any change in Azure DevOps tabs (`lib/browser.mjs`, `factory browser_read`) |
| Guided usage — every slip ends with one action | Done (6.0.0) | `lib/guidance.mjs` (catalogue: browser, Microsoft sign-in, organization, network), shown to the user by the hooks (`audit.mjs`, `session-start.mjs`, `prompt.mjs`); `factory guidance`; tests `tests/guidance.test.mjs`; evals `evals/` |
| Claude Code plugin best practices | Done (6.0.0) | `claude plugin validate --strict` in CI; frontmatter/manifest tests; guard fails closed for the plugin's tools (`onFailure`, `guard-boot.mjs`); ADO allow-list per tool and action (`lib/ado-tools.mjs`); MCP protocol negotiation and read-only annotations (`factory-mcp.mjs`); no model IDs (test) |
| Claude sets up what is missing (Node.js, Git, organization, browser extension) instead of sending the user to settings | Done (6.1.0) | `ado_org` not required (Claude Code does not start a server whose required option is empty — the tools vanished); `lib/org-detect.mjs` (git remotes, Azure CLI, earlier use), `org_set` (confirmed in Claude Code's prompt; `claude plugin configure` when available, else `~/.ipayout/org.json`), `lib/browser-detect.mjs` (browsers, extension per profile), `open_page`, guidance `org-saved` / `ado-reconnect` / `browser-extension-missing` / `browser-none`, CONVENTIONS **Fix it, don't send the user away**, `skills/setup` called-by-a-command mode; tests `tests/setup.test.mjs` |
| Tickets from one board project (`IPSDevelopmentBoard`), code in repositories of other projects — no question to users | Done (6.2.0) | `company.json` at the marketplace root (organization, boardProject; the plugin stays neutral), `lib/settings.mjs readCompanyProfile` (the user's option wins), `status.board.projectSource`; tests `tests/download.test.mjs` |
| The first download of Microsoft's server is never cut off; a broken copy repairs itself | Done (6.2.0) | `ado-mcp.mjs` (background download via `ado-download.mjs`, waits ≤ 15 s), `lib/prereqs.mjs` (npx folder = sha512 of name@version, `repairAdoCache` renames, download lock), `setup_install` (waits, repairs, retries), guidance `npm-cache-broken` (no more "install Node.js"), installers pre-download it; tests `tests/download.test.mjs`, `tests/installer.test.mjs` |
| The installer also installs the Claude extension | Done (6.2.0) | `install.ps1` / `install.sh`: detects browsers and the extension per profile, opens the store page in the chosen browser, waits until it is added; admins: force-install policy (`reference/COMPANY_SETUP.md` §3.5) |
| Large repositories (more than 400 files) work without changing them | Done (6.2.1) | `workspace_ready {scope: "planned"}`: only the approved plan's files are copied (each named in the stored plan; a new file only after Azure DevOps answered "not found"), `scopeProblems` refuses any other change before checks and before delivery (a file not copied can never be delivered as new); no `.ipayout.json` `maxFiles` and no pull requests to master needed; tests `tests/scoped.test.mjs` |
| Marketplace hosted in Azure Repos | Adapted | GitHub; a company can fork it into Azure Repos |

## Known limits (documented, not defects)
Text files only through the MCP (no binary files, deletions or renames — a person does those in the PR); repositories
above `workspace.max_files` need `.ipayout.json` `paths`; one Claude session = one ticket board project (the code may
be in any project of the organization, up to 5 repositories per ticket). Whoever completes a PR must untick "Complete
associated work items" in Azure DevOps' merge dialog, else Azure DevOps moves the ticket to the last column — the
plugin cannot change that dialog.
