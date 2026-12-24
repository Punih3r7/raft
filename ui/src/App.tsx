import { Arena } from './Arena';
import { Controls } from './Controls';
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
          Seed {SEED}. Click a node's block to watch its log; kill and revive nodes to force
          elections.
        </p>
      </header>

      <Arena nodes={frame.nodes} alive={frame.alive} messages={frame.messages} tick={frame.tick} />

      <Controls
        frame={frame}
        playing={cluster.playing}
        ticksPerSecond={cluster.ticksPerSecond}
        onTogglePlay={() => cluster.setPlaying((value) => !value)}
        onStep={cluster.step}
        onReset={cluster.reset}
        onSpeedChange={cluster.setTicksPerSecond}
        onSubmit={cluster.submit}
        onCrash={cluster.crash}
        onRestart={cluster.restart}
      />

      {frame.violations.length > 0 && (
        <section className="violations">
          <h2>Invariant violations</h2>
          <ul>
            {frame.violations.slice(0, 5).map((violation, index) => (
              <li key={index}>
                tick {violation.tick} · seed {violation.seed} · {violation.invariant} —{' '}
                {violation.detail}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
