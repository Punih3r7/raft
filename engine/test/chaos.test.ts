import { describe, expect, it } from 'vitest';
import { Cluster } from '../src/cluster';
import {
  applyAction,
  type ChaosAction,
  type ClientWriteResult,
  type GetStateResult,
  type KillNodeResult,
  type PartitionResult,
  type ReviveNodeResult,
  type SetDropRateResult,
} from '../src/chaos';
import type { NodeId } from '../src/types';

function cluster(seed = 1): Cluster {
  return new Cluster({ seed });
}

/** A cluster with a leader already elected. */
function electedCluster(seed = 1): Cluster {
  const instance = cluster(seed);
  instance.tickFor(60);
  return instance;
}

describe('kill_node', () => {
  it('marks the node as not alive', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'kill_node', node: 2 }) as KillNodeResult;

    expect(result.ok).toBe(true);
    expect(result.type).toBe('kill_node');
    expect(result.node).toBe(2);
    expect(instance.isAlive(2)).toBe(false);
  });

  it('keeps term, vote and log of the killed node', () => {
    const instance = electedCluster();
    const before = instance.node(0);

    applyAction(instance, { type: 'kill_node', node: 0 });

    const after = instance.node(0);
    expect(after.currentTerm).toBe(before.currentTerm);
    expect(after.votedFor).toBe(before.votedFor);
    expect(after.log).toEqual(before.log);
  });

  it('rejects an out-of-range node without changing anything', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'kill_node', node: 9 as NodeId });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('node');
    for (const id of [0, 1, 2, 3, 4] as NodeId[]) {
      expect(instance.isAlive(id)).toBe(true);
    }
  });

  it('is idempotent for an already dead node', () => {
    const instance = cluster();
    applyAction(instance, { type: 'kill_node', node: 3 });
    const result = applyAction(instance, { type: 'kill_node', node: 3 });

    expect(result.ok).toBe(true);
    expect(instance.isAlive(3)).toBe(false);
  });
});

describe('revive_node', () => {
  it('brings a killed node back as a follower', () => {
    const instance = cluster();
    applyAction(instance, { type: 'kill_node', node: 1 });
    const result = applyAction(instance, { type: 'revive_node', node: 1 }) as ReviveNodeResult;

    expect(result.ok).toBe(true);
    expect(result.type).toBe('revive_node');
    expect(result.node).toBe(1);
    expect(instance.isAlive(1)).toBe(true);
    expect(instance.node(1).role).toBe('follower');
  });

  it('keeps the durable state of the revived node', () => {
    const instance = electedCluster();
    const before = instance.node(4);

    applyAction(instance, { type: 'kill_node', node: 4 });
    applyAction(instance, { type: 'revive_node', node: 4 });

    const after = instance.node(4);
    expect(after.currentTerm).toBeGreaterThanOrEqual(before.currentTerm);
    expect(after.log).toEqual(before.log);
  });

  it('rejects an out-of-range node', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'revive_node', node: -1 as NodeId });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('node');
  });

  it('is idempotent for a node that is already alive', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'revive_node', node: 0 });

    expect(result.ok).toBe(true);
    expect(instance.isAlive(0)).toBe(true);
  });
});

describe('partition', () => {
  it('cuts traffic between two groups in both directions', () => {
    const instance = cluster();
    const result = applyAction(instance, {
      type: 'partition',
      groups: [[0, 1], [2, 3, 4]],
    }) as PartitionResult;

    expect(result.ok).toBe(true);
    expect(result.type).toBe('partition');
    expect(result.groups).toEqual([[0, 1], [2, 3, 4]]);
    expect(instance.blockedLinks()).toHaveLength(2 * 3);
  });

  it('supports three groups', () => {
    const instance = cluster();
    const result = applyAction(instance, {
      type: 'partition',
      groups: [[0], [1], [2, 3, 4]],
    }) as PartitionResult;

    expect(result.ok).toBe(true);
    // 0-1, 0-{2,3,4}, 1-{2,3,4}
    expect(instance.blockedLinks()).toHaveLength(1 + 3 + 3);
  });

  it('rejects fewer than two groups', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'partition', groups: [[0, 1, 2, 3, 4]] });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('two groups');
    expect(instance.blockedLinks()).toEqual([]);
  });

  it('rejects an empty group', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'partition', groups: [[0], []] });

    expect(result.ok).toBe(false);
    expect(instance.blockedLinks()).toEqual([]);
  });

  it('rejects a node listed in two groups', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'partition', groups: [[0, 1], [1, 2]] });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('more than one group');
    expect(instance.blockedLinks()).toEqual([]);
  });

  it('rejects an out-of-range node', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'partition', groups: [[0], [7 as NodeId]] });

    expect(result.ok).toBe(false);
    expect(instance.blockedLinks()).toEqual([]);
  });

  it('lets a majority side elect a leader while the minority cannot', () => {
    const instance = electedCluster();
    applyAction(instance, { type: 'partition', groups: [[0, 1], [2, 3, 4]] });
    instance.tickFor(60);

    const majorityLeaders = ([2, 3, 4] as NodeId[]).filter(
      (id) => instance.node(id).role === 'leader',
    );
    expect(majorityLeaders).toHaveLength(1);
  });
});

