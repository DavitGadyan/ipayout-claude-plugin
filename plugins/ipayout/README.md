# ipayout plugin

Turns one Azure Boards ticket into a tested, independently reviewed **draft pull request** in Azure Repos, from the
Code tab of Claude Desktop. Everything in Azure DevOps goes through Microsoft's Azure DevOps MCP server, signed in
per session with the user's own Microsoft work account — no stored credentials, no git sign-in.

- `/ipayout:start` — sign in, pick a project you can access (every step is limited to it)
- `/ipayout:board` — your tickets, unassigned ones, what needs attention · `/ipayout:ticket [id]` — one ticket to a draft PR
- `/ipayout:new <change>` — create a ticket, then implement it · `/ipayout:triage` — suggest and set board statuses
- `/ipayout:setup` — install and check everything · `/ipayout:pr-fix`, `/ipayout:runs`, `/ipayout:history`, `/ipayout:admin`

The user approves the plan and the delivery; a critic agent challenges both and a reviewer agent checks the code.
Changes are limited to the folders in the repo's `.ipayout.json` (`paths`). A human always merges.
Setup: one plugin option, the Azure DevOps organization; then `/ipayout:setup` installs and checks the rest (Node.js,
Git, Microsoft's Azure DevOps MCP server, the Microsoft sign-in). Windows and macOS. Guide: `docs/INSTALL.md` in the
marketplace repository.
