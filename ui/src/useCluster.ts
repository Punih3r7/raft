import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RandomAttacker,
  ScriptedAttacker,
  isWait,
  type Attacker,
  type AttackerDecision,
} from '../../engine/src/attackers';
import { applyAction, getState, type ChaosAction, type ChaosResult } from '../../engine/src/chaos';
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

/** Ticks per second offered by the speed control. */
export const SPEED_OPTIONS = [1, 2, 4, 8, 16] as const;

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

/** Who is attacking. */
export type GameMode = 'human' | 'random' | 'scripted';

export interface Score {
  /** Ticks on which the cluster had exactly one leader and at least three live nodes. */
  healthyTicks: number;
  /** Ticks simulated so far. */
  ticks: number;
  /** Invariant violations reported so far. */
  violations: number;
  /** healthyTicks minus violations, floored at 0. */
  total: number;
}

/** Decisions taken per tick, so a run can be replayed from its seed. */
export interface RunRecord {
  seed: number;
  mode: GameMode;
  steps: Array<{ attacker: AttackerDecision; defender: AttackerDecision }>;
  score: Score;
}

export function emptyScore(): Score {
  return { healthyTicks: 0, ticks: 0, violations: 0, total: 0 };
}

/**
 * A cluster counts as healthy on a tick when it has a single leader and at
 * least three live nodes, which is the quorum a 5-node cluster needs.
 */
export function isHealthyTick(cluster: Cluster): boolean {
  if (cluster.leader() === null) return false;
  return ALL_IDS.filter((id) => cluster.isAlive(id)).length >= 3;
}

export function scoreOf(cluster: Cluster, previous: Score): Score {
  const healthyTicks = previous.healthyTicks + (isHealthyTick(cluster) ? 1 : 0);
  const violations = cluster.violations().length;
  return {
    healthyTicks,
    ticks: cluster.tick,
    violations,
    total: Math.max(0, healthyTicks - violations),
  };
}

/**
 * Defender policy. It only ever repairs: revive a node when the cluster has
 * lost its quorum, heal a partition, then clear the drop rate.
 */
export function defend(cluster: Cluster): AttackerDecision {
  const alive = ALL_IDS.filter((id) => cluster.isAlive(id));
  if (alive.length < 3) {
    const dead = ALL_IDS.find((id) => !cluster.isAlive(id));
    if (dead !== undefined) return { type: 'revive_node', node: dead };
  }
  if (cluster.blockedLinks().length > 0) return { type: 'heal' };
  if (cluster.dropRate > 0) return { type: 'set_drop_rate', dropRate: 0 };
  return { type: 'wait' };
}

/** Reads the whole visible cluster state into a plain object for rendering. */
function readFrame(cluster: Cluster): Frame {
  return {
    tick: cluster.tick,
    seed: cluster.seed,
    nodes: ALL_IDS.map((id) => cluster.node(id)),
    alive: ALL_IDS.map((id) => cluster.isAlive(id)),
    messages: cluster.messages(),
    violations: cluster.violations(),
    leader: cluster.leader(),
  };
}

function makeAttacker(mode: GameMode, seed: number): Attacker | null {
  if (mode === 'random') return new RandomAttacker({ seed: seed * 31 + 7 });
  if (mode === 'scripted') return new ScriptedAttacker();
  return null;
}

function applyDecision(cluster: Cluster, decision: AttackerDecision): ChaosResult | null {
  return isWait(decision) ? null : applyAction(cluster, decision);
}

