/**
 * Chaos hunt: runs many seeded clusters through random crashes, partitions
 * and client writes, and reports which seeds trigger an invariant violation
 * for each planted bug.
 *
 * Run directly with `npx tsx src/hunt.ts` or `npm run hunt`.
 */

import { Cluster } from './cluster';
import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig, type PlantedBugs } from './config';
import { createRng, nextBool, nextInt } from './rng';
import { pathToFileURL } from 'node:url';
import type { InvariantName } from './invariants';
import type { NodeId } from './types';

export interface HuntOptions {
  /** Number of seeds to try, starting at `startSeed`. */
  seeds: number;
  startSeed?: number;
  /** Ticks per run. */
  ticks?: number;
  /** Per-tick probability of each chaos action. */
  crashRate?: number;
  /**
   * Per-tick probability of crashing the current leader specifically. Leader
   * loss is what exposes commit-rule bugs, so this runs alongside the random
   * crash rate.
   */
  crashLeaderRate?: number;
  restartRate?: number;
  partitionRate?: number;
  healRate?: number;
  writeRate?: number;
  config?: EngineConfig;
}

export interface HuntResult {
  /** Seeds that produced at least one violation. */
  violatingSeeds: number[];
  /** First violation of each failing seed. */
  firstViolations: Map<number, { tick: number; invariant: InvariantName; detail: string }>;
  /** Violation count per invariant across all seeds. */
  countsByInvariant: Map<InvariantName, number>;
}

const ALL_NODES: readonly NodeId[] = [0, 1, 2, 3, 4];

/** Runs one seeded cluster under random chaos and returns its violations. */
export function huntSeed(seed: number, options: HuntOptions = { seeds: 1 }): ReturnType<Cluster['violations']> {
  const ticks = options.ticks ?? 500;
  const crashRate = options.crashRate ?? 0.01;
  const crashLeaderRate = options.crashLeaderRate ?? 0.2;
  const restartRate = options.restartRate ?? 0.03;
  const partitionRate = options.partitionRate ?? 0.002;
  const healRate = options.healRate ?? 0.02;
  const writeRate = options.writeRate ?? 0.1;

  const cluster = new Cluster(
    options.config ? { seed, config: options.config } : { seed },
  );
  // A second stream drives the operator, so chaos does not disturb the
  // engine's own RNG sequence.
  const chaos = createRng(seed * 7919 + 13);

  for (let tick = 0; tick < ticks; tick += 1) {
    if (nextBool(chaos, crashRate)) {
      cluster.crash(nextInt(chaos, 0, ALL_NODES.length - 1) as NodeId);
    }
    if (nextBool(chaos, crashLeaderRate)) {
      const leader = cluster.leader();
      if (leader !== null) cluster.crash(leader);
    }
    if (nextBool(chaos, restartRate)) {
      cluster.restart(nextInt(chaos, 0, ALL_NODES.length - 1) as NodeId);
    }
    if (nextBool(chaos, partitionRate)) {
      const size = nextInt(chaos, 1, 2);
      const groupA = ALL_NODES.slice(0, size);
      const groupB = ALL_NODES.slice(size);
      cluster.partition(groupA, groupB);
    }
    if (nextBool(chaos, healRate)) cluster.heal();
    if (nextBool(chaos, writeRate) && cluster.leader() !== null) {
      cluster.submit({ kind: 'set', key: `k${tick}`, value: tick });
    }

    cluster.step();

    // Stop early: the first violation is all the report needs.
    if (cluster.violations().length > 0) break;
  }

  return cluster.violations();
}

/** Runs the hunt across a range of seeds. */
export function runHunt(options: HuntOptions): HuntResult {
  const start = options.startSeed ?? 1;
  const result: HuntResult = {
    violatingSeeds: [],
    firstViolations: new Map(),
    countsByInvariant: new Map(),
  };

  for (let offset = 0; offset < options.seeds; offset += 1) {
    const seed = start + offset;
    const violations = huntSeed(seed, options);

    for (const violation of violations) {
      result.countsByInvariant.set(
        violation.invariant,
        (result.countsByInvariant.get(violation.invariant) ?? 0) + 1,
      );
    }

    const first = violations[0];
    if (first) {
      result.violatingSeeds.push(seed);
      result.firstViolations.set(seed, {
        tick: first.tick,
        invariant: first.invariant,
        detail: first.detail,
      });
    }
  }

  return result;
}

function withBug(bug: keyof PlantedBugs): EngineConfig {
  return { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, [bug]: true } };
}

function report(label: string, result: HuntResult): void {
  console.log(`\n${label}`);
  console.log(`  violating seeds: ${result.violatingSeeds.length}`);
  console.log(`  seeds: ${result.violatingSeeds.join(', ') || '(none)'}`);
  for (const [invariant, count] of result.countsByInvariant) {
    console.log(`  ${invariant}: ${count} violation(s)`);
  }
  const firstSeed = result.violatingSeeds[0];
  if (firstSeed !== undefined) {
    const first = result.firstViolations.get(firstSeed);
    if (first) {
      console.log(`  first: seed ${firstSeed} tick ${first.tick} ${first.invariant}`);
      console.log(`         ${first.detail}`);
    }
  }
}

const SEEDS = Number(process.env.HUNT_SEEDS ?? 500);

/** Prints the hunt report for both bugs and the clean baseline. */
export function main(seeds = SEEDS): void {
  const baseline = runHunt({ seeds, config: { ...DEFAULT_CONFIG, bugs: NO_BUGS } });
  report('both bugs off', baseline);

  const bugOne = runHunt({ seeds, config: withBug('skipLogUpToDateCheck') });
  report('bug 1: votes granted without the log up-to-date check', bugOne);

  const bugTwo = runHunt({ seeds, config: withBug('commitOldTermEntries') });
  report('bug 2: commit index advanced for older-term entries', bugTwo);
}

// Only run when executed directly, so tests can import the helpers.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
