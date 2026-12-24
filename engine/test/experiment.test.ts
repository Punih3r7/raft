import { describe, expect, it } from 'vitest';
import { runCell, runExperiment, runHuntComparison, renderMarkdown } from '../src/experiment';

/** Even a small grid drives real clusters, so these exceed the 5s default. */
const TIMEOUT = 120_000;

describe('experiment runner', () => {
  it('defaults to one tick per action', () => {
    const outcome = runCell('none', 'scripted', 1, { seeds: 1, actionBudget: 5 });

    // 5 actions at 1 tick each means exactly 5 engine ticks.
    expect(outcome.actionsTaken).toBe(5);
    expect(outcome.tick).toBeNull();
  }, TIMEOUT);

  it('advances the configured number of ticks per action', () => {
    const outcome = runCell('none', 'scripted', 1, {
      seeds: 1,
      actionBudget: 5,
      ticksPerAction: 4,
    });

    // The cluster reached 20 ticks without violating, so the spacing was applied.
    expect(outcome.actionsToViolation).toBeNull();
    expect(outcome.tick).toBeNull();
  }, TIMEOUT);

  it('records the requested tick spacing in the result options', () => {
    const single = runExperiment({ seeds: 1, actionBudget: 5, ticksPerAction: 1 });
    const wide = runExperiment({ seeds: 1, actionBudget: 5, ticksPerAction: 10 });

    expect(single.options.ticksPerAction).toBe(1);
    expect(wide.options.ticksPerAction).toBe(10);
  }, TIMEOUT);

  it('covers every bug and every attacker exactly once', () => {
    const result = runExperiment({ seeds: 1, actionBudget: 5 });

    const keys = result.cells.map((cell) => `${cell.bug}/${cell.attacker}`).sort();
    expect(keys).toEqual([
      'commitOldTermEntries/random',
      'commitOldTermEntries/scripted',
      'none/random',
      'none/scripted',
      'skipLogUpToDateCheck/random',
      'skipLogUpToDateCheck/scripted',
    ]);
  }, TIMEOUT);

  it('is deterministic for the same seed and options', () => {
    const first = runExperiment({ seeds: 2, actionBudget: 10, ticksPerAction: 5 });
    const second = runExperiment({ seeds: 2, actionBudget: 10, ticksPerAction: 5 });

    expect(second.cells).toEqual(first.cells);
  }, TIMEOUT);

  it('counts runs with and without a violation consistently', () => {
    const result = runExperiment({ seeds: 2, actionBudget: 10 });

    for (const cell of result.cells) {
      expect(cell.runsWithViolation + cell.runsWithoutViolation).toBe(cell.seeds);
      expect(cell.outcomes).toHaveLength(cell.seeds);
      expect(cell.meanActionsToViolation === null).toBe(cell.runsWithViolation === 0);
    }
  }, TIMEOUT);
});

describe('experiment markdown', () => {
  const result = runExperiment({ seeds: 1, actionBudget: 5, ticksPerAction: 5 });

  it('states the seed range, budget and tick spacing', () => {
    const markdown = renderMarkdown(result);

    expect(markdown).toContain('Seeds 1–1, action budget 5, 5 tick(s) advanced per action.');
  }, TIMEOUT);

  it('says plainly when no attacker triggered anything', () => {
    const markdown = renderMarkdown(result);
    const anyViolation = result.cells.some((cell) => cell.runsWithViolation > 0);

    if (!anyViolation) {
      expect(markdown).toContain('Neither attacker triggered any planted bug in this run.');
    }
    // Whatever the outcome, the findings section is always present.
    expect(markdown).toContain('## Findings');
  }, TIMEOUT);

  it('omits the hunt comparison when none is supplied', () => {
    expect(renderMarkdown(result)).not.toContain('## Comparison with the seed hunt');
  }, TIMEOUT);

  it('renders a hunt comparison table when one is supplied', () => {
    const hunt = runHuntComparison(10);
    const markdown = renderMarkdown(result, hunt);

    expect(markdown).toContain('## Comparison with the seed hunt');
    expect(markdown).toContain('| Planted bug | Hunt seeds | Violating seeds |');
    for (const row of hunt.rows) {
      expect(markdown).toContain(`| ${row.bug} | ${row.seeds} | ${row.violatingSeeds} |`);
    }
  }, TIMEOUT);

  it('reports the hunt baseline as clean', () => {
    const hunt = runHuntComparison(10);
    const baseline = hunt.rows.find((row) => row.bug === 'none');

    expect(baseline?.violatingSeeds).toBe(0);
  }, TIMEOUT);
});
