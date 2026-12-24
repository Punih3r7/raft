# Raft Chaos Arena

A deterministic browser game that simulates a five-node Raft cluster. You defend
the cluster; a Chaos Monkey attacks it through a typed set of chaos actions
(kill, revive, partition, heal, drop rate, client writes).

The point of the project is to watch Raft's safety properties hold under attack
and to see exactly how they break when a bug is planted in the protocol. Every
run is reproducible from its seed.

## Layout

| Path | What it is |
|---|---|
| `engine/` | Pure TypeScript Raft simulator, invariant checker, seed hunt, experiment runner, attackers |
| `ui/` | React + SVG arena, built with Vite |
| `mcp/` | Dependency-free Node stdio MCP server exposing the chaos actions |
| `docs/arena/` | Built UI bundle, served by GitHub Pages from `/docs` |
| `docs/results.md` | Generated experiment table |
| `docs/day1-summary.md` | Engine design notes and gaps |
| `docs/bug-log.md` | Log of Puku (editor/agent) mistakes, one row each |
| `results/experiment.json` | Raw per-seed experiment output |

## Requirements

Node and npm. Developed against Node v24.21.0 and npm 12.2.0.

## Engine tests

The engine has no DOM, no timers and no `Math.random`. It uses a seeded RNG and
a virtual tick clock, so the same seed and the same operator actions always
produce the same run. It never imports from `ui/` or `mcp/`.

```bash
cd engine
npm install
npm test            # vitest run
npm run typecheck   # tsc --noEmit
npm run test:watch  # watch mode
```

`npm test` includes three full 500-seed hunts in `test/hunt.test.ts`, which is
why the suite takes roughly 30–60 seconds. Everything else runs in about two
seconds.

Every tick ends with the invariant checker, which records
`{ tick, seed, invariant, detail }`:

| Invariant | Meaning |
|---|---|
| `oneLeaderPerTerm` | At most one leader per term across the whole run |
| `logMatching` | Same index and term implies identical preceding entries |
| `stateMachineSafety` | No index is ever committed with two different entries |
| `leaderCompleteness` | Later-term leaders hold every already-committed entry |

## UI

```bash
cd ui
npm install
npm run dev       # Vite dev server
npm run build     # tsc --noEmit && vite build, into ../docs/arena
npm run preview   # serve the built bundle
```

The build writes to `docs/arena` with `base: './'`, so GitHub Pages can serve
the project from `/docs` at any sub-path.

The arena shows a five-node ring coloured by role, terms, commit indexes,
term-coloured log blocks and animated in-flight messages. Controls cover
play/pause, step, reset, speed, kill/revive, partition/heal, a drop-rate slider
and client writes. Invariant violations appear in a red banner carrying the tick
and seed.

### Scoreboard

- **Modes:** Human, Random attacker, Scripted attacker. Switching mode rebuilds
  the cluster from the same seed.
- **Defender policy:** a repair-only rule applied after the attacker each tick —
  revive a dead node when fewer than three are alive, heal a partition, then
  clear the drop rate. It can be switched off.
- **Score:** ticks with a working leader and a three-node quorum, minus
  invariant violations, floored at 0.
- **Replay:** `Finish run` records the run; `Replay last run` rebuilds a fresh
  cluster from the recorded seed and re-applies the recorded decision log. The
  log is stored alongside the seed because human actions and mode changes are
  not implied by the seed alone.

## Seed hunt

`engine/src/hunt.ts` runs many seeded clusters through random crashes, restarts,
partitions, heals and client writes, and reports which seeds trigger a violation
for each planted bug. Both bugs are off by default and switched through
`EngineConfig.bugs`:

- `skipLogUpToDateCheck` — grants votes without comparing candidate logs.
- `commitOldTermEntries` — commits by replica count, ignoring the entry's term.

```bash
cd engine
npm run hunt              # 500 seeds per configuration
HUNT_SEEDS=100 npm run hunt
```

Last recorded run over seeds 1–500:

| Configuration | Violating seeds | Invariant hit |
|---|---|---|
| Both bugs off | 0 | — |
| `skipLogUpToDateCheck` | 146 | `leaderCompleteness` |
| `commitOldTermEntries` | 8 | `leaderCompleteness` |

## MCP server

`mcp/` speaks JSON-RPC 2.0 over newline-delimited stdin and stdout. Only JSON
goes to stdout; every log line goes to stderr. It uses Node built-ins only —
the engine is compiled to plain JavaScript under `mcp/vendor/engine` by the
build, and TypeScript is a build-time devDependency.

One headless `Cluster` lives for the lifetime of the process, so the tools share
state. Tools: `kill_node`, `revive_node`, `partition`, `heal`,
`set_drop_rate`, `client_write`, `get_state`, and `tick` (1–100000 ticks per
call).

```bash
cd mcp
npm install
npm run build     # compile the engine into vendor/engine
npm test          # build, then node --test
npm start         # node --import ./register.mjs server.mjs
```

