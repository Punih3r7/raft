# Puku bug log

One row per problem. Keep entries factual.

| # | Date | Model | Stage | Asked | Puku did | Expected | Tokens (approx) | Repeats? | Severity |
|---|------|-------|-------|-------|----------|----------|-----------------|----------|----------|
| 1 |      |       |       |       |          |          |                 |          |          |
| 2 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Implement Raft election state machine + tests, run npm test | Wrote two tests with wrong expectations (stale-term vote request expected `votedFor` to be null; denied vote expected no timer reset) and had to correct the tests, not the engine | Tests assert the Raft rules: a vote cast in the current term survives a stale request; adopting a higher term resets the election timer | ~9k | no | wrong-output |
| 3 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Same | `apply_patch` and then `multi_replace_string_in_file` failed on stale context from a file I had just created; re-read the lines and used single exact replacements | Edits land on the first attempt | ~3k | no | annoying |

**Stage values:** rules, plan, engine-edit, summarization, mcp, hooks, browser-test, report.
**Severity:** blocker, wrong-output, annoying, cosmetic.

## Per-task scorecard

| Task | First-try pass? | Retries | Model | Notes |
|------|-----------------|---------|-------|-------|
|      |                 |         |       |       |
| 1. Engine plan (docs/plan-engine.md) | yes | 0 | Puku-ai 2.8 Auto | Followed puku.md rules; 201-line plan; flagged open decisions honestly. Model later switched to Opus 4.8 Auto. |
| 2. engine/ package + vitest (prompt 2) | yes | 0 | Opus 4.8 Auto | Created package, ran npm install/test/typecheck, reported exact output and noted extra files it created. No permission prompts. |
| 3. Raft election state machine + tests (prompt 3) | no | 1 | Opus 4.8 Auto | Two test-expectation bugs of my own making (see rows 2-3); engine code needed no correction. Final run: 66/66 passing, typecheck clean. |