export function useCluster(initialSeed: number) {
  const clusterRef = useRef<Cluster | null>(null);
  if (clusterRef.current === null) clusterRef.current = new Cluster({ seed: initialSeed });

  const [frame, setFrame] = useState<Frame>(() => readFrame(clusterRef.current as Cluster));
  const [playing, setPlaying] = useState(false);
  const [ticksPerSecond, setTicksPerSecond] = useState<number>(4);
  const [mode, setModeState] = useState<GameMode>('human');
  const [seed, setSeed] = useState(initialSeed);
  const [groupA, setGroupA] = useState<readonly NodeId[]>([]);
  const [dropRate, setDropRateState] = useState(0);
  const [lastResult, setLastResult] = useState<ChaosResult | null>(null);
  const [score, setScore] = useState<Score>(emptyScore);
  const [lastRun, setLastRun] = useState<RunRecord | null>(null);
  const [replaying, setReplaying] = useState(false);

  const attackerRef = useRef<Attacker | null>(null);
  const defenderOnRef = useRef(true);
  const recordRef = useRef<RunRecord>({
    seed: initialSeed,
    mode: 'human',
    steps: [],
    score: emptyScore(),
  });
  const replayRef = useRef<RunRecord | null>(null);
  const replayIndexRef = useRef(0);

  /** Rebuilds the cluster from a seed, clearing all derived UI state. */
  const build = useCallback((nextSeed: number, nextMode: GameMode, replay: RunRecord | null) => {
    const cluster = new Cluster({ seed: nextSeed });
    clusterRef.current = cluster;
    attackerRef.current = makeAttacker(nextMode, nextSeed);
    replayRef.current = replay;
    replayIndexRef.current = 0;
    recordRef.current = { seed: nextSeed, mode: nextMode, steps: [], score: emptyScore() };

    setSeed(nextSeed);
    setModeState(nextMode);
    setGroupA([]);
    setDropRateState(0);
    setLastResult(null);
    setScore(emptyScore());
    setReplaying(replay !== null);
    setFrame(readFrame(cluster));
  }, []);

  /**
   * Advances one tick: the attacker acts (or the replayed decision is used),
   * then the defender, then the engine steps and the score updates.
   */
  const step = useCallback(() => {
    const cluster = clusterRef.current;
    if (!cluster) return;

    const replay = replayRef.current;
    let attackerDecision: AttackerDecision;
    let defenderDecision: AttackerDecision;

    if (replay) {
      const entry = replay.steps[replayIndexRef.current];
      if (!entry) {
        // The replay has run out of recorded decisions.
        setPlaying(false);
        return;
      }
      replayIndexRef.current += 1;
      attackerDecision = entry.attacker;
      defenderDecision = entry.defender;
    } else {
      attackerDecision = attackerRef.current?.decide(getState(cluster)) ?? { type: 'wait' };
      defenderDecision = defenderOnRef.current ? defend(cluster) : { type: 'wait' };
      recordRef.current.steps.push({
        attacker: attackerDecision,
        defender: defenderDecision,
      });
    }

    applyDecision(cluster, attackerDecision);
    applyDecision(cluster, defenderDecision);
    cluster.step();

    setScore((previous) => scoreOf(cluster, previous));
    setFrame(readFrame(cluster));
    setDropRateState(cluster.dropRate);
  }, []);

  /** Single entry point for every human action the UI takes. */
  const act = useCallback(
    (action: ChaosAction): ChaosResult | null => {
      const cluster = clusterRef.current;
      if (!cluster) return null;
      if (mode !== 'human' || replayRef.current) return null;

      const result = applyAction(cluster, action);
      if (result.ok && result.type === 'partition') setGroupA([...(result.groups[0] ?? [])]);
      if (result.ok && result.type === 'heal') setGroupA([]);
      if (result.ok && result.type === 'set_drop_rate') setDropRateState(result.dropRate);

      setLastResult(result);
      setFrame(readFrame(cluster));
      return result;
    },
    [mode],
  );

  const setMode = useCallback(
    (nextMode: GameMode) => {
      build(seed, nextMode, null);
      setPlaying(false);
    },
    [build, seed],
  );

  const reset = useCallback(() => {
    build(seed, mode, null);
    setPlaying(false);
  }, [build, seed, mode]);

  /** Stops the run and stores it so it can be replayed. */
  const finishRun = useCallback(() => {
    setPlaying(false);
    const record = recordRef.current;
    setLastRun({ ...record, steps: [...record.steps], score: { ...record.score } });
  }, []);

  /** Rebuilds the cluster from the last run's seed and replays its decisions. */
  const replayLastRun = useCallback(() => {
    const record = lastRun ?? recordRef.current;
    if (record.steps.length === 0) return;
    build(record.seed, record.mode, {
      ...record,
      steps: [...record.steps],
      score: { ...record.score },
    });
  }, [build, lastRun]);

  const setDefender = useCallback((enabled: boolean) => {
    defenderOnRef.current = enabled;
  }, []);

  // The tick loop: a real timer drives the engine's virtual clock, so pausing
  // or changing speed only changes how often the engine is stepped.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(step, 1000 / ticksPerSecond);
    return () => window.clearInterval(timer);
  }, [playing, ticksPerSecond, step]);

  // Keep the stored run's score in step with the live score.
  useEffect(() => {
    recordRef.current.score = score;
  }, [score]);

  return {
    frame,
    playing,
    setPlaying,
    ticksPerSecond,
    setTicksPerSecond,
    step,
    reset,
    act,
    mode,
    setMode,
    seed,
    score,
    lastRun,
    finishRun,
    replayLastRun,
    replaying,
    setDefender,
    groupA,
    dropRate,
    lastResult,
  };
}
