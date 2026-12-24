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
---
Create ui/ as a Vite + React + TypeScript app that imports the Cluster from ../engine. Render the 5 nodes as an SVG ring: colour by role (follower, candidate, leader), show term and commit index, show each node's log as small blocks coloured by term, and animate in-flight messages as dots. Add play, pause and speed controls driven by the cluster tick loop. Set Vite base to './' and make npm run build work. Report the build result.
---
Add controls to the UI: kill and revive a node, partition into two groups, heal, a message drop-rate slider, and a button to send a client command to the leader. Show a red banner when the invariant checker reports a violation, including the tick and seed. Run npm run build and report the result.
---
In engine/src/chaos.ts define typed chaos actions: kill_node, revive_node, partition (groups), heal, set_drop_rate, client_write, and get_state (a plain JSON snapshot of roles, terms, commit indexes, log lengths and leader). Implement applyAction(cluster, action) returning a result object, and use it from the UI buttons. Add vitest tests for every action. Run npm test and report the result.
---
Create mcp/ as a Node stdio MCP server with no third-party dependencies, speaking JSON-RPC 2.0 over newline-delimited stdin and stdout. It must never print anything except JSON to stdout (logs go to stderr). Implement initialize, tools/list and tools/call, exposing the chaos actions from engine/src/chaos.ts as tools on one headless Cluster per server process, plus a tick tool that advances N ticks. Write a test that spawns the server, sends initialize, tools/list and a few tools/call requests, and checks the replies. Run it and report the result.
---
In engine/src/attackers define an Attacker interface (observe the get_state snapshot, return one chaos action or a wait). Implement a random attacker and a scripted adversarial attacker (for example: partition the leader away right after it replicates to only one follower, kill the leader just after it grants a vote, force tight election timing). Add tests. Run npm test and report the result.
---
Write an experiment runner engine/src/experiment.ts: for each planted bug and each attacker, run N seeds with a fixed action budget and record how many actions it took until the first invariant violation (or none). Write raw results to results/experiment.json and a markdown table to docs/results.md. Run it with a small N so it finishes quickly, and report the table. Do not claim any conclusion beyond what the numbers show.
---
Add an LLM attacker adapter in engine/src/attackers/llm.ts that calls an OpenAI-compatible chat completions endpoint (URL, model and key come from environment variables and must never be committed), asks for one JSON chaos action, validates it, falls back to the random attacker on invalid output, and records the token usage for every decision. Make the HTTP client injectable and unit test everything with a fake client. Do not call any real API. Run npm test and report the result.
---
Add a scoreboard to the UI: modes Human, Random attacker and Scripted attacker against a defender policy, with a score based on ticks the cluster kept a working leader and quorum minus invariant violations, plus a replay of the last run from its seed. Configure the production build to output into docs/arena so GitHub Pages can serve it from /docs. Run npm run build and report the result.
---
Update README.md with what the project is, how to run the engine tests, the UI, the hunt script, the MCP server and the experiment, the results table from docs/results.md, and an honest limitations section (simulated network, no snapshots or membership changes, small samples). Then run every test and the build one final time and report the results.
