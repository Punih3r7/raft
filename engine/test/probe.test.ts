import { it } from 'vitest';
import { Cluster } from '../src/cluster';
import type { NodeId } from '../src/types';

it('probe partition behaviour', () => {
  const cluster = new Cluster({ seed: 6 });
  cluster.tickFor(60);
  const leader = cluster.leader();
  cluster.partition([0, 1], [2, 3, 4]);
  cluster.tickFor(60);
  console.log('leader before', leader);
  for (const id of [0, 1, 2, 3, 4] as NodeId[]) {
    const n = cluster.node(id);
    console.log(id, n.role, 'term', n.currentTerm, 'deadline', n.electionDeadline);
  }
  console.log('snapshot tick', cluster.tick);
});
