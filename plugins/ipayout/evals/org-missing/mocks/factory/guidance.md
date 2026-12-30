---
type: fixed
expect:
  code: string
---

{
  "code": "org-missing",
  "who": "user",
  "where": "answer",
  "text": "ipayout needs your company's Azure DevOps organization: the name after dev.azure.com/ in the address bar when Azure DevOps is open. Pick or type it; Claude saves it for you.",
  "help": [],
  "ask": {
    "question": "Which Azure DevOps organization does your company use?",
    "options": []
  },
  "claude": "ipayout guidance org-missing — the user already sees this message: «ipayout needs your company's Azure DevOps organization: the name after dev.azure.com/ in the address bar when Azure DevOps is open. Pick or type it; Claude saves it for you.». Do not rephrase it or add steps. Ask for it now: factory status → organizationCandidates (found on this computer). Found → AskUserQuestion \"Which Azure DevOps organization does your company use?\" with one option per candidate (label: the name; description: where it was found; only one found → add \"Another organization\" — \"I'll type it\"); the user can type another under Other. None found → ask in one short line and end your turn; the user types or pastes it. Never pick one yourself. Then: factory org_set {org: the name the user picked or typed (a pasted address is fine)}; then follow its next."
}
