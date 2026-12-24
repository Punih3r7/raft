/**
 * Experiment runner.
 *
 * For each planted bug and each attacker, runs N seeds under a fixed action
 * budget and records how many attacker actions it took to reach the first
 * invariant violation, or that none occurred within the budget.
 *
 * Writes raw per-seed results to `results/experiment.json` and a markdown
 * table to `docs/results.md`. Run it with `npm run experiment`.
 *
 * Environment: `EXPERIMENT_SEEDS` (default 20), `EXPERIMENT_BUDGET` (default
 * 150), `EXPERIMENT_TICKS_PER_ACTION` (default 1) and `EXPERIMENT_HUNT_SEEDS`
 * (default 500, 0 to skip the hunt comparison).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RandomAttacker, ScriptedAttacker, isWait, type Attacker } from './attackers';
import { applyAction, getState } from './chaos';
import { Cluster } from './cluster';
import { DEFAULT_CONFIG, NO_BUGS, type EngineConfig, type PlantedBugs } from './config';
import { runHunt } from './hunt';

export interface ExperimentOptions {
  /** Number of seeds per cell, starting at `startSeed`. */
  seeds: number;
  startSeed?: number;
  /** Maximum number of non-wait actions an attacker may take per run. */
  actionBudget: number;
  /** Ticks advanced between attacker decisions. */
  ticksPerAction?: number;
}

export interface SeedOutcome {
  seed: number;
  /** Actions taken before the first violation, or null when none occurred. */
  actionsToViolation: number | null;
  /** Total actions actually taken. */
  actionsTaken: number;
  /** Tick of the first violation, or null. */
  tick: number | null;
  invariant: string | null;
  /** First action applied, or null when the attacker never acted. */
  firstAction: string | null;
}

export interface CellResult {
  bug: keyof PlantedBugs | 'none';
  attacker: string;
  seeds: number;
  actionBudget: number;
  runsWithViolation: number;
  runsWithoutViolation: number;
  /** Mean actions to first violation over violating runs only, or null. */
  meanActionsToViolation: number | null;
  outcomes: SeedOutcome[];
}

export interface ExperimentResult {
  options: Required<ExperimentOptions>;
  generatedAt: string;
  cells: CellResult[];
}

/**
 * Seed-hunt numbers for the same planted bugs, measured separately by
 * `src/hunt.ts` and stored in `results/hunt-comparison.json`. Included in the
 * markdown so the two sources of evidence sit next to each other.
 */
export interface HuntComparisonRow {
  bug: keyof PlantedBugs | 'none';
  /** Seeds the hunt tried. */
  seeds: number;
  violatingSeeds: number;
  /** First seed that violated, or null. */
  firstViolatingSeed: number | null;
  invariant: string | null;
}

export interface HuntComparison {
  generatedAt: string;
  rows: HuntComparisonRow[];
}

const BUGS: readonly (keyof PlantedBugs | 'none')[] = [
  'none',
  'skipLogUpToDateCheck',
  'commitOldTermEntries',
];

function configFor(bug: keyof PlantedBugs | 'none'): EngineConfig {
  if (bug === 'none') return { ...DEFAULT_CONFIG, bugs: NO_BUGS };
  return { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, [bug]: true } };
}

function attackerFor(name: string, seed: number): Attacker {
  return name === 'random'
    ? new RandomAttacker({ seed: seed * 31 + 7 })
    : new ScriptedAttacker();
}

export const ATTACKER_NAMES = ['random', 'scripted'] as const;

/** Runs one seed and returns its outcome. */
export function runCell(
  bug: keyof PlantedBugs | 'none',
  attackerName: string,
  seed: number,
  options: ExperimentOptions,
): SeedOutcome {
  const ticksPerAction = options.ticksPerAction ?? 1;
  const cluster = new Cluster({ seed, config: configFor(bug) });
  const attacker = attackerFor(attackerName, seed);

  let actionsTaken = 0;
  let firstAction: string | null = null;

  while (actionsTaken < options.actionBudget) {
    const decision = attacker.decide(getState(cluster));
    if (!isWait(decision)) {
      applyAction(cluster, decision);
      actionsTaken += 1;
      if (firstAction === null) firstAction = decision.type;
    }

    for (let i = 0; i < ticksPerAction; i += 1) cluster.step();

    const first = cluster.violations()[0];
    if (first) {
      return {
        seed,
        actionsToViolation: actionsTaken,
        actionsTaken,
        tick: first.tick,
        invariant: first.invariant,
        firstAction,
      };
    }
  }

  return {
    seed,
    actionsToViolation: null,
    actionsTaken,
    tick: null,
    invariant: null,
    firstAction,
  };
}

