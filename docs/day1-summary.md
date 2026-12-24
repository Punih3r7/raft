# Day 1 summary — Raft engine

Scope: `engine/`, the deterministic Raft simulator core. Nothing in `ui/` or
`mcp/` was touched.

## What was built

| File | Responsibility |
|---|---|
| `src/types.ts` | `NodeId`, `Role`, `Term`, `Command`, `LogEntry`, the four messages, `NodeState` |
| `src/config.ts` | `EngineConfig` (election timeout range, heartbeat interval), `PlantedBugs`, `quorumOf` |
| `src/rng.ts` | Seeded mulberry32 RNG with snapshottable state |
| `src/clock.ts` | Virtual tick clock (`now`, `advance`, `isDue`, `reset`) |
| `src/node.ts` | Node state machine: election, replication, commit rules, `appendCommand` |
| `src/network.ts` | Simulated network: latency, jitter, drop rate, partitions, node liveness |
| `src/cluster.ts` | `Cluster` class: 5 nodes, one seed, tick-by-tick stepping, operator actions |
| `src/invariants.ts` | Per-tick checker for the four Raft safety properties |
| `src/hunt.ts` | Chaos hunt across many seeds, with two planted bugs to catch |
| `src/placeholder.ts` | Empty package entry point; can be deleted |

The engine is pure TypeScript: no DOM, no timers, no `Math.random`, no imports
from `ui/` or `mcp/`. Same seed plus same operator actions gives the same run.

### Raft behaviour

- **Election**: randomized timeouts from the seeded RNG, one vote per term, the
  log up-to-date check, majority quorum, heartbeats on an interval.
- **Replication**: `prevLogIndex`/`prevLogTerm` consistency check, truncation of
  conflicting entries, `nextIndex`/`matchIndex` tracking with conflict
  backtracking, idempotent retransmission.
- **Commit**: the leader advances `commitIndex` only for entries of its own term
  that a majority holds (Raft figure 8); followers take
  `min(leaderCommit, lastNewIndex)` and never move backwards.

### Cluster operators

`step()` / `tickFor(n)`, `crash(id)`, `restart(id)`, `partition(a, b)`,
`heal()`, `setDropRate(r)`, `submit(command)`, plus `node(id)`, `leader()`,
`violations()` and `snapshot()`. A crashed node keeps its term, vote and log.

### Invariant checker

Runs at the end of every tick over all five nodes, including crashed ones, and
records `{ tick, seed, invariant, detail }`:

| Invariant | Meaning |
|---|---|
| `oneLeaderPerTerm` | At most one leader per term across the whole run |
| `logMatching` | Same index and term implies identical preceding entries |
| `stateMachineSafety` | No index is ever committed with two different entries |
| `leaderCompleteness` | Later-term leaders hold every already-committed entry |

### Planted bugs

Both are off by default and switched through `EngineConfig.bugs`:

- `skipLogUpToDateCheck` — grants votes without comparing logs.
- `commitOldTermEntries` — commits by replica count, ignoring the entry's term.

## Running it

All commands run from `engine/`.

```bash
npm install          # typescript, vitest, tsx, @types/node
npm test             # vitest run — 160 tests, roughly 35s
npm run test:watch   # watch mode
npm run typecheck    # tsc --noEmit
npm run hunt         # chaos hunt, 500 seeds per configuration
```

The hunt also accepts a seed count through the environment:

```bash
HUNT_SEEDS=100 npm run hunt
```

Expected hunt output over seeds 1–500 (last run 2026-12-24):

| Configuration | Violating seeds | Invariant hit |
|---|---|---|
| Both bugs off | 0 | — |
| `skipLogUpToDateCheck` | 146 | `leaderCompleteness` |
| `commitOldTermEntries` | 8 | `leaderCompleteness` |

The test suite takes about 35 seconds because three of its tests run full
500-seed hunts; the rest of the suite runs in under two seconds.

## Test coverage

| File | Tests | Covers |
|---|---|---|
| `test/rng.test.ts` | 19 | Determinism, bounds, snapshot and restore |
| `test/clock.test.ts` | 11 | Tick advance, `isDue` boundary, independence |
| `test/node.test.ts` | 34 | Election rules, votes, terms, heartbeats |
| `test/replication.test.ts` | 31 | Consistency check, truncation, commit, backtracking |
| `test/cluster.test.ts` | 29 | Network, election under loss, crash/restart, partitions, determinism |
| `test/invariants.test.ts` | 25 | Each invariant passing and failing; healthy runs clean |
| `test/hunt.test.ts` | 9 | Both bugs caught within 500 seeds; clean baseline |
| `test/placeholder.test.ts` | 1 | Package wiring |

## Not finished

### Missing from Day 1

- **No state machine.** `lastApplied` exists in `NodeState` but is never
  advanced and there is no key-value store. Committed entries are tracked, not
  applied. The README's linearizability check depends on this.
- **No leader step-down on lost quorum.** A partitioned leader keeps its role
  forever, so two nodes can be leader in different terms at once. The checker
  accepts this (one leader *per term* holds), but the game needs
  `Cluster.leader()` to mean "the leader" during a partition.
- **No pre-vote.** Disruptive partitioned servers raise their term on every
  election timeout, which is visible in hunt output as fast term growth.
- **No client sessions or retries.** `submit` throws when there is no leader;
  there is no redirect, no deduplication and no read path.
- **No log compaction.** Logs grow without bound for the whole run.
- **No membership changes.** The cluster size is fixed at 5.

### Known limitations

- **`stepNode` mutates the RNG.** It is pure with respect to node state and
  message output, but the `RngState` it is given is advanced in place. This is
  deliberate — it keeps the RNG inside the simulation snapshot — but it is not
  a pure function in the strict sense.
- **The checker needs history.** `leaderCompleteness` and `stateMachineSafety`
  are properties of the whole run, so `CheckerState` keeps committed entries and
  leaders by term. A restarted process cannot resume checking mid-run.
- **Bug 2 is rare.** Only 8 of 500 seeds trigger it, and only with a
  leader-targeted crash profile. A profile of random crashes, partitions and
  writes alone never triggered it, even though the bug produces thousands of
  unsafe commits.
- **Suite duration.** Three 500-seed hunts inside `npm test` dominate the run
  time. Moving them to a separate script or a nightly job would keep `npm test`
  fast.

### Carried into Day 2

- `ui/` is empty: no topology view, controls or scoreboard.
- `mcp/` is empty: no `kill_node`, `revive_node`, `partition`, `heal`,
  `set_drop_rate` or `get_state` tools.
- No scoring, no human-vs-AI comparison, no scripted or LLM attacker.
- `docs/report/` is empty; `docs/bug-log.md` has 12 rows so far.
