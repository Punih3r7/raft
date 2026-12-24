import { useCallback, useEffect, useRef, useState } from 'react';
import { Cluster } from '../../engine/src/cluster';
import type { NodeId } from '../../engine/src/types';

export interface Frame {
  tick: number;
  seed: number;
  nodes: ReturnType<Cluster['node']>[];
  alive: boolean[];
  messages: ReturnType<Cluster['messages']>;
  violations: ReturnType<Cluster['violations']>;
  leader: NodeId | null;
}

/** Reads the whole visible cluster state into a plain object for rendering. */
function readFrame(cluster: Cluster): Frame {
  const ids: NodeId[] = [0, 1, 2, 3, 4];
  return {
    tick: cluster.tick,
    seed: cluster.seed,
    nodes: ids.map((id) => cluster.node(id)),
    alive: ids.map((id) => cluster.isAlive(id)),
    messages: cluster.messages(),
    violations: cluster.violations(),
    leader: cluster.leader(),
  };
}

/** Ticks per second offered by the speed control. */
export const SPEED_OPTIONS = [1, 2, 4, 8, 16] as const;

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

export function useCluster(seed: number) {
  const clusterRef = useRef<Cluster | null>(null);
  if (clusterRef.current === null) clusterRef.current = new Cluster({ seed });

  const [frame, setFrame] = useState<Frame>(() => readFrame(clusterRef.current as Cluster));
  const [playing, setPlaying] = useState(false);
  const [ticksPerSecond, setTicksPerSecond] = useState<number>(4);
  /** Node ids currently assigned to partition group A; empty when healed. */
  const [groupA, setGroupA] = useState<readonly NodeId[]>([]);
  const [dropRate, setDropRateState] = useState(0);

  const refresh = useCallback(() => {
    const cluster = clusterRef.current;
    if (cluster) setFrame(readFrame(cluster));
  }, []);

  /** Advances the cluster by one tick and repaints. */
  const step = useCallback(() => {
    const cluster = clusterRef.current;
    if (!cluster) return;
    cluster.step();
    setFrame(readFrame(cluster));
  }, []);

  const reset = useCallback(() => {
    clusterRef.current = new Cluster({ seed });
    setPlaying(false);
    setGroupA([]);
    setDropRateState(0);
    setFrame(readFrame(clusterRef.current));
  }, [seed]);

  const submit = useCallback((key: string, value: number) => {
    const cluster = clusterRef.current;
    if (!cluster) return;
    try {
      cluster.submit({ kind: 'set', key, value });
    } catch {
      // No leader right now; the UI shows that in the status line.
    }
    setFrame(readFrame(cluster));
  }, []);

  const crash = useCallback((id: NodeId) => {
    clusterRef.current?.crash(id);
    setFrame(readFrame(clusterRef.current as Cluster));
  }, []);

  const restart = useCallback((id: NodeId) => {
    clusterRef.current?.restart(id);
    setFrame(readFrame(clusterRef.current as Cluster));
  }, []);

  /** Cuts traffic between the given group and every other node. */
  const partition = useCallback((a: readonly NodeId[]) => {
    const cluster = clusterRef.current;
    if (!cluster || a.length === 0) return;
    const b = ALL_IDS.filter((id) => !a.includes(id));
    cluster.partition(a, b);
    setGroupA([...a]);
    setFrame(readFrame(cluster));
  }, []);

  const heal = useCallback(() => {
    const cluster = clusterRef.current;
    if (!cluster) return;
    cluster.heal();
    setGroupA([]);
    setFrame(readFrame(cluster));
  }, []);

  const setDropRate = useCallback((rate: number) => {
    const cluster = clusterRef.current;
    if (!cluster) return;
    cluster.setDropRate(rate);
    setDropRateState(rate);
    setFrame(readFrame(cluster));
  }, []);

  // The tick loop: a real timer drives the engine's virtual clock, so pausing
  // or changing speed only changes how often the engine is stepped.
  useEffect(() => {
    if (!playing) return;
    const intervalMs = 1000 / ticksPerSecond;
    const timer = window.setInterval(step, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, ticksPerSecond, step]);

  return {
    frame,
    playing,
    setPlaying,
    ticksPerSecond,
    setTicksPerSecond,
    step,
    reset,
    refresh,
    submit,
    crash,
    restart,
    partition,
    heal,
    groupA,
    dropRate,
    setDropRate,
  };
}
