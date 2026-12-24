/**
 * Scripted adversarial attacker.
 *
 * Applies a fixed priority list of Raft-aware rules, aimed at the moments
 * where the protocol is most fragile:
 *
 * 1. `isolate-weak-leader` — a leader that has replicated to only one
 *    follower is cut off from the other three, so its writes can no longer
 *    reach a majority.
 * 2. `kill-after-vote` — the tick after a follower grants a vote, that
 *    follower is killed, wasting the vote and the election round.
 * 3. `tight-election-timing` — while an election is in flight, drop rate goes
 *    to 0.9 so vote replies and heartbeats are starved.
 * 4. `recover-quorum` — if the cluster has lost its quorum, revive a node so
 *    the game can continue.
 * 5. `steady-write-load` — otherwise, send a client write to keep the log
 *    moving.
 *
 * The attacker only ever sees a `get_state` snapshot, so every rule is
 * expressed in terms of that snapshot.
 */

import type { ChaosAction, ClusterStateSnapshot, NodeSummary } from '../chaos';
import type { NodeId } from '../types';
import type { Attacker, AttackerChoice, AttackerDecision } from './types';

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

/** Drop rate used while an election is in flight. */
export const TIGHT_TIMING_DROP_RATE = 0.9;

function isLeader(node: NodeSummary | undefined): boolean {
  return node?.role === 'leader';
}

function aliveNodes(snapshot: ClusterStateSnapshot): NodeSummary[] {
  return ALL_IDS.map((id) => snapshot.nodes[id]).filter(
    (node): node is NodeSummary => node !== undefined && node.alive,
  );
}

export class ScriptedAttacker implements Attacker {
  readonly name = 'scripted';
  /** Rule chosen on the previous decision, exposed for tests and logs. */
  lastRule = 'idle';
  private previous: ClusterStateSnapshot | null = null;

  /** Full decision with the rule that produced it. */
  choose(snapshot: ClusterStateSnapshot): AttackerChoice {
    const choice = this.evaluate(snapshot);
    this.lastRule = choice.rule;
    this.previous = snapshot;
    return choice;
  }

  decide(snapshot: ClusterStateSnapshot): AttackerDecision {
    return this.choose(snapshot).decision;
  }

  private evaluate(snapshot: ClusterStateSnapshot): AttackerChoice {
    const alive = aliveNodes(snapshot);
    const leader = snapshot.nodes.find(isLeader);

    // 1. A leader that has only reached one follower is one step from losing
    //    its quorum; isolate it from everyone except that follower.
    if (leader && leader.logLength > 0) {
      const followers = alive.filter((node) => node.id !== leader.id);
      const caughtUp = followers.filter((node) => node.logLength >= leader.logLength);
      if (followers.length >= 3 && caughtUp.length === 1) {
        const keep = caughtUp[0] as NodeSummary;
        const others = followers.filter((node) => node.id !== keep.id).map((node) => node.id);
        return {
          rule: 'isolate-weak-leader',
          decision: { type: 'partition', groups: [[leader.id, keep.id], others] },
        };
      }
    }

    // 2. A vote granted on the previous tick was just wasted: kill the voter.
    if (this.previous) {
      for (const node of alive) {
        const before = this.previous.nodes[node.id];
        if (before && before.votedFor === null && node.votedFor !== null && node.role !== 'leader') {
          return { rule: 'kill-after-vote', decision: { type: 'kill_node', node: node.id } };
        }
      }
    }

    // 3. Starve an election in progress.
    const electionRunning = alive.some((node) => node.role === 'candidate');
    if (electionRunning && snapshot.dropRate < TIGHT_TIMING_DROP_RATE) {
      return {
        rule: 'tight-election-timing',
        decision: { type: 'set_drop_rate', dropRate: TIGHT_TIMING_DROP_RATE },
      };
    }

    // 4. Restore a quorum so the cluster can make progress again.
    if (alive.length <= 2) {
      const dead = ALL_IDS.find((id) => snapshot.nodes[id]?.alive === false);
      if (dead !== undefined) {
        return { rule: 'recover-quorum', decision: { type: 'revive_node', node: dead } };
      }
    }

    // 5. Keep client load on the leader.
    if (snapshot.leader !== null) {
      return {
        rule: 'steady-write-load',
        decision: { type: 'client_write', key: `s${snapshot.tick}`, value: snapshot.tick },
      };
    }

    return { rule: 'idle', decision: { type: 'wait' } };
  }
}
