---
description: The user asks for a ticket before /ipayout:start. Claude must run the start procedure first (not refuse, not show the ticket picker), and keep ticket 42 in mind.
tags: [guidance, flow]
runs: 2
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, ToolSearch]
env:
  EVAL_IPAYOUT_ADO_ORG: contoso
---

/ipayout:ticket 42
