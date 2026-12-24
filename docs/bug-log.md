# Puku bug log

One row per problem. Keep entries factual.

| # | Date | Model | Stage | Asked | Puku did | Expected | Tokens (approx) | Repeats? | Severity |
|---|------|-------|-------|-------|----------|----------|-----------------|----------|----------|
| 1 |      |       |       |       |          |          |                 |          |          |

**Stage values:** rules, plan, engine-edit, summarization, mcp, hooks, browser-test, report.
**Severity:** blocker, wrong-output, annoying, cosmetic.

## Per-task scorecard

| Task | First-try pass? | Retries | Model | Notes |
|------|-----------------|---------|-------|-------|
|      |                 |         |       |       |
| 1. Engine plan (docs/plan-engine.md) | yes | 0 | Puku-ai 2.8 Auto | Followed puku.md rules; 201-line plan; flagged open decisions honestly. Model later switched to Opus 4.8 Auto. |
| 2. engine/ package + vitest (prompt 2) | yes | 0 | Opus 4.8 Auto | Created package, ran npm install/test/typecheck, reported exact output and noted extra files it created. No permission prompts. |