/** Runs every bug x attacker cell. */
export function runExperiment(options: ExperimentOptions): ExperimentResult {
  const start = options.startSeed ?? 1;
  const cells: CellResult[] = [];

  for (const bug of BUGS) {
    for (const attackerName of ATTACKER_NAMES) {
      const outcomes: SeedOutcome[] = [];
      for (let offset = 0; offset < options.seeds; offset += 1) {
        outcomes.push(runCell(bug, attackerName, start + offset, options));
      }

      const violating = outcomes.filter((outcome) => outcome.actionsToViolation !== null);
      const mean =
        violating.length === 0
          ? null
          : violating.reduce((sum, outcome) => sum + (outcome.actionsToViolation as number), 0) /
            violating.length;

      cells.push({
        bug,
        attacker: attackerName,
        seeds: options.seeds,
        actionBudget: options.actionBudget,
        runsWithViolation: violating.length,
        runsWithoutViolation: outcomes.length - violating.length,
        meanActionsToViolation: mean,
        outcomes,
      });
    }
  }

  return {
    options: {
      seeds: options.seeds,
      startSeed: start,
      actionBudget: options.actionBudget,
      ticksPerAction: options.ticksPerAction ?? 1,
    },
    generatedAt: new Date().toISOString(),
    cells,
  };
}

/**
 * Runs the seed hunt for the same three bug configurations, so the markdown
 * can put hunt evidence next to attacker evidence. This is a separate
 * measurement: the hunt drives the cluster directly, not through an attacker.
 */
export function runHuntComparison(seeds: number): HuntComparison {
  const rows: HuntComparisonRow[] = BUGS.map((bug) => {
    const result = runHunt({ seeds, config: configFor(bug) });
    const first = result.firstViolations.get(result.violatingSeeds[0] as number);
    return {
      bug,
      seeds,
      violatingSeeds: result.violatingSeeds.length,
      firstViolatingSeed: result.violatingSeeds[0] ?? null,
      invariant: first?.invariant ?? null,
    };
  });
  return { generatedAt: new Date().toISOString(), rows };
}

function formatMean(mean: number | null): string {
  return mean === null ? '—' : mean.toFixed(1);
}

