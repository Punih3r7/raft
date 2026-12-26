# Raft: what it is, how election works, and how to build it for real

This page is about the **ideas**, not a language or library. Everything here
applies whether you write the system in Go, Rust, Java or TypeScript. The arena
in this repo implements the same ideas as a deterministic simulation.

Diagrams are Mermaid, so GitHub draws them.

## 1. What problem Raft solves

One server is a single point of failure. So we keep **copies** on several
servers. The hard part: the copies must **agree** on the same data, in the same
order, even when servers crash or the network splits.

Raft solves this by keeping one **replicated log** (an ordered list of
commands). Every server applies the same log in the same order, so every server
ends in the same state.

```mermaid
flowchart LR
    C([Client]) -->|"1. write x=5"| L

    subgraph Cluster["5 servers, one log each"]
      L["Leader<br/>log: [x=5]"]
      F1["Follower<br/>log: [x=5]"]
      F2["Follower<br/>log: [x=5]"]
      F3["Follower<br/>log: [x=5]"]
      F4["Follower<br/>log: [x=5]"]
    end

    L -->|"2. copy entry"| F1 & F2 & F3 & F4
    L -->|"3. majority has it, so it is COMMITTED"| C
```

Two rules carry the whole design:

1. **There is at most one leader at a time.** Only the leader accepts writes.
2. **An entry counts as done only when a majority (3 of 5) has stored it.**
   Any two majorities share at least one server, so a committed entry cannot be
   forgotten by the next leader.

## 2. The three roles

Every server is always in exactly one role.

```mermaid
stateDiagram-v2
    [*] --> Follower
    Follower --> Candidate: no heartbeat for a random time
    Candidate --> Candidate: nobody won, wait and try again
    Candidate --> Leader: got votes from a majority
    Candidate --> Follower: saw a leader or a higher term
    Leader --> Follower: saw a higher term
```

| Role | Job |
|---|---|
| Follower | Does nothing on its own. Answers the leader and gives votes. |
| Candidate | Asks everyone for votes because it thinks the leader is gone. |
| Leader | Takes client writes, copies them to followers, sends heartbeats. |

A **term** is a counter that only goes up. Think of it as the "election round
number". Each term has at most one leader. If a server sees a bigger term than
its own, it updates and steps down to follower. That one rule removes old
leaders from the game.

## 3. Election, in plain words

Think of a classroom with no teacher.

1. **Everyone waits quietly.** Each student has a secret random timer.
2. **The leader talks regularly** ("heartbeat"). Every time a student hears it,
   their timer restarts.
3. **The leader goes silent.** Whoever's timer runs out *first* stands up and
   says: "New round (term + 1). I vote for myself. Vote for me?"
4. **Each student votes once per round**, for the first fair candidate who asks.
5. **Fair means:** the candidate's log is at least as up to date as mine.
   (Otherwise a candidate with missing entries could win and lose committed data.)
6. **A majority of votes wins.** The winner immediately sends heartbeats, so
   nobody else stands up.

That is the entire election. Five lines to remember:

> Silence, random timer, new term, ask for votes, majority wins.

```mermaid
sequenceDiagram
    autonumber
    participant A as Server A (old leader, crashed)
    participant B as Server B
    participant C as Server C
    participant D as Server D
    participant E as Server E

    Note over B,E: heartbeats stop, timers start counting
    Note over C: C's random timer ends first
    C->>C: term 2, vote for myself
    C->>B: please vote for me (term 2)
    C->>D: please vote for me (term 2)
    C->>E: please vote for me (term 2)
    B-->>C: yes
    D-->>C: yes
    Note over C: 3 of 5 votes (self, B, D) is a majority
    C->>B: heartbeat, I am leader of term 2
    C->>D: heartbeat, I am leader of term 2
    C->>E: heartbeat, I am leader of term 2
```

### Why the timer is random

If all servers used the same timer, they would all stand up together and split
the votes. With a random timer (for example 150 to 300 ms), one server usually
starts first and wins before the others even wake up.

