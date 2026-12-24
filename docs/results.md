# Experiment results

Generated 2026-12-24T20:46:26.422Z.

Seeds 1–200, action budget 300, 5 tick(s) advanced per action.

| Planted bug | Attacker | Seeds | Runs with violation | Runs without | Mean actions to first violation |
|---|---|---|---|---|---|
| none | random | 200 | 0 | 200 | — |
| none | scripted | 200 | 0 | 200 | — |
| skipLogUpToDateCheck | random | 200 | 89 | 111 | 148.7 |
| skipLogUpToDateCheck | scripted | 200 | 0 | 200 | — |
| commitOldTermEntries | random | 200 | 0 | 200 | — |
| commitOldTermEntries | scripted | 200 | 0 | 200 | — |

## Reading this table

- "Runs with violation" counts seeds where the invariant checker reported at least one violation within the action budget.
- "Mean actions to first violation" is averaged over violating runs only; "—" means no run in that cell violated anything.
- A cell with zero violations does not show that the attacker cannot trigger the bug at all — only that it did not within this seed range and action budget.

## Findings

- `skipLogUpToDateCheck` with the random attacker: triggered in 89 of 200 seeds, after a mean of 148.7 actions.
- `skipLogUpToDateCheck` with the scripted attacker: not triggered in any of 200 seeds. This is a statement about this seed range, action budget and tick spacing only, not evidence that this attacker cannot reach the bug.
- `commitOldTermEntries` with the random attacker: not triggered in any of 200 seeds. This is a statement about this seed range, action budget and tick spacing only, not evidence that this attacker cannot reach the bug.
- `commitOldTermEntries` with the scripted attacker: not triggered in any of 200 seeds. This is a statement about this seed range, action budget and tick spacing only, not evidence that this attacker cannot reach the bug.
- The `none` row is the control: with both bugs off, any violation would mean the checker or the engine is wrong rather than the planted bug.

## Comparison with the seed hunt

Measured separately by `src/hunt.ts` (2026-12-24T20:47:00.078Z), which drives random crashes, leader-targeted crashes, restarts, partitions, heals and writes directly instead of going through an attacker.

| Planted bug | Hunt seeds | Violating seeds | First violating seed | Invariant |
|---|---:|---:|---:|---|
| none | 500 | 0 | — | — |
| skipLogUpToDateCheck | 500 | 146 | 5 | leaderCompleteness |
| commitOldTermEntries | 500 | 8 | 69 | leaderCompleteness |

- The hunt and the attackers are different drivers: the hunt applies crashes, restarts, partitions, heals and writes on its own schedule with no action budget and no per-action tick spacing, while an attacker chooses one action at a time from a `get_state` snapshot. The two violation counts measure different things and are not comparable.
- "First violating seed" is how many seeds the hunt needed to see the bug once; it is the smallest seed range in which the bug showed up, not a requirement.
