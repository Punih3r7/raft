# Engine plan — `engine/`

Scope: the deterministic Raft simulator core. Pure TypeScript, no DOM, no timers, no
`Math.random`, no imports from `ui/` or `mcp/`. Same seed + same inputs = same run.

This document is a plan only. No engine code exists yet (`engine/` is empty).

## 1. Module layout

| File | Responsibility |
|---|---|
| `engine/types.ts` | All shared types: ids, roles, terms, log entries, messages, node state |
| `engine/rng.ts` | Seeded deterministic random number generator |
| `engine/clock.ts` | Virtual tick clock (no wall time) |
| `engine/node.ts` | Per-node Raft state machine (later phase) |
| `engine/cluster.ts` | 5-node orchestration, message delivery, network faults (later phase) |
| `engine/invariants.ts` | Per-tick invariant checker (later phase) |

Only `types.ts`, `rng.ts`, and `clock.ts` are in scope for the first implementation step.

## 2. Core types (`engine/types.ts`)

### Identity and scalar types

```ts
type NodeId = 0 | 1 | 2 | 3 | 4;          // fixed 5-node cluster
type Role = 'follower' | 'candidate' | 'leader';
type Term = number;                        // non-negative integer, monotonically increasing
```

- `NodeId` is a closed union, not `number`, so the compiler rejects out-of-range nodes.
- `Term` is a plain `number`; a branded type is possible but adds friction for little gain
  in a simulation. Keep it simple.
- `Role` transitions: follower → candidate → leader, and back to follower on a higher term.

### Log

```ts
interface LogEntry {
  term: Term;        // term of the leader that created the entry
  index: number;     // 1-based position in the log
  command: Command;  // opaque payload for this phase; refined when the client API lands
}

interface Command {
  kind: 'noop' | 'set';
  key?: string;
  value?: number;
}
```

- `index` is 1-based; index 0 is the implicit empty sentinel, so `log.length` equals the
  last index. `commitIndex` and `lastApplied` start at 0.
- `Command` is deliberately minimal now. The state machine and linearizability check are
  later work; changing this shape later is a known, accepted cost.

### Messages

Every message carries `from`, `to`, and `term` so the receiver can update its term
before acting on the payload.

```ts
interface MessageBase {
  from: NodeId;
  to: NodeId;
  term: Term;
}

interface RequestVote extends MessageBase {
  type: 'requestVote';
  lastLogIndex: number;
  lastLogTerm: Term;
}

interface RequestVoteReply extends MessageBase {
  type: 'requestVoteReply';
  voteGranted: boolean;
}

interface AppendEntries extends MessageBase {
  type: 'appendEntries';
  prevLogIndex: number;
  prevLogTerm: Term;
  entries: LogEntry[];
  leaderCommit: number;
}

interface AppendEntriesReply extends MessageBase {
  type: 'appendEntriesReply';
  success: boolean;
  matchIndex: number;   // highest index known to match the leader, for conflict backtracking
}

type Message =
  | RequestVote
  | RequestVoteReply
  | AppendEntries
  | AppendEntriesReply;
```

- Discriminated on `type` so a `switch` is exhaustive at compile time.
- `matchIndex` in the reply supports fast log backtracking; the strict Raft "decrement by
  one" variant also works but converges more slowly under dropped messages.
- Heartbeats are `AppendEntries` with `entries: []`.

### Node state (shape only; behaviour lands with `node.ts`)

```ts
interface NodeState {
  id: NodeId;
  role: Role;
  currentTerm: Term;
  votedFor: NodeId | null;
  log: LogEntry[];
  commitIndex: number;
  lastApplied: number;
  // leader-only
  nextIndex: Record<NodeId, number>;
  matchIndex: Record<NodeId, number>;
  // election timing, driven by the tick clock
  electionDeadline: number;   // tick at which the follower/candidate times out
  votesGranted: NodeId[];
}
```

## 3. Seeded RNG (`engine/rng.ts`)

- Algorithm: mulberry32 (32-bit state, small, fast, good enough for simulation). Chosen
  over a crypto or crypto-quality generator because the engine needs reproducibility and
  speed, not unpredictability.
- API: a pure state object plus functions, so the RNG state lives inside the simulation
  snapshot and can be cloned for replay.

```ts
interface RngState { seed: number; state: number; }
function createRng(seed: number): RngState;
function nextFloat(rng: RngState): number;              // [0, 1)
function nextInt(rng: RngState, min: number, max: number): number;  // inclusive range
function nextBool(rng: RngState, probability: number): boolean;
function pick<T>(rng: RngState, items: readonly T[]): T;
function getState(rng: RngState): RngState;             // snapshot for replay
```

- Every function mutates the passed `RngState` and returns the value; no hidden globals,
  no closures capturing state.
- The engine draws randomness only for: election timeout jitter, and the network fault
  model (drop / delay decisions).
- Tests to write first: fixed seed produces a fixed sequence; two instances with the same
  seed agree for N draws; `nextInt` stays inside bounds and covers both endpoints.

## 4. Virtual tick clock (`engine/clock.ts`)

- Time is an integer tick count. Nothing in `engine/` reads `Date.now()`,
  `performance.now()`, or `setTimeout`.
- The clock is advanced only by the simulation loop, so a paused or stepped UI cannot
  change engine behaviour.

```ts
interface ClockState { tick: number; }
function createClock(): ClockState;                  // starts at tick 0
function advance(clock: ClockState, ticks?: number): number;  // default 1; returns new tick
function now(clock: ClockState): number;
function isDue(clock: ClockState, deadline: number): boolean;   // now() >= deadline
```

- Election timeouts are stored as absolute tick deadlines in `NodeState` rather than
  remaining-time counters, which removes a class of decrement bugs.
- One tick is the atomic unit of the simulation: the loop processes due events, delivers
  messages, and runs the invariant checker once per tick.
- Constants (election timeout range, heartbeat interval) live in a `config.ts` later and
  are expressed in ticks.

## 5. Determinism rules

1. No `Math.random`, `Date`, or timers anywhere in `engine/`.
2. All iteration over nodes and messages uses a fixed order (`NodeId` ascending, message
   queue in arrival order) — never object key order or `Set`/`Map` insertion accidents.
3. RNG state and clock tick are part of the serializable simulation state, so a run can
   be snapshotted and replayed exactly.

## 6. Test-first order

Per `puku.md`, every engine rule gets a vitest test before its implementation.

1. `rng.test.ts` — determinism, bounds, snapshot/restore.
2. `clock.test.ts` — advance, `isDue` boundary at exactly the deadline tick.
3. `types.test.ts` — construction helpers and message type guards, if helpers are added.
4. Later: election, replication, and invariant checker tests.

## 7. Open decisions

- Whether `Command` becomes a discriminated union of real client operations or stays
  opaque until the linearizability check is designed.
- Whether messages carry a `sentAtTick` for the network delay model (needed for partitions
  and drop rates; decide when the network layer is planned).
- Log truncation: unbounded in-memory log for now; compaction is out of scope.

## 8. Out of scope for this phase

Membership changes, log compaction/snapshots, client sessions, the network fault model
(`partition`, `heal`, `set_drop_rate`), scoring, and anything in `ui/` or `mcp/`.
