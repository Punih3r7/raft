# Experiment results

Generated 2026-12-24T19:19:01.417Z.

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