```mermaid
flowchart TB
    subgraph Bad["Same timers: split vote"]
      direction LR
      b1["B asks"] --- b2["C asks"] --- b3["votes split 2 / 2"] --- b4["no winner, repeat"]
    end
    subgraph Good["Random timers: one wins"]
      direction LR
      g1["C wakes first"] --> g2["C asks, others still waiting"] --> g3["majority says yes"] --> g4["C is leader"]
    end
```

If a split vote still happens, nothing breaks. Nobody wins, timers expire
again with new random values, and the next round almost always has a winner.

### The one safety check in voting

A vote is granted only if **both** are true:

```mermaid
flowchart TD
    R["Vote request arrives"] --> T{"Candidate term >= my term?"}
    T -- no --> N["Say no"]
    T -- yes --> V{"Have I already voted<br/>in this term for someone else?"}
    V -- yes --> N
    V -- no --> L{"Is the candidate's log<br/>at least as up to date as mine?"}
    L -- no --> N
    L -- yes --> Y["Say yes, remember the vote, reset my timer"]
```

"Up to date" means: compare the **term of the last entry** first (higher wins),
then the **log length** (longer wins). In this repo the planted bug
`skipLogUpToDateCheck` removes the last box, and the arena shows committed
data getting lost.

## 4. Replication, in plain words

```mermaid
sequenceDiagram
    autonumber
    participant Cl as Client
    participant L as Leader
    participant F1 as Follower 1
    participant F2 as Follower 2

    Cl->>L: write x=5
    L->>L: append to own log (not committed yet)
    par copy to followers
        L->>F1: AppendEntries(x=5)
        L->>F2: AppendEntries(x=5)
    end
    F1-->>L: ok, stored
    Note over L: leader + F1 = 2 of 3 is a majority
    L->>L: mark COMMITTED, apply to state
    L-->>Cl: done
    L->>F2: next heartbeat says "committed up to here"
    F2->>F2: apply to state
```

If a follower's log disagrees (it missed entries, or has extra entries from an
old leader), the leader walks back until the logs match, then overwrites the
follower's tail. The follower never overwrites the leader.

## 5. What can go wrong, and what Raft does

```mermaid
flowchart LR
    subgraph P["Network split: 3 | 2"]
      direction TB
      big["3 servers: majority side<br/>can elect and commit"]
      small["2 servers: minority side<br/>can NOT commit"]
    end
    subgraph K["Leader crashes"]
      direction TB
      k1["heartbeats stop"] --> k2["a follower times out"] --> k3["election, new term"]
    end
    subgraph O["Old leader returns"]
      direction TB
      o1["sees a higher term"] --> o2["steps down to follower"] --> o3["its uncommitted tail is overwritten"]
    end
```

The key: **the minority side can never commit**, because it cannot reach a
majority. So two sides of a split can never both make progress and diverge.

## 6. The safety rules the arena checks

| Rule | Plain meaning |
|---|---|
| One leader per term (`oneLeaderPerTerm`) | Two leaders in the same round is never allowed. |
| Log matching (`logMatching`) | If two logs have an entry with the same index and term, everything before it is identical. |
| Leader completeness (`leaderCompleteness`) | A new leader always has every committed entry. |
| State machine safety (`stateMachineSafety`) | Two servers never apply different commands at the same index. |

## 7. System design for a real implementation

This is the plan if you were building a Raft-based service for real, in any
language. Each box is a responsibility, not a library.

```mermaid
flowchart TB
    Client(["Clients"]) --> API

    subgraph Node["One server process"]
      API["Client API<br/>(redirect to leader if needed)"]
      Core["Raft core<br/>roles, terms, election, replication<br/>(pure logic, no I/O)"]
      Log[("Durable log<br/>append + fsync")]
      Meta[("Durable metadata<br/>currentTerm, votedFor")]
      Snap[("Snapshots")]
      SM["State machine<br/>(the actual data: key-value, etc.)"]
      Timer["Timers<br/>election + heartbeat"]
      Net["Network layer<br/>RPC to peers"]

      API --> Core
      Core --> Log
      Core --> Meta
      Core --> Snap
      Core -->|"apply committed entries"| SM
      Timer --> Core
      Core <--> Net
    end

    Net <-->|"RequestVote / AppendEntries / InstallSnapshot"| Peers(["Other 4 servers"])
```

