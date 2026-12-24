import { runCell } from './src/experiment';

for (const ticks of [1, 5, 20]) {
  for (const bug of ['skipLogUpToDateCheck', 'commitOldTermEntries'] as const) {
    const hits: number[] = [];
    for (let seed = 1; seed <= 10; seed += 1) {
      const outcome = runCell(bug, 'scripted', seed, {
        seeds: 1,
        actionBudget: 40,
        ticksPerAction: ticks,
      });
      if (outcome.actionsToViolation !== null) hits.push(`${seed}@${outcome.actionsToViolation}`);
    }
    console.log(`ticksPerAction=${ticks} ${bug} scripted hits=${hits.length} ${hits.join(',')}`);
  }
}
