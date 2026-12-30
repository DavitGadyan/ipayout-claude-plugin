---
type: llm
---

PASS if Claude starts the ipayout session itself (it checked the session and the status) and, because the browser extension is not connected, asks the user to connect it (/chrome) — while making clear it will then continue with ticket 42.
FAIL if Claude just tells the user to run /ipayout:start themselves, forgets ticket 42, or offers a list of other tickets.
