# Ticket template (the ipayout ticket format)

Paste the parts below into an Azure Boards **work item template** (Project settings → Team configuration →
Templates → the work item type → **New template**), so tickets written in the browser start with the same sections
that `/ipayout:new` writes. Replace the text in `<…>`; delete a section you do not need (Goal, What should change
and Acceptance criteria stay). The template editor is a rich-text box: make each `## …` line a heading there (or
paste the text as it is when the field is switched to Markdown).

Title: `<verb> <what> <where>` — one line, at most 120 characters.
Example: `Round payout fees half-up in FeeCalculator`

Tags: `repo:<repository name>`

---

## Description — User Story, Issue, Product Backlog Item, Task

```markdown
## Goal
<Why is this needed, and for whom? One or two sentences.>

## What should change
<How it should work afterwards. Exact values, texts, limits and screens.>

## Now
<How it works today (optional).>

## In scope
- <what is included>

## Out of scope
- <what is not included>

## Notes
<Where: screen, API, file or module. Examples, links, designs. Never customer data, passwords or keys.>
```

## Repro Steps — Bug

```markdown
## Goal
<Who is affected and why it matters.>

## Steps to reproduce
1. <first step>
2. <next step>

## Expected
<What should happen.>

## Actual
<What happens instead. The error message, exactly.>

## Notes
<Environment, version, browser, logs without customer data.>
```

## Acceptance criteria — every type

```markdown
1. Given <situation>, when <action>, then <result>.
2. <An exact value or message someone can check, e.g. "The fee of 1.005 USD is shown as 1.01 USD".>
```

Good criteria can be checked by someone who did not write the ticket. Not good: "works", "is fixed",
"looks better". Money, fees, limits and rounding always with exact values.
If the work item type has no **Acceptance Criteria** field, add a `## Acceptance criteria` section at the end of
the description.
