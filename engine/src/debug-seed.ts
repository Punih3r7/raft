import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig } from './config';
import { huntSeed } from './hunt';

const bugTwo: EngineConfig = { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, commitOldTermEntries: true } };

const variants = [
  { name: 'no-partition', opts: { ticks: 500, crashLeaderRate: 0.1, partitionRate: 0, writeRate: 0.1 } },
  { name: 'leader-only', opts: { ticks: 500, crashLeaderRate: 0.2, crashRate: 0, partitionRate: 0, writeRate: 0.1 } },
  { name: 'long-leader', opts: { ticks: 1200, crashLeaderRate: 0.15, partitionRate: 0.01, writeRate: 0.2 } },
];

for (const variant of variants) {
  const hits: number[] = [];
  for (let seed = 1; seed <= 300; seed += 1) {
    if (huntSeed(seed, { seeds: 1, config: bugTwo, ...variant.opts }).length > 0) hits.push(seed);
  }
  console.log(variant.name, 'hits', hits.length, hits.slice(0, 10).join(','));
}
