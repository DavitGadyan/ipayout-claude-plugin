---
name: mode
description: Show or change how Claude works on tickets - "ask" (default - only critical questions, one click for the plan and one for the delivery) or "deduce" (fully automatic - at most 2 critical questions, everything else deduced and listed in the PR for checking, plan and delivery approved automatically). Use for "/ipayout:mode", "/ipayout:mode deduce", "/ipayout:mode ask", "fewer questions", "solve tickets without asking me", "fully automatic", "ask me again before coding".
argument-hint: "[ask | deduce]"
---

# /ipayout:mode — how much Claude asks

Read `${CLAUDE_PLUGIN_ROOT}/reference/CONVENTIONS.md` (**Work mode**). `factory` `status` → `workMode` (the current
mode and where it comes from). No Azure DevOps calls are needed.

1. `$ARGUMENTS` is `ask` or `deduce` → `factory` `mode_set {mode}` at once. Switching to **deduce** makes Claude Code
   ask the user to confirm (Allow); Deny → keep the current mode and say so.
2. No argument → one line with the current mode, then **AskUserQuestion** "How should Claude work on tickets?" — the
   current mode first:
   - **Ask when needed** (default) — "Only critical questions (at most 3). You approve the plan and the delivery with
     one click each."
   - **Deduce — fully automatic** — "At most 2 critical questions. Claude decides the rest and lists it in the pull
     request for checking. Plan and delivery are approved automatically."
   The choice → `factory` `mode_set` (no call when it is unchanged).
3. Confirm in two or three lines: what changes now, that it is kept for this user on this computer (across sessions)
   and applies at once — also to a run in progress — and how to go back (`/ipayout:mode ask` or `/ipayout:mode
   deduce`). Always add: in every mode, payout code, a critic block, a review block, board triage and new tickets
   still need the user, and a person merges the pull request.

Finish with the next step and "Not sure what to do next? Type `/ipayout:help`" (CONVENTIONS **Every command ends with the next step**).
