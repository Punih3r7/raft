import { Cluster } from './cluster';
import { DEFAULT_CONFIG, NO_BUGS } from './config';
import { createRng, nextBool } from './rng';
import type { NodeId } from './types';

const bugs = { ...NO_BUGS, commitOldTermEntries: true };

function run(seed: number, ticks: number, crashLeaderRate: number): number {
  const cluster = new Cluster({ seed, config: { ...DEFAULT_CONFIG, bugs } });
  const chaos = createRng(seed * 7919 + 13);
  for (let tick = 0; tick < ticks; tick += 1) {
    if (nextBool(chaos, crashLeaderRate)) {
      const leader = cluster.leader();
      if (leader !== null) cluster.crash(leader);
    }
    if (nextBool(chaos, 0.05)) {
      const crashed = ([0, 1, 2, 3, 4] as NodeId[]).filter((id) => !cluster.isAlive(id));
      if (crashed.length > 0) cluster.restart(crashed[0] as NodeId);
    }
    if (nextBool(chaos, 0.1) && cluster.leader() !== null) {
      cluster.submit({ kind: 'set', key: `k${tick}`, value: tick });
    }
    cluster.step();
    if (cluster.violations().length > 0) return 1;
  }
  return 0;
}

for (const rate of [0.05, 0.1, 0.2]) {
  const hits: number[] = [];
  for (let seed = 1; seed <= 200; seed += 1) {
    if (run(seed, 500, rate) === 1) hits.push(seed);
  }
  console.log('crashLeaderRate', rate, 'hits', hits.length, hits.slice(0, 10).join(','));
}
