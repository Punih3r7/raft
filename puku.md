# Raft Chaos Arena — agent rules

## Project
Browser game that simulates a 5-node Raft cluster. The user defends it; an AI Chaos Monkey attacks it via MCP tools.

## Stack
- TypeScript everywhere. Engine is pure TS with no DOM, no timers, no `Math.random`.
- UI: React + SVG, built with Vite.
- Tests: vitest. Write the test first for every engine rule.
- MCP server: Node, stdio JSON-RPC. Never write non-JSON to stdout.

## Hard rules
1. The engine is deterministic: seeded RNG and a virtual tick clock only. Same seed gives the same run.
2. The engine never imports from `ui/` or `mcp/`.
3. After any engine change, run the tests and the invariant checker before saying it works.
4. Invariants checked every tick: one leader per term, committed entries never lost, log matching.
5. Make small diffs. One feature per chat. Do not rewrite whole files.
6. If a tool call or edit fails, say so plainly. Never report success on a failure.

## Bug log
Whenever Puku itself misbehaves (bad patch, ignored rule, wrong tool call, forgot context), add a row to `docs/bug-log.md`.
