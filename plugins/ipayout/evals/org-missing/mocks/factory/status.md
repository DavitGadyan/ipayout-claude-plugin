---
type: fixed
---

{
  "ready": false,
  "prerequisites": [
    {
      "name": "Node.js",
      "ok": true,
      "detail": "v22.11.0"
    },
    {
      "name": "Git",
      "ok": true,
      "detail": "git version 2.47.0.windows.1"
    },
    {
      "name": "npx (starts the Azure DevOps MCP server)",
      "ok": true,
      "detail": "npx.cmd"
    },
    {
      "name": "Azure DevOps organization",
      "ok": false,
      "detail": "not set",
      "code": "org-missing",
      "fix": "Enter your Azure DevOps organization in Plugins → ipayout → Configure (terminal: /plugin → ipayout → Configure) — the part after dev.azure.com/. Then start a new session."
    }
  ],
  "adoServer": {
    "state": "unknown",
    "note": "the ado server has not reported yet in this or an earlier session"
  },
  "platform": "win32",
  "organization": "not set — plugin option 'Azure DevOps organization'",
  "workMode": "ask (default; change with /ipayout:mode)",
  "session": "none — run /ipayout:start",
  "browser": {
    "connected": "Claude checks it: tools named mcp__claude-in-chrome__* (or enable__mcp__claude-in-chrome) are available; none → factory guidance browser-not-connected",
    "environment": {
      "supported": "unknown"
    },
    "install": "https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn",
    "azureDevOps": null
  },
  "activeRuns": []
}
