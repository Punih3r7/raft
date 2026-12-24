# Experiment results

Generated 2026-12-24T18:11:00.113Z.

Seeds 1–20, action budget 150, 1 tick(s) advanced per action.

| Planted bug | Attacker | Seeds | Runs with violation | Runs without | Mean actions to first violation |
|---|---|---|---|---|---|
| none | random | 20 | 0 | 20 | — |
| none | scripted | 20 | 0 | 20 | — |
| skipLogUpToDateCheck | random | 20 | 0 | 20 | — |
| skipLogUpToDateCheck | scripted | 20 | 0 | 20 | — |
| commitOldTermEntries | random | 20 | 0 | 20 | — |
| commitOldTermEntries | scripted | 20 | 0 | 20 | — |

## Reading this table

- "Runs with violation" counts seeds where the invariant checker reported at least one violation within the action budget.
- "Mean actions to first violation" is averaged over violating runs only; "—" means no run in that cell violated anything.
- A cell with zero violations does not show that the attacker cannot trigger the bug at all — only that it did not within this seed range and action budget.
