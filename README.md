# Raft Chaos Arena

Interactive Raft consensus game: a human defends a 5-node cluster against an AI Chaos Monkey that attacks through MCP tools. Built entirely in Puku Editor; every editor failure is logged.

## What makes it different from existing Raft visualizers
- AI agent attacker via a stdio MCP server (multi-step plans, not random kills)
- Human vs AI scoreboard (uptime, elections, data loss)
- Linearizability check on client writes
- Editor reliability report from `docs/bug-log.md`

## Layout
- `engine/` deterministic Raft simulator + invariant checker (pure TS, seeded RNG, tick clock)
- `ui/` React/SVG arena: topology, controls, scoreboard
- `mcp/` stdio MCP server: `kill_node`, `revive_node`, `partition`, `heal`, `set_drop_rate`, `get_state`
- `docs/bug-log.md` Puku findings
- `docs/report/` final summary

## 3-day plan
| Day | Goal | Done when |
|---|---|---|
| 1 | Engine + tests, invariants (one leader per term, committed entries kept), simple 5-node view | Killing the leader shows a re-election |
| 2 | Partition/heal/drop controls, MCP server, AI attacker (scripted first, then LLM) | Agent breaks the cluster through MCP tools |
| 3 | Scoring + Human vs AI, linearizability check, bug-log report, README, demo run | 3-minute demo runs end to end |

## Cut first if short on time
Replay scrubber, linearizability check, LLM attacker (keep the scripted one).
