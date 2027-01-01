# Raft Chaos Arena

A deterministic browser game that simulates a five-node Raft cluster. You defend
the cluster; a Chaos Monkey attacks it through a typed set of chaos actions
(kill, revive, partition, heal, drop rate, client writes).

The point of the project is to watch Raft's safety properties hold under attack
and to see exactly how they break when a bug is planted in the protocol. Every
run is reproducible from its seed.


[![Live arena](https://img.shields.io/website?url=https%3A%2F%2Fpunih3r7.github.io%2Fraft%2Farena%2F&label=live%20arena&up_message=online&down_message=offline&style=flat-square)](https://punih3r7.github.io/raft/arena/)
[![Last commit](https://img.shields.io/github/last-commit/Punih3r7/raft?style=flat-square)](https://github.com/Punih3r7/raft/commits/main)
[![Commits](https://img.shields.io/github/commit-activity/t/Punih3r7/raft?label=commits&style=flat-square)](https://github.com/Punih3r7/raft/commits/main)
[![Errors repo](https://img.shields.io/github/last-commit/Punih3r7/puku-errors?label=editor%20findings&style=flat-square)](https://github.com/Punih3r7/puku-errors)

## Links

| | |
|---|---|
| **Play the arena** | https://punih3r7.github.io/raft/arena/ (works on a phone) |
| **Live build dashboard** | https://punih3r7.github.io/raft/ (commits and findings, refreshes itself) |
| **Raft explained + system design** | [docs/raft-design.md](docs/raft-design.md) |
| **Experiment results** | [docs/results.md](docs/results.md), raw data in [results/](results/) |
| **The AI attacker session** | [docs/chaos-monkey-session.md](docs/chaos-monkey-session.md), log in [results/llm-session-1.json](results/llm-session-1.json) |
| **Puku Editor findings** | https://github.com/Punih3r7/puku-errors (11 findings, tool-failure data, screenshots) |
| **Bug log kept by the agent** | [docs/bug-log.md](docs/bug-log.md) |
| **Recovery after a power cut** | [docs/RECOVERY.md](docs/RECOVERY.md) |

## What this is, in one minute

1. **Raft** keeps copies of a log identical across five servers, even when servers crash or the network splits.
2. This project simulates a five-node cluster deterministically, so any run can be replayed from its seed.
3. An **attacker** (you, a random one, a scripted one, or an AI agent through MCP) tries to break it.
4. An **invariant checker** watches every tick for the four Raft safety properties and flags the first violation.
5. Two **planted bugs** show what a real violation looks like and how quickly attackers find it.

The whole thing was built unattended by Puku Editor (Opus 4.8) under a supervisor script; the problems Puku had along the way are written up in the Errors repo above.

## Raft in simple words

**Raft** keeps one ordered log identical on several servers, so the cluster keeps working when servers crash or the network splits. Two rules do the work: **one leader at a time**, and **an entry is done only when a majority (3 of 5) has stored it**.

### Election in five words

> Silence, random timer, new term, ask for votes, majority wins.

```mermaid
stateDiagram-v2
    [*] --> Follower
    Follower --> Candidate: no heartbeat for a random time
    Candidate --> Candidate: split vote, wait and retry
    Candidate --> Leader: majority of votes
    Candidate --> Follower: saw a leader or higher term
    Leader --> Follower: saw a higher term
```

```mermaid
sequenceDiagram
    participant A as A (leader, crashed)
    participant B as B
    participant C as C
    participant D as D
    participant E as E
    Note over B,E: heartbeats stop, random timers run
    Note over C: C's timer ends first
    C->>C: term 2, vote for myself
    C->>B: vote for me?
    C->>D: vote for me?
    C->>E: vote for me?
    B-->>C: yes
    D-->>C: yes
    Note over C: 3 of 5 is a majority, C is leader
    C->>B: heartbeat (term 2)
    C->>D: heartbeat (term 2)
    C->>E: heartbeat (term 2)
```

A server votes **once per term**, and only for a candidate whose log is **at least as up to date as its own**. Skipping that second check is the planted bug `skipLogUpToDateCheck`, and the arena shows committed data being lost.

### Building it for real (ideas, not a language)

```mermaid
flowchart TB
    Client(["Clients"]) --> API
    subgraph Node["One server"]
      API["Client API<br/>redirect to leader"]
      Core["Raft core<br/>pure logic, no I/O"]
      Log[("Durable log + term + vote<br/>fsync before replying")]
      SM["State machine<br/>the real data"]
      Timer["Election + heartbeat timers"]
      Net["Peer RPC"]
      API --> Core
      Core --> Log
      Core -->|"apply committed"| SM
      Timer --> Core
      Core <--> Net
    end
    Net <--> Peers(["Other servers"])
```

Build order: pure core, election, replication, **simulated network and invariant checks**, durable storage, client API with request ids, snapshots, membership. Test in a simulator first, which is what this repo does.

Full write-up with every diagram, the design table and common mistakes: **[docs/raft-design.md](docs/raft-design.md)**.

## Try it in 60 seconds

```bash
# the arena, no install: open https://punih3r7.github.io/raft/arena/
git clone git@github.com:Punih3r7/raft.git && cd raft
(cd engine && npm install && npm test)      # 268 tests
(cd ui && npm install && npm run dev)       # arena on localhost
node mcp/server.mjs --bug=skipLogUpToDateCheck   # MCP server with a planted bug
```

## Contents

[Raft in simple words](#raft-in-simple-words) · [Screenshots](#screenshots) · [Layout](#layout) · [Requirements](#requirements) · [Engine tests](#engine-tests) · [UI](#ui) · [Seed hunt](#seed-hunt) · [MCP server](#mcp-server) · [Attackers](#attackers) · [Experiment](#experiment) · [Videos](#videos) · [Limitations](#limitations)

## Screenshots

Captured from the built arena (`docs/arena`) in headless Chromium, cropped to the
app, seed 1, driven by hand: Play, send a command, kill the leader.

| Healthy cluster, leader elected, one command committed | Leader N4 killed, N3 elected in term 2 (redesigned UI) |
|---|---|
| ![leader](docs/img/arena-v3-leader.png) | ![chaos](docs/img/arena-v3-chaos.png) |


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
| `results/hunt-comparison.json` | Hunt numbers used in the results comparison |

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

The arena shows a five-node ring coloured by role, one accent colour per term as
a ring around each node, an election-timeout countdown arc on every follower
and candidate, and a log strip under each node whose cells are coloured
committed / replicated / uncommitted, with a red outline where an entry differs
from the leader's. In-flight messages travel between nodes; with
`prefers-reduced-motion` they are drawn still instead. Controls cover
play/pause, step, reset, speed, kill/revive, partition/heal, a drop-rate slider
and client writes.

Below the arena a timeline records one clickable cell per tick, marked for
elections, leader changes, attacks and invariant violations, with one role lane
per node underneath — green where it led, amber while a candidate, hatched while
crashed — so a leader change reads as a shape across the whole run. Clicking a
tick or a marker scrubs to it; the strip scrolls to the tick being viewed. An
attack feed lists every chaos action with its tick, actor, tool and effect. An
invariant violation raises an incident card naming the broken invariant, the
tick, the seed and the two sides that disagree.

On a wide screen the layout is two columns that stack independently: the arena
and timeline on the left, controls, scoreboard and feed on the right. Below
900px it is one column, so the feed drops under the arena on a phone.

### Scoreboard

- **Modes:** Human, Random attacker, Scripted attacker. Switching mode rebuilds
  the cluster from the same seed.
- **Defender policy:** a repair-only rule applied after the attacker each tick —
  revive a dead node when fewer than three are alive, heal a partition, then
  clear the drop rate. It can be switched off. It runs in Human mode too, where
  the human is the attacker, so with it on a partition is healed and the drop
  rate cleared on the very next tick.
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
N seeds under a fixed action budget, advancing a fixed number of ticks after
each action, and records how many attacker actions it took to reach the first
violation — or that none occurred within the budget.

```bash
cd engine
npm run experiment
EXPERIMENT_SEEDS=200 EXPERIMENT_BUDGET=300 EXPERIMENT_TICKS_PER_ACTION=5 npm run experiment
```

| Variable | Default | Meaning |
|---|---|---|
| `EXPERIMENT_SEEDS` | 20 | Seeds to run, starting at 1 |
| `EXPERIMENT_BUDGET` | 150 | Attacker actions per run |
| `EXPERIMENT_TICKS_PER_ACTION` | 1 | Engine ticks advanced after each action |
| `EXPERIMENT_HUNT_SEEDS` | 500 | Seeds for the hunt comparison table; 0 skips it |

It writes raw per-seed output to `results/experiment.json`, hunt comparison
numbers to `results/hunt-comparison.json`, and a Markdown report to
`docs/results.md`.

### Recorded results

Reproduced from `docs/results.md`, generated 2026-12-24T20:46:26.422Z.

Seeds 1–200, action budget 300, 5 tick(s) advanced per action.

| Planted bug | Attacker | Seeds | Runs with violation | Runs without | Mean actions to first violation |
|---|---|---|---|---|---|
| none | random | 200 | 0 | 200 | — |
| none | scripted | 200 | 0 | 200 | — |
| skipLogUpToDateCheck | random | 200 | 89 | 111 | 148.7 |
| skipLogUpToDateCheck | scripted | 200 | 0 | 200 | — |
| commitOldTermEntries | random | 200 | 0 | 200 | — |
| commitOldTermEntries | scripted | 200 | 0 | 200 | — |

The table shows that the random attacker reached `skipLogUpToDateCheck` in 89
of 200 seeds at this budget and tick spacing, and that it reached
`commitOldTermEntries` in none of them. It does not show that
`commitOldTermEntries` is unreachable by that attacker, nor that the scripted
attacker cannot reach either bug — only that neither happened within 200 seeds,
300 actions and 5 ticks per action.

Measured separately by `src/hunt.ts` (2026-12-24T20:47:00.078Z), which drives random crashes, leader-targeted crashes, restarts, partitions, heals and writes directly instead of going through an attacker.

| Planted bug | Hunt seeds | Violating seeds | First violating seed | Invariant |
|---|---:|---:|---:|---|
| none | 500 | 0 | — | — |
| skipLogUpToDateCheck | 500 | 146 | 5 | leaderCompleteness |
| commitOldTermEntries | 500 | 8 | 69 | leaderCompleteness |

The hunt and the attackers are different drivers, so their violation counts
measure different things and are not comparable: the hunt applies its own
schedule with no action budget and no per-action tick spacing, while an attacker
chooses one action at a time from a `get_state` snapshot. "First violating seed"
is how many seeds the hunt needed to see the bug once — 5 for
`skipLogUpToDateCheck`, 69 for `commitOldTermEntries` — not a requirement.

## Videos

Twelve videos are delivered in `docs/`. **None of them was made by a Puku skill.**
The explainer and story films come from the `explainroo` command-line tool
(`npx --yes explainroo`, v0.6.2); the two gameplay recordings come from this
project's own Playwright recorders in `.verify/video/` and `.verify/gameplay/`.

| Video | Made with | Puku skill | Model | Requests | Input tokens | Wall time |
|---|---|---|---|---:|---:|---:|
| `raft-chaos-arena-demo.mp4` | `.verify/video/record.mjs` (Playwright) | none | deepseek-flash | 335 | 41,814,344 | 154 min |
| `raft-chaos-arena-explainer.mp4` + `-vertical.mp4` | explainroo CLI | none | deepseek-flash | 93 | 15,682,841 | 53 min |
| `the-girl-who-lit-the-dawn.mp4` | explainroo CLI | none | opus-4.8 | 150 | 16,124,084 | 64 min |
| `the-lamplighter-of-low-tide.mp4` | explainroo CLI | none | opus-4.8 | 52 | 8,868,386 | 142 min |
| `the-cartographer-of-small-things.mp4` | explainroo CLI | none | opus-4.8 | 39 | 3,742,726 | 160 min |
| `arena-shooter-gameplay.mp4` | `.verify/gameplay/record.mjs` (Playwright) | none | opus-4.8 | 21 | 2,236,983 | 51 min |
| the three story `-vertical.mp4` cuts, together | explainroo CLI | none | opus-4.8 | 38 | 5,569,271 | 38 min |
| `raft-chaos-arena-gameplay-explainer.mp4` | explainroo CLI | `video-use` read, not used to build it | opus-4.8 | 66 | 11,320,939 | 59 min |
| `raft-chaos-arena-gameplay-explainer-v2.mp4` (original render) | explainroo CLI | none | opus-4.8 | 40 | 2,569,853 | 25 min |
| v2 watermark removal (re-render of the same film) | explainroo CLI, renderer patched | none | opus-4.8 | 167 | 25,244,325 | 488 min |
| **Total** | | | | **1,001** | **133,173,752** | |

**How the numbers were measured**

- **Requests** are model responses recorded in the editor's chat log
  (`~/.config/Puku/puku-chat-progress.sqlite`), deduplicated by run and
  timestamp. A response counts towards a video when the nearest command or file
  event before it named that video's project and the response fell inside the
  video's UTC production window.
- **Wall time** is the length of that production window, not render time.
  Render times measured separately: the clean v2 re-render took 12 min 41 s for
  4,386 frames (3 workers, 6 chunks); a 180-frame v2 benchmark took 72.9 s;
  sample renders of the other films took 54–95 s; the demo recorder takes about
  4.6 minutes per full run; the gameplay recorder wrote 70.7 s of video in
  2,513 s of wall time.
- **Input tokens only.** The editor log stores no output-token counts.
- **The table covers the production windows only.** The whole log holds about
  3,400 responses and 377 million input tokens, most of it other work in this
  repository. Moving a window boundary shifts individual rows by roughly 20%.
- **There is no project or folder named `hilr`.** These figures come from this
  repository's own editor sessions.

**Skills**

- `video-use` was linked into `~/.puku/skills` on 2026-12-28. Its timeline
  helper was run against the already-finished demo video, and its `SKILL.md` was
  read once, in the run that built the first gameplay explainer. No delivered
  video was produced by it.
- The `explainroo.com` watermark is drawn by explainroo's own renderer, not by
  a skill. Nine of the ten explainroo videos still carry it; only
  `raft-chaos-arena-gameplay-explainer-v2.mp4` was re-rendered without it.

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

- **Small samples.** The recorded experiment is 200 seeds per cell at a budget
  of 300 actions with 5 ticks per action. Earlier runs were smaller: 5 seeds at
  budget 100 with 1 tick per action, 20 seeds at budget 150 (12m14s, all cells
  zero), and a scripted-only sweep at `ticksPerAction` 1, 5 and 20 over 10 seeds
  at budget 40. All of those earlier runs found no violations.
- **The scripted attacker reached neither bug.** At 200 seeds, budget 300 and 5
  ticks per action it produced zero violations in every cell. That is a property
  of its six fixed rules, not evidence that the bugs are unreachable by it.
- **Bug 2 is rare and no attacker reached it.** Only 8 of 500 seeds trigger
  `commitOldTermEntries` in the hunt, and only with a leader-targeted crash
  profile; random crashes, partitions and writes alone never triggered it. No
  attacker run triggered it either.

**Unverified**

- **The browser checks were headless Chromium only.** Every control below was
  driven in headless Chromium over the DevTools protocol against the built
  bundle. No real phone, no touch input, no Safari, no Firefox.
- **The incident card has never been seen in a browser.** The UI has no way to
  switch on a planted bug, so a run in the browser cannot produce a violation
  and the card cannot appear. Its text was checked only against real violation
  messages from the engine and the MCP server, in a plain script.
- **Reduced motion was checked with an emulated media query,** not with a real
  OS setting.
- **Replay was checked for one human-mode run.** A 42-tick human run replayed
  to the same tick, the same score, the same node states and the same timeline
  markers. Replays of Random and Scripted runs, and runs that change mode
  part-way through, were not replayed to completion.
- **Random and Scripted modes were watched for a few seconds each,** long enough
  to see attacker and defender actions land in the feed and the score move. They
  were not run for hundreds of ticks, and no violation was reached in the UI.
- **The 400px layout was emulated at 400x800.** The page does not scroll
  sideways at that width, but log-strip cells render about 6px across, which is
  small enough to need the cell tooltips.
- **The MCP server was tested with raw stdin pipes,** not with an official MCP
  SDK client, and not under concurrent requests.
- **The LLM attacker adapter has never called a real endpoint.** Its tests use
  a fake client, so the prompt, parsing and fallback logic are covered, not the
  behaviour of any particular model. The one AI session that did happen was
  Puku's own agent calling the MCP tools (`docs/chaos-monkey-session.md`): a
  single run, replayed with an identical result, not a comparison.
- **Attackers are not wired into the UI or MCP beyond the scoreboard.** The
  random and scripted attackers drive the UI's Random and Scripted modes; the
  LLM attacker adapter is a library only (the MCP server is the live AI path).
