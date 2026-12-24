import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig } from '../src/config';
import { huntSeed, runHunt } from '../src/hunt';

const SEEDS = 500;

function withBug(bug: 'skipLogUpToDateCheck' | 'commitOldTermEntries'): EngineConfig {
  return { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, [bug]: true } };
}

describe('hunt with both bugs off', () => {
  it('finds no violation in 500 seeds of chaos', () => {
    const result = runHunt({ seeds: SEEDS, config: { ...DEFAULT_CONFIG, bugs: NO_BUGS } });

    expect(result.violatingSeeds).toEqual([]);
    expect([...result.countsByInvariant.values()]).toEqual([]);
  });

  it('is deterministic: the same seed range gives the same report', () => {
    const config = { ...DEFAULT_CONFIG, bugs: NO_BUGS };
    const first = runHunt({ seeds: 60, config });
    const second = runHunt({ seeds: 60, config });

    expect(first.violatingSeeds).toEqual(second.violatingSeeds);
  });
});

describe('hunt catches bug 1: votes without the log up-to-date check', () => {
  it('is triggered by at least one seed within 500', () => {
    const result = runHunt({ seeds: SEEDS, config: withBug('skipLogUpToDateCheck') });

    expect(result.violatingSeeds.length).toBeGreaterThan(0);
    expect(result.violatingSeeds.length).toBeLessThanOrEqual(SEEDS);
    for (const seed of result.violatingSeeds) {
      expect(seed).toBeGreaterThanOrEqual(1);
      expect(seed).toBeLessThanOrEqual(SEEDS);
    }
  });

  it('reports a violation carrying the seed and tick', () => {
    const result = runHunt({ seeds: SEEDS, config: withBug('skipLogUpToDateCheck') });
    const firstSeed = result.violatingSeeds[0] as number;
    const first = result.firstViolations.get(firstSeed);

    expect(first).toBeDefined();
    expect(first!.tick).toBeGreaterThan(0);
    expect(first!.detail.length).toBeGreaterThan(0);
  });

  it('reproduces the reported seed on a direct rerun', () => {
    const result = runHunt({ seeds: SEEDS, config: withBug('skipLogUpToDateCheck') });
    const firstSeed = result.violatingSeeds[0] as number;

    const violations = huntSeed(firstSeed, { seeds: 1, config: withBug('skipLogUpToDateCheck') });

    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]!.seed).toBe(firstSeed);
  });
});

describe('hunt catches bug 2: committing older-term entries by replica count', () => {
  it('is triggered by at least one seed within 500', () => {
    const result = runHunt({ seeds: SEEDS, config: withBug('commitOldTermEntries') });

    expect(result.violatingSeeds.length).toBeGreaterThan(0);
    for (const seed of result.violatingSeeds) {
      expect(seed).toBeGreaterThanOrEqual(1);
      expect(seed).toBeLessThanOrEqual(SEEDS);
    }
  });

  it('reports a violation carrying the seed and tick', () => {
    const result = runHunt({ seeds: SEEDS, config: withBug('commitOldTermEntries') });
    const firstSeed = result.violatingSeeds[0] as number;
    const first = result.firstViolations.get(firstSeed);

    expect(first).toBeDefined();
    expect(first!.tick).toBeGreaterThan(0);
  });

  it('reproduces the reported seed on a direct rerun', () => {
    const result = runHunt({ seeds: SEEDS, config: withBug('commitOldTermEntries') });
    const firstSeed = result.violatingSeeds[0] as number;

    const violations = huntSeed(firstSeed, { seeds: 1, config: withBug('commitOldTermEntries') });

    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]!.seed).toBe(firstSeed);
  });
});

describe('planted bugs are off by default', () => {
  it('leaves the engine behaviour unchanged with no bugs configured', () => {
    expect(DEFAULT_CONFIG.bugs).toEqual(NO_BUGS);
    expect(DEFAULT_CONFIG.bugs?.skipLogUpToDateCheck).toBe(false);
    expect(DEFAULT_CONFIG.bugs?.commitOldTermEntries).toBe(false);
  });
});
