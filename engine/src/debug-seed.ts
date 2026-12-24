import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig } from './config';
import { huntSeed } from './hunt';

const bugTwo: EngineConfig = { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, commitOldTermEntries: true } };

const variants = [
  { name: 'v1', opts: { ticks: 500, crashLeaderRate: 0.1, partitionRate: 0, writeRate: 0.1 } },
  { name: 'v2', opts: { ticks: 500, crashLeaderRate: 0.15, partitionRate: 0, writeRate: 0.1 } },
  { name: 'v3', opts: { ticks: 500, crashLeaderRate: 0.1, crashRate: 0.01, partitionRate: 0, writeRate: 0.05 } },
  { name: 'v4', opts: { ticks: 500, crashLeaderRate: 0.2, crashRate: 0.01, partitionRate: 0.002, writeRate: 0.1 } },
];

for (const variant of variants) {
  const hits: number[] = [];
  for (let seed = 1; seed <= 500; seed += 1) {
    if (huntSeed(seed, { seeds: 1, config: bugTwo, ...variant.opts }).length > 0) hits.push(seed);
  }
  console.log(variant.name, 'hits', hits.length, hits.slice(0, 12).join(','));
}
