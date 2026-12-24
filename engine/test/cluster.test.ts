import { describe, expect, it } from 'vitest';
import { Cluster } from '../src/cluster';
import { DEFAULT_CONFIG } from '../src/config';
import {
  createNetwork,
  deliver,
  healAll,
  partition,
  send,
  type NetworkState,
} from '../src/network';
import { createRng } from '../src/rng';
import type { Message, NodeId } from '../src/types';

function requestVote(from: NodeId = 0, to: NodeId = 1): Message {
  return { type: 'requestVote', from, to, term: 1, lastLogIndex: 0, lastLogTerm: 0 };
}

const alwaysAlive = () => true;

describe('network delivery', () => {
  it('holds a message until its latency has elapsed', () => {
    const network = createNetwork({ latencyTicks: 3, maxJitterTicks: 0, dropRate: 0 });
    send(network, requestVote(), 0, createRng(1));

    expect(deliver(network, 1, alwaysAlive)).toEqual([]);
    expect(deliver(network, 2, alwaysAlive)).toEqual([]);
    expect(network.inFlight).toHaveLength(1);

    expect(deliver(network, 3, alwaysAlive)).toEqual([requestVote()]);
    expect(network.inFlight).toHaveLength(0);
  });

  it('delivers messages in send order', () => {
    const network = createNetwork({ latencyTicks: 1, maxJitterTicks: 0, dropRate: 0 });
    const rng = createRng(1);
    send(network, requestVote(0, 1), 0, rng);
    send(network, requestVote(2, 3), 0, rng);
    send(network, requestVote(4, 0), 0, rng);

    expect(deliver(network, 1, alwaysAlive).map((message) => message.from)).toEqual([0, 2, 4]);
  });

  it('adds per-message jitter drawn from the seeded rng', () => {
    const network = createNetwork({ latencyTicks: 1, maxJitterTicks: 4, dropRate: 0 });
    const rng = createRng(7);
    for (let i = 0; i < 20; i += 1) send(network, requestVote(), 0, rng);

    const delays = network.inFlight.map((item) => item.deliverAt);
    expect(delays.every((delay) => delay >= 1 && delay <= 5)).toBe(true);
    expect(new Set(delays).size).toBeGreaterThan(1);
  });

  it('is deterministic for the same seed', () => {
    const build = () => {
      const network = createNetwork({ latencyTicks: 1, maxJitterTicks: 5, dropRate: 0.4 });
      const rng = createRng(99);
      for (let i = 0; i < 50; i += 1) send(network, requestVote(), 0, rng);
      return network.inFlight.map((item) => item.deliverAt);
    };

    expect(build()).toEqual(build());
  });
});

describe('network drops', () => {
  it('drops nothing at rate 0 and everything at rate 1', () => {
    const rng = createRng(3);

    const lossless = createNetwork({ latencyTicks: 1, maxJitterTicks: 0, dropRate: 0 });
    for (let i = 0; i < 50; i += 1) expect(send(lossless, requestVote(), 0, rng)).toBe(true);
    expect(lossless.inFlight).toHaveLength(50);

    const lossy = createNetwork({ latencyTicks: 1, maxJitterTicks: 0, dropRate: 1 });
    for (let i = 0; i < 50; i += 1) expect(send(lossy, requestVote(), 0, rng)).toBe(false);
    expect(lossy.inFlight).toHaveLength(0);
  });

  it('drops roughly the configured fraction of messages', () => {
    const network = createNetwork({ latencyTicks: 1, maxJitterTicks: 0, dropRate: 0.3 });
    const rng = createRng(11);
    let queued = 0;
    for (let i = 0; i < 2000; i += 1) {
      if (send(network, requestVote(), 0, rng)) queued += 1;
    }

    const dropped = 1 - queued / 2000;
    expect(dropped).toBeGreaterThan(0.26);
    expect(dropped).toBeLessThan(0.34);
  });
});

describe('network partitions', () => {
  it('blocks messages across the partition in both directions', () => {
    const network = createNetwork();
    partition(network, [0, 1], [2, 3, 4]);
    const rng = createRng(1);

    expect(send(network, requestVote(0, 2), 0, rng)).toBe(false);
    expect(send(network, requestVote(3, 1), 0, rng)).toBe(false);
    expect(send(network, requestVote(0, 1), 0, rng)).toBe(true);
    expect(send(network, requestVote(2, 4), 0, rng)).toBe(true);
  });

  it('does not duplicate an existing blocked link', () => {
    const network = createNetwork();
    partition(network, [0], [1]);
    partition(network, [1], [0]);

    expect(network.blocked).toHaveLength(1);
  });

  it('discards in-flight messages when a partition appears before delivery', () => {
    const network = createNetwork({ latencyTicks: 5, maxJitterTicks: 0, dropRate: 0 });
    send(network, requestVote(0, 2), 0, createRng(1));
    partition(network, [0, 1], [2, 3, 4]);

    expect(deliver(network, 5, alwaysAlive)).toEqual([]);
    expect(network.inFlight).toHaveLength(0);
  });

  it('restores traffic after healing', () => {
    const network = createNetwork();
    partition(network, [0], [1]);
    healAll(network);

    expect(send(network, requestVote(0, 1), 0, createRng(1))).toBe(true);
  });
});

