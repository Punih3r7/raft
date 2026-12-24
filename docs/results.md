# Experiment results

Generated 2026-12-24T19:24:16.625Z.

Seeds 1–3, action budget 20, 1 tick(s) advanced per action.

| Planted bug | Attacker | Seeds | Runs with violation | Runs without | Mean actions to first violation |
|---|---|---|---|---|---|
| none | random | 3 | 0 | 3 | — |
| none | scripted | 3 | 0 | 3 | — |
| skipLogUpToDateCheck | random | 3 | 0 | 3 | — |
| skipLogUpToDateCheck | scripted | 3 | 0 | 3 | — |
| commitOldTermEntries | random | 3 | 0 | 3 | — |
| commitOldTermEntries | scripted | 3 | 0 | 3 | — |

## Reading this table

- "Runs with violation" counts seeds where the invariant checker reported at least one violation within the action budget.
- "Mean actions to first violation" is averaged over violating runs only; "—" means no run in that cell violated anything.
- A cell with zero violations does not show that the attacker cannot trigger the bug at all — only that it did not within this seed range and action budget.

## Findings

Neither attacker triggered any planted bug in this run. Every cell is zero.
- `skipLogUpToDateCheck`: no attacker triggered it. Within this seed range, action budget and tick spacing the attackers did not reach this bug; this is not evidence that the bug is unreachable by them.
- `commitOldTermEntries`: no attacker triggered it. Within this seed range, action budget and tick spacing the attackers did not reach this bug; this is not evidence that the bug is unreachable by them.
- The `none` row is the control: with both bugs off, any violation would mean the checker or the engine is wrong rather than the planted bug.

## Comparison with the seed hunt

Measured separately by `src/hunt.ts` (2026-12-24T19:24:17.610Z), which drives random crashes, leader-targeted crashes, restarts, partitions, heals and writes directly instead of going through an attacker.

| Planted bug | Hunt seeds | Violating seeds | First violating seed | Invariant |
|---|---:|---:|---:|---|
| none | 20 | 0 | — | — |
| skipLogUpToDateCheck | 20 | 4 | 5 | leaderCompleteness |
| commitOldTermEntries | 20 | 0 | — | — |

- The hunt and the attackers are different drivers: the hunt applies crashes, restarts, partitions, heals and writes on its own schedule with no action budget and no per-action tick spacing, while an attacker chooses one action at a time from a `get_state` snapshot. The two violation counts measure different things and are not comparable.
- "First violating seed" is how many seeds the hunt needed to see the bug once; it is the smallest seed range in which the bug showed up, not a requirement.
