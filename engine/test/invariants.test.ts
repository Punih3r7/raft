import { describe, expect, it } from 'vitest';
import { Cluster } from '../src/cluster';
import { checkInvariants, createChecker, type CheckerState, type Violation } from '../src/invariants';
import { createNode } from '../src/node';
import { createRng } from '../src/rng';
import type { LogEntry, NodeId, NodeState } from '../src/types';

function entry(term: number, index: number, value = 0): LogEntry {
  return { term, index, command: { kind: 'set', key: 'k', value } };
}

function nodeWith(id: NodeId, overrides: Partial<NodeState> = {}): NodeState {
  const base = createNode(id, createRng(id + 1));
  return { ...base, role: 'follower', currentTerm: 1, ...overrides };
}

/** Runs the checker over a fixed state, as a single tick. */
function check(nodes: readonly NodeState[], checker: CheckerState = createChecker()): Violation[] {
  return checkInvariants(nodes, checker, 42, 7);
}

describe('invariant checker: one leader per term', () => {
  it('passes with a single leader', () => {
    const nodes = [
      nodeWith(0, { role: 'leader', currentTerm: 2 }),
      nodeWith(1, { currentTerm: 2 }),
      nodeWith(2, { currentTerm: 2 }),
    ];

    expect(check(nodes)).toEqual([]);
  });

  it('passes with one leader in each of two different terms', () => {
    const nodes = [
      nodeWith(0, { role: 'leader', currentTerm: 2 }),
      nodeWith(1, { role: 'leader', currentTerm: 3 }),
    ];

    expect(check(nodes)).toEqual([]);
  });

  it('fails when two nodes are leader in the same term', () => {
    const nodes = [
      nodeWith(0, { role: 'leader', currentTerm: 2 }),
      nodeWith(1, { role: 'leader', currentTerm: 2 }),
    ];

    const violations = check(nodes);
    expect(violations).toHaveLength(1);
    expect(violations[0]!.invariant).toBe('oneLeaderPerTerm');
    expect(violations[0]!.tick).toBe(42);
    expect(violations[0]!.seed).toBe(7);
    expect(violations[0]!.detail).toContain('term 2');
    expect(violations[0]!.detail).toContain('0');
    expect(violations[0]!.detail).toContain('1');
  });

  it('fails when a node becomes a second leader in a term already led', () => {
    const checker = createChecker();
    const first = [nodeWith(0, { role: 'leader', currentTerm: 2 }), nodeWith(1)];
    expect(check(first, checker)).toEqual([]);

    const second = [nodeWith(0, { currentTerm: 2 }), nodeWith(1, { role: 'leader', currentTerm: 2 })];
    const violations = check(second, checker);

    expect(violations).toHaveLength(1);
    expect(violations[0]!.invariant).toBe('oneLeaderPerTerm');
  });
});

describe('invariant checker: log matching', () => {
  it('passes for identical logs', () => {
    const log = [entry(1, 1), entry(1, 2), entry(2, 3)];
    const nodes = [nodeWith(0, { log: [...log] }), nodeWith(1, { log: [...log] })];

    expect(check(nodes)).toEqual([]);
  });

  it('passes when logs diverge in term at some index', () => {
    const nodes = [
      nodeWith(0, { log: [entry(1, 1), entry(1, 2)] }),
      nodeWith(1, { log: [entry(1, 1), entry(2, 2)] }),
    ];

    expect(check(nodes)).toEqual([]);
  });

  it('passes when one log is a prefix of the other', () => {
    const nodes = [
      nodeWith(0, { log: [entry(1, 1)] }),
      nodeWith(1, { log: [entry(1, 1), entry(1, 2), entry(1, 3)] }),
    ];

    expect(check(nodes)).toEqual([]);
  });

  it('fails when an earlier entry differs despite a matching later entry', () => {
    const nodes = [
      nodeWith(0, { log: [entry(1, 1, 1), entry(2, 2)] }),
      nodeWith(1, { log: [entry(1, 1, 9), entry(2, 2)] }),
    ];

    const violations = check(nodes);
    expect(violations).toHaveLength(1);
    expect(violations[0]!.invariant).toBe('logMatching');
    expect(violations[0]!.detail).toContain('index 1');
  });

  it('fails when a command differs at an index with the same term', () => {
    const nodes = [
      nodeWith(0, { log: [entry(1, 1, 1)] }),
      nodeWith(1, { log: [entry(1, 1, 2)] }),
    ];

    const violations = check(nodes);
    expect(violations).toHaveLength(1);
    expect(violations[0]!.invariant).toBe('logMatching');
  });
});