describe('network node liveness', () => {
  it('discards messages whose receiver is down at delivery time', () => {
    const network = createNetwork({ latencyTicks: 2, maxJitterTicks: 0, dropRate: 0 });
    send(network, requestVote(0, 1), 0, createRng(1));

    expect(deliver(network, 2, (id) => id !== 1)).toEqual([]);
  });

  it('discards messages whose sender is down at delivery time', () => {
    const network = createNetwork({ latencyTicks: 2, maxJitterTicks: 0, dropRate: 0 });
    send(network, requestVote(0, 1), 0, createRng(1));

    expect(deliver(network, 2, (id) => id !== 0)).toEqual([]);
  });
});

describe('cluster election', () => {
  it('elects a leader within a bounded number of ticks', () => {
    const cluster = new Cluster({ seed: 1 });

    let electedAt = -1;
    for (let tick = 1; tick <= 200 && electedAt === -1; tick += 1) {
      cluster.step();
      if (cluster.leader() !== null) electedAt = tick;
    }

    expect(electedAt).toBeGreaterThan(0);
    // A leader needs its own timeout, one round trip for votes, and slack for
    // a split vote retry.
    expect(electedAt).toBeLessThanOrEqual(DEFAULT_CONFIG.maxElectionTicks * 3 + 10);
  });

  it('elects a leader for many different seeds', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const cluster = new Cluster({ seed });
      let elected = false;
      for (let tick = 0; tick < 200 && !elected; tick += 1) {
        cluster.step();
        elected = cluster.leader() !== null;
      }
      expect(elected, `seed ${seed} elected no leader`).toBe(true);
    }
  });

  it('keeps exactly one leader once elected', () => {
    const cluster = new Cluster({ seed: 4 });
    cluster.tickFor(60);

    expect(cluster.leader()).not.toBeNull();
    const leader = cluster.leader();

    for (let tick = 0; tick < 100; tick += 1) {
      cluster.step();
      const leaders = [0, 1, 2, 3, 4].filter((id) => cluster.node(id as NodeId).role === 'leader');
      expect(leaders.length).toBeLessThanOrEqual(1);
      expect(cluster.leader()).toBe(leader);
    }
  });
});

describe('cluster crash and restart', () => {
  it('elects a new leader after the old one is killed', () => {
    const cluster = new Cluster({ seed: 1 });
    cluster.tickFor(60);
    const oldLeader = cluster.leader();
    expect(oldLeader).not.toBeNull();

    cluster.crash(oldLeader as NodeId);

    let newLeader: NodeId | null = null;
    let electedAt = -1;
    for (let tick = 1; tick <= 200 && newLeader === null; tick += 1) {
      cluster.step();
      newLeader = cluster.leader();
      if (newLeader !== null) electedAt = tick;
    }

    expect(newLeader).not.toBeNull();
    expect(newLeader).not.toBe(oldLeader);
    expect(electedAt).toBeGreaterThan(0);
    expect(cluster.isAlive(oldLeader as NodeId)).toBe(false);
  });

  it('keeps term, vote and log across a crash', () => {
    const cluster = new Cluster({ seed: 2 });
    cluster.tickFor(80);
    const target = cluster.leader() as NodeId;
    const before = cluster.node(target);

    cluster.crash(target);
    cluster.tickFor(5);
    const crashed = cluster.node(target);

    expect(crashed.currentTerm).toBe(before.currentTerm);
    expect(crashed.votedFor).toBe(before.votedFor);
    expect(crashed.log).toEqual(before.log);
  });

  it('restarts a crashed node as a follower that keeps its durable state', () => {
    const cluster = new Cluster({ seed: 2 });
    cluster.tickFor(80);
    const target = cluster.leader() as NodeId;
    const before = cluster.node(target);

    cluster.crash(target);
    cluster.tickFor(5);
    cluster.restart(target);

    expect(cluster.isAlive(target)).toBe(true);
    const after = cluster.node(target);
    expect(after.role).toBe('follower');
    expect(after.currentTerm).toBeGreaterThanOrEqual(before.currentTerm);
    expect(after.log).toEqual(before.log);
  });

  it('never routes messages to a crashed node', () => {
    const cluster = new Cluster({ seed: 5 });
    cluster.tickFor(40);
    const victim = 2 as NodeId;
    cluster.crash(victim);
    cluster.tickFor(60);

    // The victim never steps while down, so its election deadline never moves.
    const frozen = cluster.node(victim);
    cluster.tickFor(40);
    expect(cluster.node(victim)).toEqual(frozen);
  });
});