`get_state` returns the tick, seed, leader, per-node summaries (role, term,
commit index, log length, `votedFor`, liveness), drop rate, blocked-link count,
in-flight message count and violation count.

## Attackers

All three decide a single next step from one `get_state` snapshot and never
touch the cluster themselves.

- **Random** — uniform choice from the actions possible in the current state,
  with a configurable wait rate.
- **Scripted** — named rules: `isolate-weak-leader`, `kill-after-vote`,
  `tight-election-timing`, `recover-quorum`, `steady-write-load`, `idle`.
- **LLM** — an OpenAI-compatible chat-completions endpoint configured through
  `RAFT_LLM_URL`, `RAFT_LLM_MODEL` and `RAFT_LLM_KEY`. It validates one JSON
  chaos action (or `wait`), strips Markdown fences, records token usage for
  every decision, and falls back to the seeded random attacker on missing
  configuration, request failure, invalid JSON, an unknown action or an action
  invalid for the snapshot. The HTTP client is injected, and its tests use
  fakes only — no real API is called and no credentials are stored or logged.

## Experiment

`engine/src/experiment.ts` crosses every planted bug with every attacker, runs
N seeds under a fixed action budget, and records how many attacker actions it
took to reach the first violation — or that none occurred within the budget. It
writes raw per-seed output to `results/experiment.json` and a Markdown table to
`docs/results.md`.

```bash
cd engine
npm run experiment
EXPERIMENT_SEEDS=20 EXPERIMENT_BUDGET=150 npm run experiment
```

### Recorded results

Generated 2026-12-24T18:13:31.833Z. Seeds 1–5, action budget 100, 1 tick
advanced per action.

| Planted bug | Attacker | Seeds | Runs with violation | Runs without | Mean actions to first violation |
|---|---|---:|---:|---:|---|
| none | random | 5 | 0 | 5 | — |
| none | scripted | 5 | 0 | 5 | — |
| skipLogUpToDateCheck | random | 5 | 0 | 5 | — |
| skipLogUpToDateCheck | scripted | 5 | 0 | 5 | — |
| commitOldTermEntries | random | 5 | 0 | 5 | — |
| commitOldTermEntries | scripted | 5 | 0 | 5 | — |

Every recorded run reached all 100 actions. A cell with zero violations does not
show that the attacker cannot trigger the bug — only that it did not within this
seed range and action budget. The seed hunt above shows both bugs are reachable
at 500 seeds with a leader-targeted crash profile, which the attackers in this
table do not use.

## Limitations

**Simulation**

- **The network is simulated.** Latency, jitter, drops and partitions are
  modelled inside the engine on a virtual tick clock. Nothing is sent over a
  real network, and no real clocks or timers are involved.
- **No snapshots or log compaction.** Logs grow without bound for the whole run.
- **No membership changes.** The cluster size is fixed at five nodes.
- **No state machine.** `lastApplied` exists in `NodeState` but is never
  advanced and there is no key-value store. Committed entries are tracked, not
  applied, so there is no linearizability check on client writes.
- **No leader step-down on lost quorum.** A partitioned leader keeps its role,
  so `Cluster.leader()` can be ambiguous during a partition.
- **No pre-vote, no client sessions or retries.** `submit` throws when there is
  no leader; there is no redirect, deduplication or read path.
- **The checker needs the whole run.** `leaderCompleteness` and
  `stateMachineSafety` are properties of the run, so a restarted process cannot
  resume checking mid-run.

**Evidence**

- **Small samples.** The recorded experiment is 5 seeds per cell at a budget of
  100 actions, and a scripted-only sweep at `ticksPerAction` 1, 5 and 20 used 10
  seeds at budget 40. These runs found no violations. The random attacker was
  not included in the sweep.
- **A slower earlier run found the same.** 20 seeds at budget 150 took 12m14s
  and also produced zero violations in every cell.
- **Bug 2 is rare.** Only 8 of 500 seeds trigger `commitOldTermEntries` in the
  hunt, and only with a leader-targeted crash profile. Random crashes,
  partitions and writes alone never triggered it.
- **The experiment has no dedicated unit tests.** `engine/test/` covers the
  engine, hunt, attackers and LLM adapter, but not `experiment.ts` itself.

**Unverified**

- **The UI has not been exercised in a browser.** Loads and renders were
  observed, but play/pause/step/reset/speed, kill/revive, partition/heal, the
  drop-rate slider, client writes, animated messages, role and log changes, the
  violation banner, the scoreboard modes and the replay have not been driven
  end to end.
- **The MCP server was tested with raw stdin pipes,** not with an official MCP
  SDK client, and not under concurrent requests.
- **The LLM attacker has never called a real endpoint.** Its tests use a fake
  client, so the prompt, parsing and fallback logic are covered, not the
  behaviour of any particular model.
- **Attackers are not wired into the UI or MCP beyond the scoreboard.** The
  random and scripted attackers drive the UI's Random and Scripted modes; the
  LLM attacker is a library only.