describe('invariant checker: state machine safety', () => {
  it('passes when every node commits the same entries', () => {
    const log = [entry(1, 1), entry(1, 2)];
    const nodes = [
      nodeWith(0, { log: [...log], commitIndex: 2 }),
      nodeWith(1, { log: [...log], commitIndex: 2 }),
      nodeWith(2, { log: [...log], commitIndex: 1 }),
    ];

    expect(check(nodes)).toEqual([]);
  });

  it('fails when a node commits a different entry at a committed index', () => {
    const nodes = [
      nodeWith(0, { log: [entry(1, 1, 1)], commitIndex: 1 }),
      nodeWith(1, { log: [entry(1, 1, 2)], commitIndex: 1 }),
    ];

    const violations = check(nodes);
    const safety = violations.filter((violation) => violation.invariant === 'stateMachineSafety');
    expect(safety).toHaveLength(1);
  });

  it('fails when an entry is committed after a different one at that index', () => {
    const checker = createChecker();
    const first = [nodeWith(0, { log: [entry(1, 1, 1)], commitIndex: 1 })];
    expect(check(first, checker)).toEqual([]);

    const second = [nodeWith(1, { log: [entry(1, 1, 2)], commitIndex: 1 })];
    const violations = check(second, checker);

    expect(violations.filter((v) => v.invariant === 'stateMachineSafety')).toHaveLength(1);
  });

  it('ignores uncommitted entries', () => {
    const nodes = [
      nodeWith(0, { log: [entry(1, 1, 1), entry(1, 2, 1)], commitIndex: 1 }),
      nodeWith(1, { log: [entry(1, 1, 1), entry(1, 2, 2)], commitIndex: 1 }),
    ];

    expect(check(nodes)).toEqual([]);
  });
});

describe('invariant checker: leader completeness', () => {
  it('passes when a later leader holds every committed entry', () => {
    const checker = createChecker();
    const log = [entry(1, 1), entry(2, 2)];

    const first = [
      nodeWith(0, { role: 'leader', currentTerm: 1, log: [log[0]!], commitIndex: 1 }),
      nodeWith(1, { log: [log[0]!] }),
    ];
    expect(check(first, checker)).toEqual([]);

    const second = [
      nodeWith(1, { role: 'leader', currentTerm: 2, log: [...log], commitIndex: 2 }),
      nodeWith(0, { log: [...log] }),
    ];
    expect(check(second, checker)).toEqual([]);
  });

  it('fails when a later leader is missing a committed entry', () => {
    const checker = createChecker();

    const first = [
      nodeWith(0, { role: 'leader', currentTerm: 1, log: [entry(1, 1)], commitIndex: 1 }),
    ];
    expect(check(first, checker)).toEqual([]);

    const second = [nodeWith(1, { role: 'leader', currentTerm: 2, log: [] })];
    const violations = check(second, checker);

    expect(violations.filter((v) => v.invariant === 'leaderCompleteness')).toHaveLength(1);
    expect(violations[0]!.detail).toContain('leader of term 2');
  });

  it('fails when a later leader holds an entry with a different term', () => {
    const checker = createChecker();

    const first = [
      nodeWith(0, { role: 'leader', currentTerm: 1, log: [entry(1, 1)], commitIndex: 1 }),
    ];
    check(first, checker);

    const second = [nodeWith(1, { role: 'leader', currentTerm: 2, log: [entry(2, 1)] })];
    const violations = check(second, checker);

    expect(violations.filter((v) => v.invariant === 'leaderCompleteness')).toHaveLength(1);
  });

  it('does not apply to leaders of an earlier or equal term', () => {
    const checker = createChecker();

    const first = [
      nodeWith(0, { role: 'leader', currentTerm: 1, log: [entry(1, 1)], commitIndex: 1 }),
    ];
    check(first, checker);

    // A term-1 leader with an empty log cannot be checked against its own term.
    const second = [nodeWith(1, { role: 'leader', currentTerm: 1, log: [] })];
    expect(check(second, checker).filter((v) => v.invariant === 'leaderCompleteness')).toEqual([]);
  });
});

