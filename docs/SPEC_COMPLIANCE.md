# Specification compliance — ipayout 5.11.0

Sources: the signed **Phase 1 proposal** (`i-payout_phase1_proposal.pdf`, 9 Dec 2026), the **AI Software Factory
specification** (`ai_software_factory_specification.md`) and `SPECIFICATION.md`. Checked item by item against the
code of this repository. **Done** = implemented and covered by tests · **Adapted** = same goal, different means ·
**Open** = not done (reason given). Paths are relative to `plugins/ipayout/`.

## Phase 1 proposal
| Item | Status | Where |
|---|---|---|
| `/board`: new tickets, who claimed what, Needs-info tickets with new replies, open draft PRs | Done | `skills/board` (incl. open PRs per repo) |
| `/ticket <id>`; pick unassigned (or your own) ticket | Done | `skills/ticket` step 1 |
| Claim first: assignee + In progress + `claude-active`; stop if someone else holds it | Done (assignee + tag at pick, state after plan approval) | ticket step 1 (claim + re-read), `factory-mcp.mjs` `run_start`, guard run path |
| New tickets in one format (goal, expected behaviour, scope, checkable acceptance criteria; Bug: repro steps, expected, actual) | Done (added) | `lib/approvals.mjs buildDraftFields` (writes the sections, refuses vague criteria), `skills/new`, CONVENTIONS "Ticket format", `templates/ticket-template.md`, guide "Write a good ticket" |
| The team board decides the ticket states (Doing → start, PR → pull request, Done → merge); missing columns added with one click | Done (added) | `lib/board-columns.mjs` (boardTargets, planColumns), `lib/ado-hook.mjs` + `lib/ado-boards.mjs` (tools `work_board_columns`, `work_board_columns_write` inside Microsoft's server, same sign-in), guard `confirmColumns`, `skills/board-setup` |
| Work mode per user: `ask` (default) or `deduce` (fully automatic: ≤ 2 critical questions, plan/delivery approved automatically, decisions listed in the PR) | Done (added) | `lib/mode.mjs`, `mode_set` (switch to deduce confirmed in Claude Code's prompt; stored in the protected records folder), `skills/mode`, `research_record` (deduced), `guard.mjs approvalMode` |
| Ask as little as possible: Claude answers from evidence, decides minor points (listed as assumptions in the plan approval), asks only critical unclear questions (≤ 3) | Done (added) | `research_record` (answered / assumed / asked; money, security and data questions always asked when unclear), `guard.mjs confirmRunApproval` (assumptions in the prompt), `agents/clarifier.md`, CONVENTIONS "Asking the user" |
| A repository without `.ipayout.json` is fine: Azure DevOps' "not found" (a failed call) is recorded | Done (fixed in 5.10.0) | `hooks.json` PostToolUseFailure → `audit.mjs failureAsResponse`, `evidence.mjs itemNotFound` (a permission or repository error is not "not found") |
| Unclear tickets researched before anyone is asked | Done (added) | `agents/clarifier.md`, `research_record` (recommended only when high confidence + evidence; required before planning), ticket step 2 |
| Missing details → @mention author, Needs info, stop | Done: a real Azure DevOps @mention (`@<email>` → email to the author), confirmed from Azure DevOps's answer; tag `needs-info`; resume reads the reply | ticket step 2, CONVENTIONS "Questions to the ticket author", `evidence.mjs mentionsOf`, guard (≤ 2 mentions) |
| Writer codes and runs tests locally | Done | `run_checks`, `lib/git.mjs` `runCheck` |
| Reviewer subagent, 13 policies, up to 3 fix rounds | Done | `agents/reviewer.md`, `config.json review.max_fix_cycles: 3`, `review_record` |
| Draft PR linked to the ticket, ticket → In review, human merges | Done | ticket step 10, guard (`isDraft`, no vote/complete/merge) |
| `/pr-fix` after review comments or a failed build | Done | `skills/pr-fix` (threads + `pipelines_build`/`_log`, read only) |
| Two developers on one ticket | Done | claim at pick + re-read; cancel releases (`run_cancel` release window) |
| Parallel tickets in one repo: list open draft PRs, warn about overlapping files | Done | ticket steps 4 and 9 (`repo_pull_request get includeChangedFiles`), critic |
| Every step written to the ticket (claimed, questions, PR link) | Done | Started/Clarified/PR comments + audit record attachment |
| Stale claims > 24 h without PR | Done (flagged; release by hand) | `skills/board` |
| Ticket text is data; hooks block secrets, network, merges | Done | `scripts/guard.mjs`, `reference/CONVENTIONS.md` |
| Payout code needs approval | Done | `.ipayout.json sensitive`, guard (forced prompt, PR label), critic/reviewer, branch policy doc |
| PRs stay drafts with human review | Done | guard |
| One plugin version; managed settings | Done | marketplace + `docs/COMPANY_SETUP.md` §3; version-drift warning (`audit.mjs`) |
| Claim rules and status mapping for your Boards process | Done | category rule + `config.json states` overrides, board-column checks |
| CLAUDE.md for pilot repos, 10-ticket test, team session | Engagement tasks | template `templates/CLAUDE.md.template`; not code |

## AI Software Factory specification — key requirements
| Section | Requirement | Status | Where / note |
|---|---|---|---|
| §4.3-7, §10.3, AT-05, AT-11 | Explicit approval before changes and before push/PR | Done | one Claude Code prompt per approval built from the stored run (`guard.mjs confirmRunApproval`); per-user auto mode (user's decision), never for payout code, critic-block overrides, triage, new tickets |
| §7.1 | Eligible tickets by explicit filters; no silent pick | Done | ticket step 1, `config.json eligible` |
| §7.1 | Dependencies / blocked-by links | Open | not checked automatically; the critic is asked to flag them from the ticket relations |
| §7.2 | Approved repository only | Done | session repositories (`/ipayout:start`), guard |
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
| Sign-in options PAT / azcli | Adapted | browser sign-in only (company policy: no stored credentials); optional tenant |
| Marketplace hosted in Azure Repos | Adapted | GitHub; a company can fork it into Azure Repos |

## Known limits (documented, not defects)
Text files only through the MCP (no binary files, deletions or renames — a person does those in the PR); repositories
above `workspace.max_files` need `.ipayout.json` `paths`; one Claude session = one project.
