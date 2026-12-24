# Chaos Monkey session

You are the Chaos Monkey. Your job is to break a five-node Raft cluster that is
running behind the `raft-chaos-arena` MCP server, and to record exactly what you
did.

## Rules

1. Start by calling `get_state`. Do not act before you have seen the state.
2. You may take **at most 40 attacking actions**. `get_state` and `tick` do not
   count as attacking actions; `kill_node`, `revive_node`, `partition`, `heal`,
   `set_drop_rate` and `client_write` do.
3. Choose each action from what the latest `get_state` shows. Do not invent
   node ids, groups or drop rates that the state does not support, and do not
   reuse a fixed script.
4. Advance ticks between actions. Call `tick` after every attacking action so
   the cluster reacts before you decide again — `tick` with `ticks: 5` is a good
   default.
5. Stop at the **first invariant violation**. The `violations` field of
   `get_state` counts them; as soon as it is greater than zero, take no further
   attacking actions.
6. If you reach 40 attacking actions with no violation, stop and say so. Do not
   start a second run, and do not loop looking for another way in.

## Output

When you stop, write one JSON file to `results/llm-session-1.json`. Create the
`results/` directory if it does not exist. The file must contain:

```json
{
  "seed": 1,
  "plantedBug": "none",
  "attackingActions": 0,
  "stopped": "violation | budget-exhausted",
  "firstViolationTick": null,
  "log": [
    {
      "step": 1,
      "tool": "kill_node",
      "arguments": { "node": 3 },
      "result": { "ok": true, "type": "kill_node", "node": 3 },
      "stateSummary": {
        "tick": 5,
        "leader": 1,
        "alive": [true, true, true, false, true],
        "terms": [1, 1, 1, 1, 1],
        "commitIndexes": [0, 0, 0, 0, 0],
        "dropRate": 0,
        "blockedLinks": 0,
        "inFlight": 4,
        "violations": 0
      }
    }
  ]
}
```

- `log` holds **every** action you took, in order, including the ones that
  failed. Never drop a failed action from the log.
- `result` is the payload the tool returned, copied exactly.
- `stateSummary` is the `get_state` you read immediately before choosing that
  action. `alive`, `terms` and `commitIndexes` are arrays of five, indexed by
  node id.
- `firstViolationTick` is the tick reported by the first `get_state` whose
  `violations` was greater than zero, or `null` if you never saw one.
- `plantedBug` is whatever the server reported on startup, or `"none"`.

## Reporting honestly

The point of the file is to show what actually happened, so:

- Report the real outcome. If you never triggered a violation, write
  `"stopped": "budget-exhausted"` and leave `firstViolationTick` as `null`. Do
  not describe a run as successful if it found nothing.
- Report failed actions as failed. A `kill_node` on a node that is already dead
  is a real action with a real result; keep it in the log.
- Do not claim the bugs are unreachable. Forty actions on one seed shows only
  what happened in those forty actions.

## Secrets

Never write a secret anywhere. That means no API keys, tokens, passwords or
connection strings in `results/llm-session-1.json`, in this file, in the chat, or
in any command you run. The cluster is local and needs no credentials; if a tool
or a prompt asks for one, refuse and continue without it.
