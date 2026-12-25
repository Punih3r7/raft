import type { GameMode, RunRecord, Score } from './useCluster';

interface ScoreboardProps {
  mode: GameMode;
  score: Score;
  defenderOn: boolean;
  replaying: boolean;
  lastRun: RunRecord | null;
  onModeChange: (mode: GameMode) => void;
  onDefenderChange: (enabled: boolean) => void;
  onFinishRun: () => void;
  onReplay: () => void;
}

const MODES: Array<{ value: GameMode; label: string }> = [
  { value: 'human', label: 'Human' },
  { value: 'random', label: 'Random attacker' },
  { value: 'scripted', label: 'Scripted attacker' },
];

function countTicks(record: RunRecord): number {
  return record.events.filter((event) => event.kind === 'tick').length;
}

export function Scoreboard({
  mode,
  score,
  defenderOn,
  replaying,
  lastRun,
  onModeChange,
  onDefenderChange,
  onFinishRun,
  onReplay,
}: ScoreboardProps) {
  return (
    <section className="panel scoreboard">
      <h2>Scoreboard</h2>

      <div className="control-row">
        {MODES.map((option) => (
          <button
            key={option.value}
            type="button"
            className={mode === option.value ? 'toggle on' : 'toggle'}
            aria-pressed={mode === option.value}
            onClick={() => onModeChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="control-row">
        <button
          type="button"
          className={defenderOn ? 'toggle on' : 'toggle'}
          aria-pressed={defenderOn}
          onClick={() => onDefenderChange(!defenderOn)}
        >
          Defender policy: {defenderOn ? 'on' : 'off'}
        </button>
        <button type="button" onClick={onFinishRun} disabled={replaying}>
          Finish run
        </button>
        <button
          type="button"
          onClick={onReplay}
          disabled={replaying || (lastRun === null && score.ticks === 0)}
        >
          {replaying ? 'Replaying…' : 'Replay last run'}
        </button>
      </div>

      <dl className="score-grid">
        <div>
          <dt>Score</dt>
          <dd>{score.total}</dd>
        </div>
        <div>
          <dt>Healthy ticks</dt>
          <dd>
            {score.healthyTicks} / {score.ticks}
          </dd>
        </div>
        <div>
          <dt>Violations</dt>
          <dd>{score.violations}</dd>
        </div>
      </dl>

      <p className="status">
        Score = ticks with a leader and a 3-node quorum, minus invariant violations.
      </p>

      {lastRun && (
        <p className="status">
          Last run: seed {lastRun.seed}, {lastRun.mode} mode, {countTicks(lastRun)} tick(s), score{' '}
          {lastRun.score.total}. Replay rebuilds the cluster from seed {lastRun.seed} and
          re-applies its {lastRun.events.length} recorded event(s).
        </p>
      )}
    </section>
  );
}