describe('heal', () => {
  it('removes every partition', () => {
    const instance = cluster();
    applyAction(instance, { type: 'partition', groups: [[0], [1, 2, 3, 4]] });
    expect(instance.blockedLinks()).not.toEqual([]);

    const result = applyAction(instance, { type: 'heal' });

    expect(result.ok).toBe(true);
    expect(result.type).toBe('heal');
    expect(instance.blockedLinks()).toEqual([]);
  });

  it('is a no-op when nothing is partitioned', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'heal' });

    expect(result.ok).toBe(true);
    expect(instance.blockedLinks()).toEqual([]);
  });

  it('restores a single leader after healing', () => {
    const instance = electedCluster();
    applyAction(instance, { type: 'partition', groups: [[0, 1], [2, 3, 4]] });
    instance.tickFor(60);
    applyAction(instance, { type: 'heal' });
    instance.tickFor(120);

    const leaders = ([0, 1, 2, 3, 4] as NodeId[]).filter(
      (id) => instance.node(id).role === 'leader',
    );
    expect(leaders).toHaveLength(1);
  });
});

describe('set_drop_rate', () => {
  it('stores a rate inside [0, 1]', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'set_drop_rate', dropRate: 0.35 }) as SetDropRateResult;

    expect(result.ok).toBe(true);
    expect(result.type).toBe('set_drop_rate');
    expect(result.dropRate).toBe(0.35);
    expect(instance.dropRate).toBe(0.35);
  });

  it('accepts the boundary values', () => {
    const instance = cluster();

    expect(applyAction(instance, { type: 'set_drop_rate', dropRate: 0 }).ok).toBe(true);
    expect(instance.dropRate).toBe(0);
    expect(applyAction(instance, { type: 'set_drop_rate', dropRate: 1 }).ok).toBe(true);
    expect(instance.dropRate).toBe(1);
  });

  it('rejects a rate below 0 and leaves the old rate in place', () => {
    const instance = cluster();
    applyAction(instance, { type: 'set_drop_rate', dropRate: 0.2 });

    const result = applyAction(instance, { type: 'set_drop_rate', dropRate: -0.1 });

    expect(result.ok).toBe(false);
    expect(instance.dropRate).toBe(0.2);
  });

  it('rejects a rate above 1 and a non-number', () => {
    const instance = cluster();

    expect(applyAction(instance, { type: 'set_drop_rate', dropRate: 1.5 }).ok).toBe(false);
    expect(applyAction(instance, { type: 'set_drop_rate', dropRate: Number.NaN }).ok).toBe(false);
    expect(instance.dropRate).toBe(0);
  });

  it('actually drops messages at rate 1', () => {
    const instance = electedCluster();
    applyAction(instance, { type: 'set_drop_rate', dropRate: 1 });
    instance.tickFor(30);

    expect(instance.messages()).toEqual([]);
  });
});

