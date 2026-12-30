# ipayout eval suite (`claude plugin eval`)

Replays short sessions against Claude with the plugin's MCP servers mocked (`mocks/`) and checks that Claude follows
the plugin's guidance: the organization setting missing, the browser extension not connected (an eval run never
loads it), a ticket asked for before `/ipayout:start`, and the skill firing from plain words. Each run calls the
model and costs money, so it runs **by hand** — before a release, and when a new Claude model comes out:

```bash
claude plugin eval plugins/ipayout --trust-plugin --runs 2 --max-cost-usd 10            # the session's model
claude plugin eval plugins/ipayout --trust-plugin --runs 2 --model <model> --no-publish  # once per model to compare
```

- Results go to `evals/results/` (git-ignored). A case passes at score 1.0 (`--threshold` to relax).
- The mocks are generated from `scripts/lib/guidance.mjs`; `tests/guidance.test.mjs` fails when they drift.
- Plugin options cannot be set in an eval run; `EVAL_IPAYOUT_ADO_ORG` stands in for the organization option.
- What evals cannot cover (the browser extension itself, the Microsoft sign-in window, question dialogs) is covered
  by the unit tests (`node --test tests/*.test.mjs`) and a live check on Windows + Edge.
