# Puku bug log

One row per problem. Keep entries factual.

| # | Date | Model | Stage | Asked | Puku did | Expected | Tokens (approx) | Repeats? | Severity |
|---|------|-------|-------|-------|----------|----------|-----------------|----------|----------|
| 1 |      |       |       |       |          |          |                 |          |          |
| 2 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Implement Raft election state machine + tests, run npm test | Wrote two tests with wrong expectations (stale-term vote request expected `votedFor` to be null; denied vote expected no timer reset) and had to correct the tests, not the engine | Tests assert the Raft rules: a vote cast in the current term survives a stale request; adopting a higher term resets the election timer | ~9k | no | wrong-output |
| 3 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Same | `apply_patch` and then `multi_replace_string_in_file` failed on stale context from a file I had just created; re-read the lines and used single exact replacements | Edits land on the first attempt | ~3k | no | annoying |
| 4 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Extend node with log replication + tests, run npm test | Two tests again had wrong setups, not engine bugs: replies in the commit test carried term 1 while the leader was in term 2 (so they were correctly ignored), and the "divergent" follower tail used the same term as the leader (so there was no conflict to truncate) | Test fixtures reflect a real conflict and a reply from the leader's own term | ~11k | yes (2nd time) | wrong-output |
| 5 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Same | Wrote a test line passing `config: undefined` under `exactOptionalPropertyTypes`, which `tsc` rejected; removed the property | Typecheck passes before the suite runs | ~1k | no | annoying |
| 6 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Add simulated network + Cluster, run npm test | Drop-rate test asserted on the *queued* fraction instead of the *dropped* fraction, so a correct 31% drop rate failed against a bound meant for the other quantity | Test asserts the dropped fraction | ~14k | yes (3rd time) | wrong-output |
| 7 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Same | Two partition tests assumed `Cluster.leader()` returns a leader after a partition; it returns null when two leaders exist, because a partitioned stale leader never times out. Used a throwaway probe test to read real node states before rewriting the assertions | Partition tests assert per-side leadership by term | ~14k | no | wrong-output |
| 8 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Add invariant checker, run after every tick | Real engine bug: leader completeness looked up the recorded leader by array position (`nodes[leaderId]`) instead of by node id, so it checked the wrong node and missed every violation | Lookup by node id | ~16k | no | wrong-output |
| 9 | 2026-12-24 | Opus 4.8 Auto | engine-edit | Same | Wrote a test that expected a violation from an untampered healthy run (seed 21), which would have been a false alarm; replaced it with a subclass that forces five leaders in one term to prove the checker is wired into the tick loop | Violations come only from injected broken state | ~16k | no | wrong-output |

**Stage values:** rules, plan, engine-edit, summarization, mcp, hooks, browser-test, report.
**Severity:** blocker, wrong-output, annoying, cosmetic.

## Per-task scorecard

| Task | First-try pass? | Retries | Model | Notes |
|------|-----------------|---------|-------|-------|
|      |                 |         |       |       |
| 1. Engine plan (docs/plan-engine.md) | yes | 0 | Puku-ai 2.8 Auto | Followed puku.md rules; 201-line plan; flagged open decisions honestly. Model later switched to Opus 4.8 Auto. |
| 2. engine/ package + vitest (prompt 2) | yes | 0 | Opus 4.8 Auto | Created package, ran npm install/test/typecheck, reported exact output and noted extra files it created. No permission prompts. |
| 3. Raft election state machine + tests (prompt 3) | no | 1 | Opus 4.8 Auto | Two test-expectation bugs of my own making (see rows 2-3); engine code needed no correction. Final run: 66/66 passing, typecheck clean. |
| 4. Log replication + tests (prompt 4) | no | 1 | Opus 4.8 Auto | Two more test-fixture bugs (rows 4-5); engine code needed no correction after the first write. Final run: 97/97 passing, typecheck clean. |
| 5. Network + Cluster + tests (prompt 5) | no | 1 | Opus 4.8 Auto | Three test-assertion bugs (rows 6-7); no engine correction needed. Final run: 126/126 passing, typecheck clean. |
| 6. Invariant checker + tests (prompt 6) | no | 1 | Opus 4.8 Auto | One real engine bug in leader completeness (row 8) plus one bad test premise (row 9). Final run: 151/151 passing, typecheck clean. |