### The parts that matter

| Part | What to decide | Why |
|---|---|---|
| **Raft core as pure logic** | Make it a function: (state, message or tick) in, (new state, messages out) out. No sockets, no clock inside. | Testable and replayable. This is exactly how this repo's engine works, which is why every run replays from a seed. |
| **Durable storage** | Write `currentTerm`, `votedFor` and log entries to disk and **flush to disk (fsync) before replying**. | If a server votes, crashes, restarts and votes again in the same term, two leaders can appear. |
| **Timers** | Election timeout random, about 10x the network round trip. Heartbeat about a third of the shortest election timeout. | Too short causes needless elections. Too long makes failover slow. |
| **Network** | Assume messages can be lost, delayed, duplicated, reordered. Make every RPC safe to repeat. | Raft already tolerates this, but your code must not break it. |
| **Client API** | Followers redirect (or proxy) to the leader. Give each client request a unique id so a retry is not applied twice. | Clients retry after timeouts; the write may already have committed. |
| **Reads** | Either send reads through the log, or have the leader confirm it is still leader before answering. | A deposed leader can serve stale data otherwise. |
| **Snapshots** | Every N entries, save the state and drop the old log. Send a snapshot to a follower that is too far behind. | The log would grow forever. |
| **Membership changes** | Change one server at a time (or use joint consensus). | Changing many at once can create two disjoint majorities. |
| **Cluster size** | 3 servers survive 1 failure, 5 survive 2. Odd numbers; more is not faster. | Majority = floor(n/2)+1. Every write waits for a majority. |
| **Observability** | Expose term, role, leader id, commit index, last applied, election count. | "Why is there no leader?" is the first production question. |
| **Testing** | Simulated clock and network, random seeds, fault injection, invariant checks every step. | This is the whole idea of this repo. Most Raft bugs only show under bad timing. |

### Typical failure budget

| Cluster size | Majority | Servers that can fail | Notes |
|---|---|---|---|
| 1 | 1 | 0 | No fault tolerance. |
| 3 | 2 | 1 | Common minimum. |
| 5 | 3 | 2 | What the arena uses. |
| 7 | 4 | 3 | Slower writes, rarely needed. |

### Build order (what to do first)

```mermaid
flowchart LR
    s1["1. Pure core:<br/>roles + terms"] --> s2["2. Election<br/>+ vote rules"]
    s2 --> s3["3. Log replication<br/>+ commit index"]
    s3 --> s4["4. Simulated network<br/>+ fault injection"]
    s4 --> s5["5. Invariant checker<br/>every tick"]
    s5 --> s6["6. Durable storage<br/>+ restart"]
    s6 --> s7["7. Client API<br/>+ dedup"]
    s7 --> s8["8. Snapshots<br/>+ membership"]
```

Do **4 and 5 before 6 to 8**. If you can break your own cluster in a simulator
within seconds, you find the bugs while they are cheap. That is the point of
the chaos arena in this repo.

## 8. The common mistakes (all of them are in the paper's warnings)

| Mistake | What goes wrong | Seen in this repo |
|---|---|---|
| Skip the "log up to date" check when voting | A node with missing entries becomes leader and committed data is lost. | planted bug `skipLogUpToDateCheck` |
| Commit an old-term entry by counting replicas | An entry that looks safe can still be overwritten. A leader should only count replicas for entries of **its own term**. | planted bug `commitOldTermEntries` |
| Not saving `votedFor` before replying | Restart, vote again, two leaders in a term. | not modelled; a real system must |
| Same timeout on every node | Repeated split votes. | the random range is in `engine/src/config.ts` |
| Serving reads from any leader without checking | Stale reads from a deposed leader. | not modelled |

## 9. Where to read more

- The Raft paper, "In Search of an Understandable Consensus Algorithm" (Ongaro and Ousterhout). Figure 2 is the whole algorithm on one page.
- https://raft.github.io/ , the official page with the interactive visualization.
- This repo: [results](results.md), [engine plan](plan-engine.md), [day-1 notes](day1-summary.md).
