# ipayout plugin

Turns one Azure Boards ticket into a tested, independently reviewed **draft pull request** in Azure Repos, from the
Code tab of Claude Desktop. Everything in Azure DevOps goes through Microsoft's Azure DevOps MCP server, signed in
per session with the user's own Microsoft work account — no stored credentials, no git sign-in.

- `/ipayout:start` — sign in, pick a project you can access (every step is limited to it)
- `/ipayout:board` — what needs attention · `/ipayout:ticket [id]` — one ticket to a draft PR
- `/ipayout:pr-fix`, `/ipayout:runs`, `/ipayout:history`, `/ipayout:setup`, `/ipayout:admin`

The user approves the plan and the delivery; a critic agent challenges both and a reviewer agent checks the code.
Changes are limited to the folders in the repo's `.ipayout.json` (`paths`). A human always merges.
Setup: one plugin option, the Azure DevOps organization.
