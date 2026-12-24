import { it } from 'vitest';
import { Cluster } from '../src/cluster';
import type { NodeId } from '../src/types';

it('probe partition behaviour', () => {
  const cluster = new Cluster({ seed: 6 });
  cluster.tickFor(60);
  const leader = cluster.leader();
  cluster.partition([0, 1], [2, 3, 4]);
  cluster.tickFor(60);
  const lines = [`leader before ${leader}, tick ${cluster.tick}`];
  for (const id of [0, 1, 2, 3, 4] as NodeId[]) {
    const n = cluster.node(id);
    lines.push(`${id} ${n.role} term=${n.currentTerm} deadline=${n.electionDeadline} votes=${n.votesGranted.join('')}`);
  }
  throw new Error(lines.join(' | '));
});
