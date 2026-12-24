import { Cluster } from './cluster';
import { DEFAULT_CONFIG, NO_BUGS } from './config';
import { createRng, nextBool, nextInt } from './rng';
import type { NodeId } from './types';

const ALL: readonly NodeId[] = [0, 1, 2, 3, 4];
const bugs = { ...NO_BUGS, commitOldTermEntries: true };

let commitsOldTerm = 0;
let seedsWithOldCommit = 0;

for (let seed = 1; seed <= 200; seed += 1) {
  const cluster = new Cluster({ seed, config: { ...DEFAULT_CONFIG, bugs } });
  const chaos = createRng(seed * 7919 + 13);
  const seen = new Set<number>();
  let hit = false;

  for (let tick = 0; tick < 1000; tick += 1) {
    if (nextBool(chaos, 0.1)) cluster.crash(nextInt(chaos, 0, 4) as NodeId);
    if (nextBool(chaos, 0.1)) cluster.restart(nextInt(chaos, 0, 4) as NodeId);
    if (nextBool(chaos, 0.05)) {
      const size = nextInt(chaos, 1, 2);
      cluster.partition(ALL.slice(0, size), ALL.slice(size));
    }
    if (nextBool(chaos, 0.03)) cluster.heal();
    if (nextBool(chaos, 0.4) && cluster.leader() !== null) {
      cluster.submit({ kind: 'set', key: `k${tick}`, value: tick });
    }
    cluster.step();

    for (const id of ALL) {
      const n = cluster.node(id);
      if (n.role !== 'leader') continue;
      for (let index = n.commitIndex; index >= 1; index -= 1) {
        const e = n.log[index - 1];
        if (e && e.term < n.currentTerm && !seen.has(index * 1000 + n.currentTerm)) {
          seen.add(index * 1000 + n.currentTerm);
          commitsOldTerm += 1;
          hit = true;
        }
      }
    }
  }
  if (hit) seedsWithOldCommit += 1;
}

console.log('old-term commits observed:', commitsOldTerm, 'seeds:', seedsWithOldCommit);
