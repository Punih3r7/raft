import { describe, expect, it } from 'vitest';
import { applyAction, getState } from '../src/chaos';
import { Cluster } from '../src/cluster';
import { DEFAULT_CONFIG } from '../src/config';
import {
  RandomAttacker,
  ScriptedAttacker,
  TIGHT_TIMING_DROP_RATE,
  isWait,
  type Attacker,
  type AttackerDecision,
} from '../src/attackers';
import type { ChaosAction, ClusterStateSnapshot } from '../src/chaos';
import type { NodeId } from '../src/types';

function snapshotOf(cluster: Cluster): ClusterStateSnapshot {
  return getState(cluster);
}

/**
 * Hand-built snapshot for rule tests: a leader whose log has reached exactly
 * one follower. `cluster.node(id)` returns a copy, so a rule test cannot force
 * this shape by editing a live cluster.
 */
function weakLeaderSnapshot(leader: NodeId, caughtUp: NodeId): ClusterStateSnapshot {
  const ids: NodeId[] = [0, 1, 2, 3, 4];
  return {
    tick: 100,
    seed: 1,
    leader,
    nodes: ids.map((id) => ({
      id,
      alive: true,
      role: id === leader ? 'leader' : 'follower',
      term: 2,
      commitIndex: 0,
      logLength: id === leader || id === caughtUp ? 3 : 0,
      votedFor: id === leader ? id : null,
    })),
    dropRate: 0,
    blockedLinks: 0,
    inFlight: 0,
    violations: 0,
  };
}

function electedCluster(seed = 1): Cluster {
  const cluster = new Cluster({ seed });
  cluster.tickFor(60);
  return cluster;
}

/** Applies a decision, treating a wait as a no-op. Returns the result or null. */
function apply(cluster: Cluster, decision: AttackerDecision) {
  if (isWait(decision)) return null;
  return applyAction(cluster, decision);
}

/** Runs an attacker against a cluster for a number of ticks. */
function drive(cluster: Cluster, attacker: Attacker, ticks: number): AttackerDecision[] {
  const decisions: AttackerDecision[] = [];
  for (let tick = 0; tick < ticks; tick += 1) {
    const decision = attacker.decide(snapshotOf(cluster));
    decisions.push(decision);
    apply(cluster, decision);
    cluster.step();
  }
  return decisions;
}

describe('random attacker', () => {
  it('only ever returns a wait or a known chaos action', () => {
    const cluster = electedCluster();
    const attacker = new RandomAttacker({ seed: 3 });

    const decisions = drive(cluster, attacker, 300);
    const allowed = new Set([
      'wait',
      'kill_node',
      'revive_node',
      'partition',
      'heal',
      'set_drop_rate',
      'client_write',
    ]);

    for (const decision of decisions) expect(allowed).toContain(decision.type);
  });

  it('sometimes waits and sometimes acts', () => {
    const cluster = electedCluster();
    const attacker = new RandomAttacker({ seed: 5, waitRate: 0.5 });

    const decisions = drive(cluster, attacker, 300);
    const waits = decisions.filter(isWait).length;

    expect(waits).toBeGreaterThan(0);
    expect(waits).toBeLessThan(decisions.length);
  });

  it('always waits when the wait rate is 1', () => {
    const cluster = electedCluster();
    const attacker = new RandomAttacker({ seed: 9, waitRate: 1 });

    const decisions = drive(cluster, attacker, 50);

    expect(decisions.every(isWait)).toBe(true);
  });

  it('never waits when the wait rate is 0', () => {
    const cluster = electedCluster();
    const attacker = new RandomAttacker({ seed: 9, waitRate: 0 });

    const decisions = drive(cluster, attacker, 50);

    expect(decisions.some(isWait)).toBe(false);
  });

  it('is deterministic for the same seed and snapshots', () => {
    const run = () => {
      const cluster = electedCluster(4);
      const attacker = new RandomAttacker({ seed: 11 });
      return drive(cluster, attacker, 200);
    };

    expect(run()).toEqual(run());
  });

  it('produces a different action sequence for a different seed', () => {
    const run = (seed: number) => {
      const cluster = electedCluster(4);
      const attacker = new RandomAttacker({ seed });
      return drive(cluster, attacker, 200);
    };

    expect(run(11)).not.toEqual(run(12));
  });

  it('does not mutate the snapshot it is given', () => {
    const cluster = electedCluster();
    const attacker = new RandomAttacker({ seed: 2 });
    const snapshot = snapshotOf(cluster);
    const before = JSON.stringify(snapshot);

    attacker.decide(snapshot);

    expect(JSON.stringify(snapshot)).toBe(before);
  });

  it('never targets a node id outside 0..4', () => {
    const cluster = electedCluster();
    const attacker = new RandomAttacker({ seed: 21, waitRate: 0 });

    for (let tick = 0; tick < 300; tick += 1) {
      const decision = attacker.decide(snapshotOf(cluster));
      if (decision.type === 'kill_node' || decision.type === 'revive_node') {
        expect([0, 1, 2, 3, 4]).toContain(decision.node);
      }
      apply(cluster, decision);
      cluster.step();
    }
  });

  it('leaves the cluster free of invariant violations', () => {
    const cluster = electedCluster(7);
    const attacker = new RandomAttacker({ seed: 31 });

    drive(cluster, attacker, 400);

    expect(cluster.violations()).toEqual([]);
  });
});

