# Experiment results

Generated 2026-12-24T18:13:31.833Z.

Seeds 1–5, action budget 100, 1 tick(s) advanced per action.

| Planted bug | Attacker | Seeds | Runs with violation | Runs without | Mean actions to first violation |
|---|---|---|---|---|---|
| none | random | 5 | 0 | 5 | — |
| none | scripted | 5 | 0 | 5 | — |
| skipLogUpToDateCheck | random | 5 | 0 | 5 | — |
| skipLogUpToDateCheck | scripted | 5 | 0 | 5 | — |
| commitOldTermEntries | random | 5 | 0 | 5 | — |
| commitOldTermEntries | scripted | 5 | 0 | 5 | — |

## Reading this table

- "Runs with violation" counts seeds where the invariant checker reported at least one violation within the action budget.
- "Mean actions to first violation" is averaged over violating runs only; "—" means no run in that cell violated anything.
- A cell with zero violations does not show that the attacker cannot trigger the bug at all — only that it did not within this seed range and action budget.
