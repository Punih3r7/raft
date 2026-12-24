import { useState } from 'react';
import { Arena } from './Arena';
import { Controls } from './Controls';
import { Scoreboard } from './Scoreboard';
import { ViolationBanner } from './ViolationBanner';
import { useCluster } from './useCluster';

const SEED = 1;

export function App() {
  const cluster = useCluster(SEED);
  const { frame } = cluster;
  const [note, setNote] = useState<string | null>(null);

  return (
    <main className="app">
      <header>
        <h1>Raft Chaos Arena</h1>
        <p>
          Seed {SEED}. Pick a mode: act by hand, or watch the random or scripted attacker fight the
          defender policy, then score the run and replay it from its seed.
        </p>
      </header>

      <ViolationBanner violations={frame.violations} />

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

      <Arena nodes={frame.nodes} alive={frame.alive} messages={frame.messages} tick={frame.tick} />

      <Controls
        frame={frame}
        playing={cluster.playing}
        ticksPerSecond={cluster.ticksPerSecond}
        groupA={cluster.groupA}
        dropRate={cluster.dropRate}
        lastResult={cluster.lastResult}
        humanControlsEnabled={cluster.mode === 'human' && !cluster.replaying}
        onTogglePlay={() => cluster.setPlaying((value) => !value)}
        onStep={cluster.step}
        onReset={cluster.reset}
        onSpeedChange={cluster.setTicksPerSecond}
        onAction={cluster.act}
      />
    </main>
  );
}