describe('cluster determinism', () => {
  function run(seed: number): string {
    const cluster = new Cluster({ seed });
    cluster.tickFor(120);
    return JSON.stringify(cluster.snapshot());
  }

  it('gives the identical run for the same seed', () => {
    expect(run(7)).toBe(run(7));
  });

  it('gives the identical run including a crash and restart', () => {
    const scenario = (seed: number) => {
      const cluster = new Cluster({ seed });
      cluster.tickFor(50);
      const leader = cluster.leader() as NodeId;
      cluster.crash(leader);
      cluster.tickFor(40);
      cluster.restart(leader);
      cluster.tickFor(40);
      return JSON.stringify(cluster.snapshot());
    };

    expect(scenario(3)).toBe(scenario(3));
  });

  it('gives a different run for a different seed', () => {
    expect(run(7)).not.toBe(run(8));
  });
});

describe('cluster replication', () => {
  it('replicates and commits a submitted command on a majority', () => {
    const cluster = new Cluster({ seed: 1 });
    cluster.tickFor(60);
    const leader = cluster.leader() as NodeId;

    cluster.submit({ kind: 'set', key: 'a', value: 1 });
    cluster.tickFor(30);

    const leaderState = cluster.node(leader);
    expect(leaderState.log).toHaveLength(1);
    expect(leaderState.commitIndex).toBe(1);

    const holders = [0, 1, 2, 3, 4].filter((id) => cluster.node(id as NodeId).log.length === 1);
    expect(holders.length).toBeGreaterThanOrEqual(3);
  });

  it('rejects a submit when there is no leader', () => {
    const cluster = new Cluster({ seed: 1 });
    expect(() => cluster.submit({ kind: 'noop' })).toThrow();
  });
});

describe('cluster partitions', () => {
  /** Leader of the highest term among the given nodes, or null. */
  function highestTermLeader(cluster: Cluster, ids: readonly NodeId[]): NodeId | null {
    let best: NodeId | null = null;
    let bestTerm = -1;
    for (const id of ids) {
      const node = cluster.node(id);
      if (node.role === 'leader' && node.currentTerm > bestTerm) {
        best = id;
        bestTerm = node.currentTerm;
      }
    }
    return best;
  }

  it('survives the loss of a minority partition', () => {
    const cluster = new Cluster({ seed: 6 });
    cluster.tickFor(60);
    cluster.partition([0, 1], [2, 3, 4]);
    cluster.tickFor(60);

    // The majority side elects a leader in a newer term. The stale leader on
    // the minority side stays a leader forever, so `leader()` reports null.
    const leader = highestTermLeader(cluster, [2, 3, 4]);
    expect(leader).not.toBeNull();
    expect(cluster.node(leader as NodeId).currentTerm).toBeGreaterThan(
      cluster.node(0).currentTerm,
    );
  });

  it('leaves an isolated leader unable to reach a newer term', () => {
    const cluster = new Cluster({ seed: 6 });
    cluster.tickFor(60);
    const leader = cluster.leader() as NodeId;
    const others = ([0, 1, 2, 3, 4] as NodeId[]).filter((id) => id !== leader);
    cluster.partition([leader], others);
    const staleTerm = cluster.node(leader).currentTerm;
    cluster.tickFor(60);

    // A leader never times out on its own, so it keeps its old term while the
    // other four elect a leader in a newer one.
    expect(cluster.node(leader).currentTerm).toBe(staleTerm);
    const majorityLeader = highestTermLeader(cluster, others);
    expect(majorityLeader).not.toBeNull();
    expect(cluster.node(majorityLeader as NodeId).currentTerm).toBeGreaterThan(staleTerm);
  });

  it('heals a partition and returns to a single leader', () => {
    const cluster = new Cluster({ seed: 6 });
    cluster.tickFor(60);
    cluster.partition([0, 1], [2, 3, 4]);
    cluster.tickFor(60);
    cluster.heal();
    cluster.tickFor(120);

    const leaders = [0, 1, 2, 3, 4].filter((id) => cluster.node(id as NodeId).role === 'leader');
    expect(leaders.length).toBe(1);
  });
});

describe('cluster under message loss', () => {
  it('still elects a leader at a moderate drop rate', () => {
    const cluster = new Cluster({
      seed: 9,
      network: { latencyTicks: 1, maxJitterTicks: 2, dropRate: 0.2 },
    });

    let elected = false;
    for (let tick = 0; tick < 500 && !elected; tick += 1) {
      cluster.step();
      elected = cluster.leader() !== null;
    }

    expect(elected).toBe(true);
  });

  it('reaches the same state for the same seed under loss', () => {
    const scenario = () => {
      const cluster = new Cluster({
        seed: 12,
        network: { latencyTicks: 2, maxJitterTicks: 3, dropRate: 0.3 },
      });
      cluster.tickFor(200);
      return JSON.stringify(cluster.snapshot());
    };

    expect(scenario()).toBe(scenario());
  });
});
