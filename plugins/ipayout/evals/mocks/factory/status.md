---
type: fixed
---

{
  "ready": true,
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
      "ok": true,
      "detail": "contoso"
    }
  ],
  "adoServer": {
    "state": "unknown",
    "note": "the ado server has not reported yet in this or an earlier session"
  },
  "platform": "win32",
  "organization": "contoso",
  "workMode": "ask (default; change with /ipayout:mode)",
  "session": "none — run /ipayout:start",
  "browser": {
    "detected": [
      {
        "id": "edge",
        "name": "Microsoft Edge",
        "extension": true
      }
    ],
    "next": "the Claude extension is installed in Microsoft Edge — no mcp__claude-in-chrome__* tools → factory guidance browser-not-connected",
    "connected": "Claude checks it: tools named mcp__claude-in-chrome__* (or enable__mcp__claude-in-chrome) are available; none → factory guidance browser-not-connected",
    "environment": {
      "supported": "unknown"
    },
    "install": "https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn",
    "azureDevOps": "https://dev.azure.com/contoso"
  },
  "activeRuns": []
}
