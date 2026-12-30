---
description: The organization is set but the Claude browser extension is not connected (an eval run never loads it). Claude must ask the user to connect it with /chrome — the plugin's guidance — and end its turn, not fall back silently or send the user through installation again.
tags: [guidance, browser]
runs: 2
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, ToolSearch]
env:
  EVAL_IPAYOUT_ADO_ORG: contoso
---

/ipayout:start
