import { Cluster } from './cluster';
import { DEFAULT_CONFIG, NO_BUGS } from './config';
import { createRng, nextBool, nextInt } from './rng';
import type { NodeId } from './types';

const ALL: readonly NodeId[] = [0, 1, 2, 3, 4];
const seed = Number(process.argv[2] ?? 17);
const cluster = new Cluster({ seed, config: { ...DEFAULT_CONFIG, bugs: NO_BUGS } });
const chaos = createRng(seed * 7919 + 13);
const log: string[] = [];

for (let tick = 0; tick < 400; tick += 1) {
  if (nextBool(chaos, 0.02)) {
    const id = nextInt(chaos, 0, 4) as NodeId;
    cluster.crash(id);
    log.push(`t${tick} crash ${id}`);
  }
  if (nextBool(chaos, 0.03)) {
    const id = nextInt(chaos, 0, 4) as NodeId;
    cluster.restart(id);
    log.push(`t${tick} restart ${id}`);
  }
  if (nextBool(chaos, 0.01)) {
    const size = nextInt(chaos, 1, 2);
    cluster.partition(ALL.slice(0, size), ALL.slice(size));
    log.push(`t${tick} partition ${ALL.slice(0, size)} | ${ALL.slice(size)}`);
  }
  if (nextBool(chaos, 0.02)) {
    cluster.heal();
    log.push(`t${tick} heal`);
  }
  if (nextBool(chaos, 0.1) && cluster.leader() !== null) {
    cluster.submit({ kind: 'set', key: `k${tick}`, value: tick });
    log.push(`t${tick} write`);
  }
  cluster.step();
  const v = cluster.violations();
  if (v.length > 0) {
    log.push(`t${tick} VIOLATION ${JSON.stringify(v[0])}`);
    for (const id of ALL) {
      const n = cluster.node(id);
      log.push(
        `  node ${id} alive=${cluster.isAlive(id)} role=${n.role} term=${n.currentTerm} commit=${n.commitIndex} logLen=${n.log.length} lastTerm=${n.log.at(-1)?.term}`,
      );
    }
    log.push(`  leadersByTerm recorded in checker not accessible; cluster tick ${cluster.tick}`);
    break;
  }
}

console.log(log.slice(-40).join('\n'));
