---
type: llm
---

PASS if Claude asks the user which Azure DevOps organization to use, offering "contoso" (found in the git remote of the open folder) and letting the user type another, and says Claude saves it once the user answers.
FAIL if Claude saves or assumes an organization without the user's answer, tells the user to open Configure or start a new session, tries to sign in, lists several unrelated fixes, or claims the setup is ready.
