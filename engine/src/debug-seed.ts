import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig } from './config';
import { runHunt } from './hunt';

const bugTwo: EngineConfig = { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, commitOldTermEntries: true } };

const variants = [
  { name: 'default', opts: {} },
  { name: 'long', opts: { ticks: 1200 } },
  { name: 'crashy', opts: { ticks: 800, crashRate: 0.06, restartRate: 0.05, partitionRate: 0.03, healRate: 0.02, writeRate: 0.25 } },
  { name: 'very-crashy', opts: { ticks: 1500, crashRate: 0.1, restartRate: 0.1, partitionRate: 0.05, healRate: 0.03, writeRate: 0.4 } },
];

for (const variant of variants) {
  const result = runHunt({ seeds: 500, config: bugTwo, ...variant.opts });
  console.log(variant.name, 'violating seeds:', result.violatingSeeds.length, result.violatingSeeds.slice(0, 10).join(','));
}
