import { it } from 'vitest';
import { getState } from './src/chaos';
import { Cluster } from './src/cluster';
import type { NodeId } from './src/types';

it('probe', () => {
  const cluster = new Cluster({ seed: 1 });
  cluster.tickFor(60);
  const leader = cluster.leader() as NodeId;
  cluster.submit({ kind: 'set', key: 'a', value: 1 });
  cluster.tickFor(3);

  const leaderLength = cluster.node(leader).log.length;
  const others = ([0, 1, 2, 3, 4] as NodeId[]).filter((id) => id !== leader);
  const caughtUp = others[0] as NodeId;
  for (const id of others) {
    const node = cluster.node(id);
    node.log.length = id === caughtUp ? leaderLength : 0;
  }

  const s = getState(cluster);
  throw new Error(
    `leader=${leader} len=${leaderLength} caughtUp=${caughtUp} | ` +
      s.nodes.map((n) => `${n.id}:${n.role}:${n.logLength}:${n.alive}`).join(' '),
  );
});