describe('cluster reports violations', () => {
  /**
   * Reaches into the cluster to force two leaders in one term, which no real
   * run produces. This proves the checker runs inside the tick loop and that
   * reported violations carry the tick and the seed.
   */
  class TamperedCluster extends Cluster {
    breakSafety(): void {
      for (const node of this.nodes) {
        node.role = 'leader';
        node.currentTerm = 9;
      }
    }
  }

  it('records the tick and seed of a violation found during a tick', () => {
    const cluster = new TamperedCluster({ seed: 21 });
    cluster.tickFor(10);
    expect(cluster.violations()).toEqual([]);

    cluster.breakSafety();
    cluster.step();

    const violations = cluster.violations();
    // Five leaders in term 9: the first is recorded, the other four conflict.
    expect(violations).toHaveLength(4);
    for (const violation of violations) {
      expect(violation.invariant).toBe('oneLeaderPerTerm');
      expect(violation.tick).toBe(cluster.tick);
      expect(violation.seed).toBe(21);
      expect(violation.detail).toContain('term 9');
    }
  });

  it('returns a copy so callers cannot edit the record', () => {
    const cluster = new TamperedCluster({ seed: 21 });
    cluster.tickFor(10);
    cluster.breakSafety();
    cluster.step();

    const first = cluster.violations();
    const before = first.length;
    expect(before).toBeGreaterThan(0);
    first.length = 0;

    expect(cluster.violations()).toHaveLength(before);
  });
});

describe('healthy runs produce no violations', () => {
  it('has none over a long stable run', () => {
    const cluster = new Cluster({ seed: 1 });
    cluster.tickFor(400);

    expect(cluster.violations()).toEqual([]);
  });

  it('has none across many seeds', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const cluster = new Cluster({ seed });
      cluster.tickFor(250);
      expect(cluster.violations(), `seed ${seed}`).toEqual([]);
    }
  });

  it('has none while replicating commands', () => {
    const cluster = new Cluster({ seed: 3 });
    cluster.tickFor(60);

    for (let round = 0; round < 20; round += 1) {
      cluster.submit({ kind: 'set', key: `k${round}`, value: round });
      cluster.tickFor(10);
    }

    expect(cluster.violations()).toEqual([]);
  });

  it('has none through crash and restart cycles', () => {
    const cluster = new Cluster({ seed: 5 });
    cluster.tickFor(60);

    for (let round = 0; round < 4; round += 1) {
      const leader = cluster.leader();
      if (leader === null) break;
      cluster.crash(leader);
      cluster.tickFor(40);
      cluster.restart(leader);
      cluster.tickFor(60);
    }

    expect(cluster.violations()).toEqual([]);
  });

  it('has none through partitions and healing', () => {
    const cluster = new Cluster({ seed: 8 });
    cluster.tickFor(60);
    cluster.partition([0, 1], [2, 3, 4]);
    cluster.tickFor(120);
    cluster.heal();
    cluster.tickFor(120);

    expect(cluster.violations()).toEqual([]);
  });

  it('has none under message loss and jitter', () => {
    const cluster = new Cluster({
      seed: 13,
      network: { latencyTicks: 2, maxJitterTicks: 3, dropRate: 0.25 },
    });
    cluster.tickFor(400);

    expect(cluster.violations()).toEqual([]);
  });
});
