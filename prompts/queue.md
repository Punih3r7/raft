Read puku.md and README.md in this workspace. Plan the Raft engine that will live in engine/: list the TypeScript types (NodeId, Role, Term, LogEntry, RequestVote and AppendEntries messages and their replies), a seeded random number generator module, and a tick-based virtual clock. Write the plan to docs/plan-engine.md. Do not write any code yet.
---
Create engine/ as a TypeScript package using vitest: package.json, tsconfig.json and one passing placeholder test. Run npm install and npm test, and tell me the exact result.
---
In engine/src implement the seeded RNG (same seed gives the same sequence) and the virtual clock, each with vitest tests. Run npm test and report the result.
---
In engine/src implement the Raft node state machine for leader election only: roles follower, candidate and leader, randomized election timeout from the seeded RNG, RequestVote handling with one vote per term and the log up-to-date check, and heartbeats. The node must be a pure function of its inputs (time and incoming messages) and return outgoing messages. Add vitest tests, run npm test and report the result.
---
Extend the node with log replication: AppendEntries with the prevLogIndex and prevLogTerm check, truncation of conflicting entries, nextIndex and matchIndex on the leader, and commit index advancement only for entries of the current term once a majority has them. Add tests, run npm test and report the result.
---
In engine/src add a simulated network (configurable latency, message drop rate, partitions, node crash and restart where a crashed node keeps term, vote and log) and a Cluster class that runs 5 nodes tick by tick from one seed. Add tests: a leader is elected within a bounded number of ticks, killing the leader causes a new election, and the same seed gives the identical run. Run npm test and report the result.
---
Add an invariant checker that runs after every tick: at most one leader per term, log matching, state machine safety, and leader completeness. Make the Cluster report violations with the tick number and seed. Add tests with healthy runs that must produce no violations. Run npm test and report the result.
---
Add two switchable planted bugs to the node: (1) grant votes without checking that the candidate's log is up to date, (2) advance the commit index by replica count for entries from older terms. Add a script engine/src/hunt.ts that runs many seeds with random crashes, partitions and client writes and prints which seeds trigger an invariant violation for each bug. Add a test that each bug is caught by at least one seed within 500 seeds, and that no violation occurs with both bugs off. Run npm test and report the result.
---
Write docs/day1-summary.md describing what was built, how to run the tests and the hunt script, and which parts are not finished. Then run npm test one last time and report the result.
