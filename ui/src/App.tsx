import { useState } from 'react';
import { Arena } from './Arena';
import { AttackFeed } from './AttackFeed';
import { Controls } from './Controls';
import { IncidentCard } from './IncidentCard';
import { Scoreboard } from './Scoreboard';
import { Timeline } from './Timeline';
import { useCluster } from './useCluster';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

const SEED = 1;

export function App() {
  const cluster = useCluster(SEED);
  const reducedMotion = usePrefersReducedMotion();
  const { frame } = cluster;
  const [note, setNote] = useState<string | null>(null);
  const scrubbed = cluster.cursor !== null;

  return (
    <div className="app">
      <header className="console-header">
        <p className="console-kicker">Chaos console</p>
        <h1>Raft Chaos Arena</h1>
        <p className="console-sub">
          Seed {SEED}. Act by hand, or watch the random or scripted attacker fight the defender
          policy. Every run can be scrubbed and replayed from its seed.
        </p>
      </header>

      <IncidentCard
        violations={frame.violations}
        seed={cluster.seed}
        leaderByTerm={cluster.leaderByTerm}
      />

      <main className="console-grid">
        <div className="zone-arena">
          <Arena
            nodes={frame.nodes}
            alive={frame.alive}
            messages={frame.messages}
            blockedLinks={frame.blockedLinks}
            tick={frame.tick}
            reducedMotion={reducedMotion}
          />
        </div>

        <div className="zone-timeline">
          <Timeline
            history={cluster.history}
            cursor={cluster.cursor}
            onScrub={cluster.scrubTo}
            onResumeLive={cluster.resumeLive}
          />
        </div>

        <aside className="zone-side">
          <Controls
            frame={frame}
            playing={cluster.playing}
            ticksPerSecond={cluster.ticksPerSecond}
            groupA={cluster.groupA}
            dropRate={cluster.dropRate}
            lastResult={cluster.lastResult}
            humanControlsEnabled={cluster.mode === 'human' && !cluster.replaying}
            scrubbed={scrubbed}
            onTogglePlay={() => cluster.setPlaying((value) => !value)}
            onStep={cluster.step}
            onReset={cluster.reset}
            onSpeedChange={cluster.setTicksPerSecond}
            onAction={cluster.act}
          />

          <Scoreboard
            mode={cluster.mode}
            score={cluster.score}
            defenderOn={cluster.defenderOn}
            replaying={cluster.replaying}
            lastRun={cluster.lastRun}
            onModeChange={(mode) => {
              cluster.setMode(mode);
              setNote(null);
            }}
            onDefenderChange={cluster.setDefenderOn}
            onFinishRun={() => {
              cluster.finishRun();
              setNote('Run recorded. Replay last run to reproduce it from its seed.');
            }}
            onReplay={() => {
              cluster.replayLastRun();
              setNote('Replaying the recorded run from its seed. Press Play or Step to advance it.');
            }}
          />

          {note && <p className="status">{note}</p>}

          <AttackFeed entries={cluster.feed} viewedTick={frame.tick} />
        </aside>
      </main>
    </div>
  );
}