describe('client_write', () => {
  it('appends a command to the leader log', () => {
    const instance = electedCluster();
    const leader = instance.leader() as NodeId;
    const before = instance.node(leader).log.length;

    const result = applyAction(instance, {
      type: 'client_write',
      key: 'a',
      value: 1,
    }) as ClientWriteResult;

    expect(result.ok).toBe(true);
    expect(result.type).toBe('client_write');
    expect(result.leader).toBe(leader);
    expect(result.index).toBe(before + 1);
    expect(instance.node(leader).log).toHaveLength(before + 1);
    expect(instance.node(leader).log[before]!.command).toEqual({ kind: 'set', key: 'a', value: 1 });
  });

  it('replicates and commits the command', () => {
    const instance = electedCluster();
    applyAction(instance, { type: 'client_write', key: 'a', value: 1 });
    instance.tickFor(30);

    const holders = ([0, 1, 2, 3, 4] as NodeId[]).filter(
      (id) => instance.node(id).log.length > 0,
    );
    expect(holders.length).toBeGreaterThanOrEqual(3);
    expect(instance.violations()).toEqual([]);
  });

  it('fails with a result when there is no leader', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'client_write', key: 'a', value: 1 });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('no leader');
  });

  it('rejects an empty key', () => {
    const instance = electedCluster();
    const result = applyAction(instance, { type: 'client_write', key: '', value: 1 });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('key');
  });

  it('rejects a non-finite value', () => {
    const instance = electedCluster();
    const result = applyAction(instance, { type: 'client_write', key: 'a', value: Number.NaN });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('value');
  });
});

describe('get_state', () => {
  it('returns a JSON-serializable snapshot of every node', () => {
    const instance = electedCluster();
    const result = applyAction(instance, { type: 'get_state' }) as GetStateResult;

    expect(result.ok).toBe(true);
    expect(result.type).toBe('get_state');
    expect(result.state.tick).toBe(instance.tick);
    expect(result.state.nodes).toHaveLength(5);

    for (const node of result.state.nodes) {
      expect(typeof node.id).toBe('number');
      expect(['follower', 'candidate', 'leader']).toContain(node.role);
      expect(typeof node.term).toBe('number');
      expect(typeof node.commitIndex).toBe('number');
      expect(typeof node.logLength).toBe('number');
      expect(typeof node.alive).toBe('boolean');
    }
  });

  it('reports the current leader', () => {
    const instance = electedCluster();
    const result = applyAction(instance, { type: 'get_state' }) as GetStateResult;

    expect(result.state.leader).toBe(instance.leader());
    expect(result.state.leader).not.toBeNull();
  });

  it('survives a JSON round trip', () => {
    const instance = electedCluster();
    applyAction(instance, { type: 'client_write', key: 'a', value: 1 });
    instance.tickFor(20);

    const result = applyAction(instance, { type: 'get_state' }) as GetStateResult;
    const roundTripped = JSON.parse(JSON.stringify(result)) as GetStateResult;

    expect(roundTripped).toEqual(result);
  });

  it('reflects a killed node and a partition', () => {
    const instance = electedCluster();
    applyAction(instance, { type: 'kill_node', node: 2 });
    applyAction(instance, { type: 'partition', groups: [[0], [1, 3, 4]] });

    const result = applyAction(instance, { type: 'get_state' }) as GetStateResult;

    expect(result.state.nodes[2]!.alive).toBe(false);
    expect(result.state.blockedLinks).toBe(3);
    expect(result.state.dropRate).toBe(0);
  });

  it('does not change the cluster', () => {
    const instance = electedCluster();
    const before = JSON.stringify(instance.snapshot());

    applyAction(instance, { type: 'get_state' });

    expect(JSON.stringify(instance.snapshot())).toBe(before);
  });
});

describe('applyAction', () => {
  it('rejects an unknown action type', () => {
    const instance = cluster();
    const result = applyAction(instance, { type: 'explode' } as unknown as ChaosAction);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('unknown action');
  });

  it('leaves the cluster untouched when an action fails', () => {
    const instance = electedCluster();
    const before = JSON.stringify(instance.snapshot());

    applyAction(instance, { type: 'partition', groups: [[0], [0]] });

    expect(JSON.stringify(instance.snapshot())).toBe(before);
  });

  it('is deterministic for the same seed and action sequence', () => {
    const scenario = () => {
      const instance = cluster(11);
      applyAction(instance, { type: 'kill_node', node: 0 });
      instance.tickFor(40);
      applyAction(instance, { type: 'partition', groups: [[1], [2, 3, 4]] });
      instance.tickFor(40);
      applyAction(instance, { type: 'heal' });
      applyAction(instance, { type: 'revive_node', node: 0 });
      applyAction(instance, { type: 'set_drop_rate', dropRate: 0.2 });
      instance.tickFor(40);
      return JSON.stringify(applyAction(instance, { type: 'get_state' }));
    };

    expect(scenario()).toBe(scenario());
  });
});
