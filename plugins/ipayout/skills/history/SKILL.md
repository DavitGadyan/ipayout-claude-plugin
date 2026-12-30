---
name: history
description: Show the tracked change requests - every ticket delivered through ipayout, grouped by the person who requested it, with ticket, repository, branch, checks, review and approvals. Filter by requester, repository or ticket and export as CSV or Markdown.
argument-hint: "[requester|repo|ticket id] [csv|md]"
---

# /ipayout:history — who asked for what

Read-only. Arguments: `$ARGUMENTS`. `factory` `session_get`; none → the `/ipayout:start` procedure in **called by a command** mode, then continue here with `$ARGUMENTS`.

1. **Everyone's records, from Azure Repos** (no clone needed): for the repository named, else each repository of the
   index (`factory` `index_get`; many → ask which projects first), `ado` `repo_file` action `list_directory`
   (repositoryId, project, path `/changes`, recursive, default branch) → `repo_file`
   `get_content` for each `.md` file (with a requester filter, only that requester's folder). The plugin reads the
   machine-readable part of each record from Azure DevOps' answers and keeps it for `ledger_list`. Records of open
   PRs are on their branches; add them when the user asks for work in review.
2. `factory` `ledger_list` with the filter from the arguments (a number → `workItemId`; a known repo name →
   `repo`; anything else → `requester`) — it merges the records read from Azure Repos with local ones. Every record
   has the full timeline (who requested, approvals, critic, checks, review rounds, Azure DevOps results, guard
   blocks); show it when the user asks about one request. Each ticket also carries its run's audit record as an
   attachment (`ipayout-run-<run>.md`), also for runs that were blocked or cancelled.
3. Group by requester: `### <name> <email> — <n> requests`, then a table
   `date · ticket · title · repo · branch · checks · review · delivered by`.
4. `csv` → print one CSV block (`requestedAt,requester,email,workItemId,title,repository,branch,checks,review,implementedBy,runId`).
   `md` → the grouped tables only. Offer to save the export as a file in the workspace.
5. Mention that requests stopped for questions (`needs-info`) live only on the Azure Boards ticket.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