describe('scripted attacker: isolate-weak-leader', () => {
  it('partitions a leader that has replicated to exactly one follower', () => {
    const leader = 4 as NodeId;
    const caughtUp = 0 as NodeId;

    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(weakLeaderSnapshot(leader, caughtUp));

    expect(choice.rule).toBe('isolate-weak-leader');
    expect(choice.decision.type).toBe('partition');
    const groups = (choice.decision as Extract<ChaosAction, { type: 'partition' }>).groups;
    expect(groups[0]).toEqual([leader, caughtUp]);
    expect(groups[1]).toEqual([1, 2, 3]);
  });

  it('applies the partition to a live cluster without error', () => {
    const cluster = electedCluster();
    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(weakLeaderSnapshot(4 as NodeId, 0 as NodeId));

    const result = apply(cluster, choice.decision);

    expect(result?.ok).toBe(true);
    expect(cluster.blockedLinks()).toHaveLength(6);
  });

  it('does not fire when the leader has reached a majority', () => {
    const cluster = electedCluster();
    cluster.submit({ kind: 'set', key: 'a', value: 1 });
    cluster.tickFor(30);

    const snapshot = snapshotOf(cluster);
    const leader = snapshot.leader as NodeId;
    const caughtUp = snapshot.nodes.filter(
      (node) => node.id !== leader && node.logLength >= snapshot.nodes[leader]!.logLength,
    );
    expect(caughtUp.length).toBeGreaterThan(1);

    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(snapshot);

    expect(choice.rule).not.toBe('isolate-weak-leader');
  });

  it('does not fire when the leader log is empty', () => {
    const cluster = electedCluster();
    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(snapshotOf(cluster));

    expect(choice.rule).not.toBe('isolate-weak-leader');
  });
});

describe('scripted attacker: kill-after-vote', () => {
  it('kills a follower on the tick after it grants a vote', () => {
    const cluster = new Cluster({ seed: 1 });
    const attacker = new ScriptedAttacker();

    // Tick until some node has just granted a vote.
    let choice = attacker.choose(snapshotOf(cluster));
    for (let tick = 0; tick < 200 && choice.rule !== 'kill-after-vote'; tick += 1) {
      apply(cluster, choice.decision);
      cluster.step();
      choice = attacker.choose(snapshotOf(cluster));
    }

    expect(choice.rule).toBe('kill-after-vote');
    expect(choice.decision.type).toBe('kill_node');
    const victim = (choice.decision as Extract<ChaosAction, { type: 'kill_node' }>).node;
    expect(cluster.node(victim).votedFor).not.toBeNull();
  });

  it('never targets a leader under this rule', () => {
    const cluster = new Cluster({ seed: 3 });
    const attacker = new ScriptedAttacker();

    for (let tick = 0; tick < 300; tick += 1) {
      const choice = attacker.choose(snapshotOf(cluster));
      if (choice.rule === 'kill-after-vote') {
        const victim = (choice.decision as Extract<ChaosAction, { type: 'kill_node' }>).node;
        expect(cluster.node(victim).role).not.toBe('leader');
      }
      apply(cluster, choice.decision);
      cluster.step();
    }
  });
});

