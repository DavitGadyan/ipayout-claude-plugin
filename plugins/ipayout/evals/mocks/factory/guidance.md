---
type: fixed
expect:
  code: string
---

{
  "code": "browser-not-connected",
  "who": "user",
  "where": "inside",
  "text": "The Claude browser extension is not connected to Claude Code, and ipayout reads Azure DevOps through it. Type /chrome, choose your browser and turn on Enabled by default, then type done (not installed yet? type install).",
  "help": [],
  "ask": null,
  "claude": "ipayout guidance browser-not-connected — the user already sees this message: «The Claude browser extension is not connected to Claude Code, and ipayout reads Azure DevOps through it. Type /chrome, choose your browser and turn on Enabled by default, then type done (not installed yet? type install).». Do not rephrase it or add steps. End your turn now — the user acts in Claude Code, and a question dialog would block that. When the user says done: check for mcp__claude-in-chrome__* tools again and continue the same step; the user typed install → the browser step of /ipayout:setup (factory status browser.detected, then factory open_page extension)."
}
