import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig } from './config';
import { huntSeed } from './hunt';

const bugTwo: EngineConfig = { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, commitOldTermEntries: true } };

const variants = [
  { name: 'part-heavy', opts: { ticks: 600, crashRate: 0.02, restartRate: 0.05, partitionRate: 0.15, healRate: 0.05, writeRate: 0.3 } },
  { name: 'no-heal', opts: { ticks: 600, crashRate: 0.03, restartRate: 0.05, partitionRate: 0.08, healRate: 0.005, writeRate: 0.4 } },
  { name: 'split-heavy', opts: { ticks: 600, crashRate: 0.01, restartRate: 0.02, partitionRate: 0.3, healRate: 0.1, writeRate: 0.5 } },
];

for (const variant of variants) {
  const hits: number[] = [];
  for (let seed = 1; seed <= 300; seed += 1) {
    const violations = huntSeed(seed, { seeds: 1, config: bugTwo, ...variant.opts });
    if (violations.length > 0) hits.push(seed);
  }
  console.log(variant.name, 'hits:', hits.length, hits.slice(0, 8).join(','));
}