/** Markdown table plus a short note on what the numbers are and are not. */
export function renderMarkdown(result: ExperimentResult, hunt?: HuntComparison): string {
  const lines: string[] = [];
  lines.push('# Experiment results');
  lines.push('');
  lines.push(`Generated ${result.generatedAt}.`);
  lines.push('');
  lines.push(
    `Seeds ${result.options.startSeed}–${result.options.startSeed + result.options.seeds - 1}, ` +
      `action budget ${result.options.actionBudget}, ` +
      `${result.options.ticksPerAction} tick(s) advanced per action.`,
  );
  lines.push('');
  lines.push(
    '| Planted bug | Attacker | Seeds | Runs with violation | Runs without | Mean actions to first violation |',
  );
  lines.push('|---|---|---|---|---|---|');

  for (const cell of result.cells) {
    lines.push(
      `| ${cell.bug} | ${cell.attacker} | ${cell.seeds} | ${cell.runsWithViolation} | ` +
        `${cell.runsWithoutViolation} | ${formatMean(cell.meanActionsToViolation)} |`,
    );
  }

  lines.push('');
  lines.push('## Reading this table');
  lines.push('');
  lines.push(
    '- "Runs with violation" counts seeds where the invariant checker reported at least one ' +
      'violation within the action budget.',
  );
  lines.push(
    '- "Mean actions to first violation" is averaged over violating runs only; "—" means no ' +
      'run in that cell violated anything.',
  );
  lines.push(
    '- A cell with zero violations does not show that the attacker cannot trigger the bug at ' +
      'all — only that it did not within this seed range and action budget.',
  );

  // Plain statement of what the attackers did and did not reach.
  const reached = result.cells.filter((cell) => cell.bug !== 'none' && cell.runsWithViolation > 0);
  const unreached = BUGS.filter(
    (bug) => bug !== 'none' && !reached.some((cell) => cell.bug === bug),
  );

  lines.push('');
  lines.push('## Findings');
  lines.push('');
  if (reached.length === 0) {
    lines.push('Neither attacker triggered any planted bug in this run. Every cell is zero.');
    lines.push('');
  } else {
    for (const cell of reached) {
      lines.push(
        `- \`${cell.bug}\` with the ${cell.attacker} attacker: triggered in ` +
          `${cell.runsWithViolation} of ${cell.seeds} seeds, after a mean of ` +
          `${formatMean(cell.meanActionsToViolation)} actions.`,
      );
    }
  }
  for (const bug of unreached) {
    lines.push(
      `- \`${bug}\`: no attacker triggered it. Within this seed range, action budget and ` +
        'tick spacing the attackers did not reach this bug; this is not evidence that the ' +
        'bug is unreachable by them.',
    );
  }
  if (unreached.length > 0) lines.push('');
  lines.push(
    '- The `none` row is the control: with both bugs off, any violation would mean the ' +
      'checker or the engine is wrong rather than the planted bug.',
  );

  if (hunt) {
    lines.push('');
    lines.push('## Comparison with the seed hunt');
    lines.push('');
    lines.push(
      `Measured separately by \`src/hunt.ts\` (${hunt.generatedAt}), which drives random ` +
        'crashes, leader-targeted crashes, restarts, partitions, heals and writes directly ' +
        'instead of going through an attacker.',
    );
    lines.push('');
    lines.push('| Planted bug | Hunt seeds | Violating seeds | First violating seed | Invariant |');
    lines.push('|---|---:|---:|---:|---|');
    for (const row of hunt.rows) {
      lines.push(
        `| ${row.bug} | ${row.seeds} | ${row.violatingSeeds} | ` +
          `${row.firstViolatingSeed ?? '—'} | ${row.invariant ?? '—'} |`,
      );
    }
    lines.push('');
    lines.push(
      '- The hunt and the attackers are different drivers: the hunt applies crashes, restarts, ' +
        'partitions, heals and writes on its own schedule with no action budget and no per-action ' +
        'tick spacing, while an attacker chooses one action at a time from a `get_state` ' +
        'snapshot. The two violation counts measure different things and are not comparable.',
    );
    lines.push(
      '- "First violating seed" is how many seeds the hunt needed to see the bug once; it is ' +
        'the smallest seed range in which the bug showed up, not a requirement.',
    );
  }

  lines.push('');
  return lines.join('\n');
}

function main(): void {
  const seeds = Number(process.env.EXPERIMENT_SEEDS ?? 20);
  const actionBudget = Number(process.env.EXPERIMENT_BUDGET ?? 150);
  const ticksPerAction = Number(process.env.EXPERIMENT_TICKS_PER_ACTION ?? 1);
  if (!Number.isInteger(ticksPerAction) || ticksPerAction < 1) {
    throw new Error('EXPERIMENT_TICKS_PER_ACTION must be a positive integer');
  }

  const result = runExperiment({ seeds, actionBudget, ticksPerAction });

  // Hunt numbers are only a comparison point, so they are opt-out for quick runs.
  const huntSeeds = Number(process.env.EXPERIMENT_HUNT_SEEDS ?? 500);
  const hunt = huntSeeds > 0 ? runHuntComparison(huntSeeds) : undefined;

  // Outputs live at the project root, whatever directory the script is run from.
  const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
  const jsonPath = join(projectRoot, 'results', 'experiment.json');
  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(jsonPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

  const huntPath = join(projectRoot, 'results', 'hunt-comparison.json');
  if (hunt) writeFileSync(huntPath, `${JSON.stringify(hunt, null, 2)}\n`, 'utf8');

  const markdown = renderMarkdown(result, hunt);
  const markdownPath = join(projectRoot, 'docs', 'results.md');
  mkdirSync(dirname(markdownPath), { recursive: true });
  writeFileSync(markdownPath, markdown, 'utf8');

  process.stdout.write(markdown);
  process.stdout.write(`\nWrote ${jsonPath} and ${markdownPath}\n`);
}

// Only run when executed directly, so tests can import the helpers.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