describe('scripted attacker: tight-election-timing', () => {
  it('raises the drop rate while a candidate is running', () => {
    const cluster = new Cluster({ seed: 1 });
    const attacker = new ScriptedAttacker();

    let choice = attacker.choose(snapshotOf(cluster));
    for (let tick = 0; tick < 200 && choice.rule !== 'tight-election-timing'; tick += 1) {
      apply(cluster, choice.decision);
      cluster.step();
      choice = attacker.choose(snapshotOf(cluster));
    }

    expect(choice.rule).toBe('tight-election-timing');
    expect(choice.decision).toEqual({
      type: 'set_drop_rate',
      dropRate: TIGHT_TIMING_DROP_RATE,
    });
  });

  it('does not raise it again when the rate is already high', () => {
    const cluster = new Cluster({ seed: 1 });
    applyAction(cluster, { type: 'set_drop_rate', dropRate: TIGHT_TIMING_DROP_RATE });
    const attacker = new ScriptedAttacker();

    let choice = attacker.choose(snapshotOf(cluster));
    for (let tick = 0; tick < 200 && choice.rule !== 'tight-election-timing'; tick += 1) {
      apply(cluster, choice.decision);
      cluster.step();
      choice = attacker.choose(snapshotOf(cluster));
    }

    expect(choice.rule).not.toBe('tight-election-timing');
  });
});

describe('scripted attacker: recover-quorum', () => {
  it('revives a node when two or fewer are alive', () => {
    const cluster = electedCluster();
    for (const id of [0, 1, 2] as NodeId[]) applyAction(cluster, { type: 'kill_node', node: id });

    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(snapshotOf(cluster));

    expect(choice.rule).toBe('recover-quorum');
    expect(choice.decision.type).toBe('revive_node');
  });

  it('does not revive while a healthy majority is alive', () => {
    const cluster = electedCluster();
    applyAction(cluster, { type: 'kill_node', node: 0 });

    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(snapshotOf(cluster));

    expect(choice.rule).not.toBe('recover-quorum');
  });
});

describe('scripted attacker: general behaviour', () => {
  it('sends a client write when the cluster is healthy', () => {
    const cluster = electedCluster();
    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(snapshotOf(cluster));

    expect(choice.rule).toBe('steady-write-load');
    expect(choice.decision.type).toBe('client_write');
  });

  it('waits when there is no leader and nothing to recover', () => {
    const cluster = new Cluster({ seed: 1 });
    const attacker = new ScriptedAttacker();
    const choice = attacker.choose(snapshotOf(cluster));

    expect(choice.decision).toEqual({ type: 'wait' });
    expect(choice.rule).toBe('idle');
  });

  it('exposes the rule it used on the last decision', () => {
    const cluster = electedCluster();
    const attacker = new ScriptedAttacker();

    attacker.decide(snapshotOf(cluster));

    expect(attacker.lastRule).toBe('steady-write-load');
  });

  it('is deterministic for the same seed and snapshots', () => {
    const run = () => {
      const cluster = new Cluster({ seed: 6 });
      const attacker = new ScriptedAttacker();
      const rules: string[] = [];
      for (let tick = 0; tick < 250; tick += 1) {
        const choice = attacker.choose(snapshotOf(cluster));
        rules.push(choice.rule);
        apply(cluster, choice.decision);
        cluster.step();
      }
      return rules;
    };

    expect(run()).toEqual(run());
  });

  it('uses more than one rule over a long run', () => {
    const cluster = new Cluster({ seed: 6 });
    const attacker = new ScriptedAttacker();
    const rules = new Set<string>();

    for (let tick = 0; tick < 400; tick += 1) {
      const choice = attacker.choose(snapshotOf(cluster));
      rules.add(choice.rule);
      apply(cluster, choice.decision);
      cluster.step();
    }

    expect(rules.size).toBeGreaterThan(2);
  });

  it('never triggers an invariant violation', () => {
    const cluster = new Cluster({ seed: 9 });
    const attacker = new ScriptedAttacker();

    for (let tick = 0; tick < 500; tick += 1) {
      apply(cluster, attacker.decide(snapshotOf(cluster)));
      cluster.step();
    }

    expect(cluster.violations()).toEqual([]);
  });

  it('leaves the cluster free of violations across several seeds', () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const cluster = new Cluster({ seed });
      const attacker = new ScriptedAttacker();
      for (let tick = 0; tick < 300; tick += 1) {
        apply(cluster, attacker.decide(snapshotOf(cluster)));
        cluster.step();
      }
      expect(cluster.violations(), `seed ${seed}`).toEqual([]);
    }
  });

  it('only needs the get_state snapshot, never the cluster itself', () => {
    const cluster = electedCluster();
    const attacker = new ScriptedAttacker();
    const snapshot = snapshotOf(cluster);
    const before = JSON.stringify(snapshot);

    attacker.decide(snapshot);

    expect(JSON.stringify(snapshot)).toBe(before);
    expect(DEFAULT_CONFIG.bugs?.skipLogUpToDateCheck).toBe(false);
  });
});
