import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig } from './config';
import { runHunt } from './hunt';

const bugTwo: EngineConfig = { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, commitOldTermEntries: true } };

const variants = [
  { name: 'sweep-2000', opts: { ticks: 1000, crashRate: 0.08, restartRate: 0.08, partitionRate: 0.05, healRate: 0.02, writeRate: 0.3 } },
  { name: 'part-heavy', opts: { ticks: 1500, crashRate: 0.02, restartRate: 0.05, partitionRate: 0.15, healRate: 0.05, writeRate: 0.3 } },
  { name: 'no-heal', opts: { ticks: 1500, crashRate: 0.03, restartRate: 0.05, partitionRate: 0.08, healRate: 0.005, writeRate: 0.4 } },
];

for (const variant of variants) {
  const result = runHunt({ seeds: 1500, config: bugTwo, ...variant.opts });
  console.log(variant.name, 'violating:', result.violatingSeeds.length, result.violatingSeeds.slice(0, 8).join(','));
}
