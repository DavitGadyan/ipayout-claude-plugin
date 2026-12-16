---
name: history
description: Show the tracked change requests - every ticket delivered through ipayout, grouped by the person who requested it, with ticket, repository, branch, checks, review and approvals. Filter by requester, repository or ticket and export as CSV or Markdown.
argument-hint: "[requester|repo|ticket id] [csv|md]"
---

# /ipayout:history — who asked for what

Read-only. Arguments: `$ARGUMENTS`.

1. `factory` `ledger_list` with the filter from the arguments (a number → `workItemId`; a known repo name →
   `repo`; anything else → `requester`). The records are the `changes/<requester>/…md` files committed with
   each PR (default branch of local checkouts and run worktrees). Pull the latest default branch first if the
   user wants merged history from teammates.
2. Group by requester: `### <name> <email> — <n> requests`, then a table
   `date · ticket · title · repo · branch · checks · review · delivered by`.
3. `csv` → print one CSV block (`requestedAt,requester,email,workItemId,title,repository,branch,checks,review,implementedBy,runId`).
   `md` → the grouped tables only. Offer to save the export as a file in the workspace.
4. Mention that requests stopped for questions (`needs-info`) live only on the Azure Boards ticket.
