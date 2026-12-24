import { Arena } from './Arena';
import { Controls } from './Controls';
import { ViolationBanner } from './ViolationBanner';
import { useCluster } from './useCluster';

const SEED = 1;

export function App() {
  const cluster = useCluster(SEED);
  const { frame } = cluster;

  return (
    <main className="app">
      <header>
        <h1>Raft Chaos Arena</h1>
        <p>
          Seed {SEED}. Play to run the tick loop, then kill nodes, partition the cluster and
          send commands to the leader.
        </p>
      </header>

      <ViolationBanner violations={frame.violations} />

      <Arena nodes={frame.nodes} alive={frame.alive} messages={frame.messages} tick={frame.tick} />

      <Controls
        frame={frame}
        playing={cluster.playing}
        ticksPerSecond={cluster.ticksPerSecond}
        groupA={cluster.groupA}
        dropRate={cluster.dropRate}
        lastResult={cluster.lastResult}
        onTogglePlay={() => cluster.setPlaying((value) => !value)}
        onStep={cluster.step}
        onReset={cluster.reset}
        onSpeedChange={cluster.setTicksPerSecond}
        onAction={cluster.act}
      />
    </main>
  );
}
