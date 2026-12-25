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
import type { Link } from '../../engine/src/network';
import type { NodeId, NodeState } from '../../engine/src/types';

export interface Frame {
  tick: number;
  seed: number;
  nodes: NodeState[];
  alive: boolean[];
  messages: ReturnType<Cluster['messages']>;
  violations: ReturnType<Cluster['violations']>;
  leader: NodeId | null;
  /** Links currently cut by a partition, as [smaller, larger] pairs. */
  blockedLinks: Link[];
}

/** Ticks per second offered by the speed control. */
export const SPEED_OPTIONS = [1, 2, 4, 8, 16] as const;

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

/** Who is attacking the cluster. */
export type GameMode = 'human' | 'random' | 'scripted';

export interface Score {
  /** Ticks on which the cluster had a leader and at least three live nodes. */
  healthyTicks: number;
  /** Ticks simulated so far. */
  ticks: number;
  /** Invariant violations reported so far. */
  violations: number;
  /** healthyTicks minus violations, floored at 0. */
  total: number;
}

/**
 * One entry of a run's log. Actions are replayed in exactly the order they
 * were applied and a `tick` entry advances the engine, so a run can be
 * reproduced from its seed plus this log.
 */
export type RunEvent =
  | { kind: 'action'; actor: 'attacker' | 'defender' | 'human'; decision: AttackerDecision }
  | { kind: 'tick' };

export interface RunRecord {
  seed: number;
  mode: GameMode;
  events: RunEvent[];
  score: Score;
}

/** What a timeline marker means. */
export type MarkerKind = 'election' | 'leader' | 'attack' | 'violation';

export interface TimelineMarker {
  kind: MarkerKind;
  tick: number;
  label: string;
}

/** One recorded tick, kept so the timeline can be scrubbed. */
export interface HistoryEntry {
  tick: number;
  frame: Frame;
  markers: TimelineMarker[];
}

export type Actor = 'attacker' | 'defender' | 'human';

/** One chaos action with its tick and what it actually did. */
export interface FeedEntry {
  id: number;
  /** Tick at which the action was applied, before the engine advanced. */
  tick: number;
  actor: Actor;
  tool: string;
  effect: string;
  ok: boolean;
}

export function emptyScore(): Score {
  return { healthyTicks: 0, ticks: 0, violations: 0, total: 0 };
}

/**
 * A cluster counts as healthy on a tick when it has a leader and at least
 * three live nodes, which is the quorum a 5-node cluster needs.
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
    blockedLinks: cluster.blockedLinks(),
  };
}

function makeAttacker(mode: GameMode, seed: number): Attacker | null {
  if (mode === 'random') return new RandomAttacker({ seed: seed * 31 + 7 });
  if (mode === 'scripted') return new ScriptedAttacker();
  return null;
}

/** Plain words for what an action did, taken from the engine's own result. */
export function describeOutcome(
  decision: AttackerDecision,
  result: ChaosResult,
): { tool: string; effect: string; ok: boolean } {
  if (decision.type === 'wait') return { tool: 'wait', effect: 'no action', ok: true };

  if (!result.ok) {
    return { tool: decision.type, effect: result.error ?? 'action failed', ok: false };
  }

  switch (result.type) {
    case 'kill_node':
      return { tool: 'kill_node', effect: `N${result.node} crashed`, ok: true };
    case 'revive_node':
      return { tool: 'revive_node', effect: `N${result.node} revived`, ok: true };
    case 'partition':
      return {
        tool: 'partition',
        effect: `cut ${result.groups.map((group) => `[${group.join(', ')}]`).join(' from ')}`,
        ok: true,
      };
    case 'heal':
      return { tool: 'heal', effect: 'all partitions removed', ok: true };
    case 'set_drop_rate':
      return {
        tool: 'set_drop_rate',
        effect: `drop rate ${Math.round(result.dropRate * 100)}%`,
        ok: true,
      };
    case 'client_write': {
      // `result.type` is 'client_write' here, but TypeScript cannot see that
      // `decision` carries the same discriminant; narrow it explicitly.
      const write = decision.type === 'client_write' ? decision : null;
      return {
        tool: 'client_write',
        effect:
          result.leader === null
            ? 'write accepted'
            : `N${result.leader} appended ${write ? `${write.key}=${write.value}` : 'entry'} at index ${result.index}`,
        ok: true,
      };
    }
    default:
      return { tool: result.type, effect: 'applied', ok: true };
  }
}

/** Markers for one tick, by comparing the frame before the step with the one after. */
function markersFor(
  before: Frame,
  after: Frame,
  attacksThisTick: number,
): TimelineMarker[] {
  const markers: TimelineMarker[] = [];

  const newCandidates = after.nodes.filter(
    (node) => node.role === 'candidate' && before.nodes[node.id]?.role !== 'candidate',
  );
  if (newCandidates.length > 0) {
    markers.push({
      kind: 'election',
      tick: after.tick,
      label: `election started by ${newCandidates.map((node) => `N${node.id}`).join(', ')}`,
    });
  }

  if (before.leader !== after.leader) {
    const from = before.leader === null ? 'no leader' : `N${before.leader}`;
    const to = after.leader === null ? 'no leader' : `N${after.leader}`;
    markers.push({
      kind: 'leader',
      tick: after.tick,
      label: `leader changed: ${from} to ${to}`,
    });
  }

  if (attacksThisTick > 0) {
    markers.push({
      kind: 'attack',
      tick: after.tick,
      label: `${attacksThisTick} chaos action${attacksThisTick === 1 ? '' : 's'}`,
    });
  }

  const newViolations = after.violations.length - before.violations.length;
  if (newViolations > 0) {
    markers.push({
      kind: 'violation',
      tick: after.tick,
      label: `${newViolations} invariant violation${newViolations === 1 ? '' : 's'}`,
    });
  }

  return markers;
}

export function useCluster(initialSeed: number) {
  const clusterRef = useRef<Cluster | null>(null);
  if (clusterRef.current === null) clusterRef.current = new Cluster({ seed: initialSeed });

  const [frame, setFrame] = useState<Frame>(() => readFrame(clusterRef.current as Cluster));
  const [playing, setPlaying] = useState(false);
  const [ticksPerSecond, setTicksPerSecond] = useState<number>(4);
  const [mode, setModeState] = useState<GameMode>('human');
  const [defenderOn, setDefenderOn] = useState(true);
  const [seed, setSeed] = useState(initialSeed);
  const [groupA, setGroupA] = useState<readonly NodeId[]>([]);
  const [dropRate, setDropRateState] = useState(0);
  const [lastResult, setLastResult] = useState<ChaosResult | null>(null);
  const [score, setScore] = useState<Score>(emptyScore);
  const [lastRun, setLastRun] = useState<RunRecord | null>(null);
  const [replaying, setReplaying] = useState(false);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  /** null follows the live run; a number shows that recorded entry. */
  const [cursor, setCursorState] = useState<number | null>(null);

  const attackerRef = useRef<Attacker | null>(null);
  const recordRef = useRef<RunRecord>({
    seed: initialSeed,
    mode: 'human',
    events: [],
    score: emptyScore(),
  });
  const replayRef = useRef<RunRecord | null>(null);
  const replayIndexRef = useRef(0);

  // Refs mirror the state the tick loop needs, so a timer callback never reads
  // a stale cursor or history.
  const historyRef = useRef<HistoryEntry[]>([]);
  const cursorRef = useRef<number | null>(null);
  const feedIdRef = useRef(0);
  /**
   * Human actions are applied between ticks, so the next recorded tick has to
   * carry their attack marker. Without this the timeline only ever marked
   * attacker and defender actions.
   */
  const pendingHumanActionsRef = useRef(0);
  /**
   * Frame as it stood at the last recorded tick, before any human action since.
   * Markers compare consecutive ticks, so a human kill between two ticks must
   * not hide the leader change it causes.
   */
  const pendingBeforeRef = useRef<Frame | null>(null);

  const setCursor = useCallback((next: number | null) => {
    cursorRef.current = next;
    setCursorState(next);
  }, []);

  const pushHistory = useCallback((entry: HistoryEntry) => {
    const next = [...historyRef.current, entry];
    historyRef.current = next;
    setHistory(next);
  }, []);

  const pushFeed = useCallback((entries: FeedEntry[]) => {
    if (entries.length === 0) return;
    setFeed((current) => [...current, ...entries]);
  }, []);

  /** Rebuilds the cluster from a seed, clearing all derived UI state. */
  const build = useCallback((nextSeed: number, nextMode: GameMode, replay: RunRecord | null) => {
    const cluster = new Cluster({ seed: nextSeed });
    clusterRef.current = cluster;
    attackerRef.current = makeAttacker(nextMode, nextSeed);
    replayRef.current = replay;
    replayIndexRef.current = 0;
    recordRef.current = { seed: nextSeed, mode: nextMode, events: [], score: emptyScore() };
    historyRef.current = [];
    cursorRef.current = null;
    feedIdRef.current = 0;
    pendingHumanActionsRef.current = 0;
    pendingBeforeRef.current = null;

    setSeed(nextSeed);
    setModeState(nextMode);
    setGroupA([]);
    setDropRateState(0);
    setLastResult(null);
    setScore(emptyScore());
    setReplaying(replay !== null);
    setHistory([]);
    setFeed([]);
    setCursorState(null);
    setFrame(readFrame(cluster));
  }, []);

  /**
   * Advances one tick. In a live run the attacker decides from the current
   * snapshot, then the defender, then the engine steps. In a replay the next
   * recorded events are applied instead, up to and including one `tick`.
   *
   * While the timeline is scrubbed back, this walks the recorded history
   * forward instead of touching the cluster, so Play and Step work on a replay.
   */
  const step = useCallback(() => {
    const cluster = clusterRef.current;
    if (!cluster) return;

    const scrubbed = cursorRef.current;
    if (scrubbed !== null) {
      if (scrubbed < historyRef.current.length - 1) {
        setCursor(scrubbed + 1);
        return;
      }
      // At the last recorded tick the view already matches the live run, so
      // hand control back to the engine and carry on from there.
      setCursor(null);
    }

    const before = pendingBeforeRef.current ?? readFrame(cluster);
    pendingBeforeRef.current = null;
    const applied: FeedEntry[] = [];
    const record = (actor: Actor, decision: AttackerDecision) => {
      if (isWait(decision)) return;
      const result = applyAction(cluster, decision);
      const outcome = describeOutcome(decision, result);
      feedIdRef.current += 1;
      applied.push({
        id: feedIdRef.current,
        tick: before.tick,
        actor,
        tool: outcome.tool,
        effect: outcome.effect,
        ok: outcome.ok,
      });
    };

    const replay = replayRef.current;
    if (replay) {
      for (;;) {
        const event = replay.events[replayIndexRef.current];
        if (!event) {
          // The replay has run out of recorded events.
          setPlaying(false);
          return;
        }
        replayIndexRef.current += 1;
        if (event.kind === 'tick') break;
        record(event.actor, event.decision);
      }
    } else {
      const attackerDecision: AttackerDecision =
        attackerRef.current?.decide(getState(cluster)) ?? { type: 'wait' };
      const defenderDecision: AttackerDecision = defenderOn ? defend(cluster) : { type: 'wait' };
      if (!isWait(attackerDecision)) {
        record('attacker', attackerDecision);
        recordRef.current.events.push({
          kind: 'action',
          actor: 'attacker',
          decision: attackerDecision,
        });
      }
      if (!isWait(defenderDecision)) {
        record('defender', defenderDecision);
        recordRef.current.events.push({
          kind: 'action',
          actor: 'defender',
          decision: defenderDecision,
        });
      }
      recordRef.current.events.push({ kind: 'tick' });
    }

    cluster.step();

    const after = readFrame(cluster);
    pushFeed(applied);
    const attacksThisTick = applied.length + pendingHumanActionsRef.current;
    pendingHumanActionsRef.current = 0;
    pushHistory({
      tick: after.tick,
      frame: after,
      markers: markersFor(before, after, attacksThisTick),
    });

    setScore((previous) => scoreOf(cluster, previous));
    setFrame(after);
    setDropRateState(cluster.dropRate);
    // An attacker or a replay can heal the cluster; clear the UI's view of it.
    if (cluster.blockedLinks().length === 0) setGroupA([]);
  }, [defenderOn, pushFeed, pushHistory, setCursor]);

  /** Single entry point for every human action the UI takes. */
  const act = useCallback(
    (action: ChaosAction): ChaosResult | null => {
      const cluster = clusterRef.current;
      if (!cluster) return null;
      // Acting on a scrubbed-back view would change a cluster the user is not
      // looking at, so the console refuses until the view is back at the live end.
      if (mode !== 'human' || replayRef.current || cursorRef.current !== null) return null;

      if (pendingBeforeRef.current === null) pendingBeforeRef.current = readFrame(cluster);
      const result = applyAction(cluster, action);
      const outcome = describeOutcome(action, result);
      feedIdRef.current += 1;
      // A refused action changed nothing, so it is not an attack on the timeline.
      if (result.ok) pendingHumanActionsRef.current += 1;
      pushFeed([
        {
          id: feedIdRef.current,
          tick: cluster.tick,
          actor: 'human',
          tool: outcome.tool,
          effect: outcome.effect,
          ok: outcome.ok,
        },
      ]);

      if (result.ok) {
        recordRef.current.events.push({ kind: 'action', actor: 'human', decision: action });
      }
      if (result.ok && result.type === 'partition') {
        setGroupA([...(result.groups[0] ?? [])]);
      }
      if (result.ok && result.type === 'heal') setGroupA([]);
      if (result.ok && result.type === 'set_drop_rate') setDropRateState(result.dropRate);

      setLastResult(result);
      setFrame(readFrame(cluster));
      return result;
    },
    [mode, pushFeed],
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
    setLastRun({ ...record, events: [...record.events], score: { ...record.score } });
  }, []);

  /** Rebuilds the cluster from the last run's seed and replays its decisions. */
  const replayLastRun = useCallback(() => {
    const record = lastRun ?? recordRef.current;
    if (record.events.length === 0) return;
    build(record.seed, record.mode, { ...record, events: [...record.events] });
  }, [build, lastRun]);

  /** Jumps the view to a recorded tick. Pausing keeps the view still. */
  const scrubTo = useCallback(
    (index: number) => {
      if (historyRef.current.length === 0) return;
      const clamped = Math.min(Math.max(index, 0), historyRef.current.length - 1);
      setPlaying(false);
      setCursor(clamped);
    },
    [setCursor],
  );

  /** Returns the view to the live end of the run. */
  const resumeLive = useCallback(() => setCursor(null), [setCursor]);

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

  const viewedFrame =
    cursor === null ? frame : (history[cursor]?.frame ?? frame);

  /**
   * Which node led which term, read off the recorded frames up to the viewed
   * tick. The incident card uses it to name the other side of a
   * leaderCompleteness violation, which the checker's own message leaves as a
   * term number.
   */
  const leaderByTerm = new Map<number, NodeId>();
  const upTo = cursor === null ? history.length : cursor + 1;
  for (const entry of history.slice(0, upTo)) {
    for (const node of entry.frame.nodes) {
      if (node.role === 'leader' && !leaderByTerm.has(node.currentTerm)) {
        leaderByTerm.set(node.currentTerm, node.id);
      }
    }
  }

  return {
    frame: viewedFrame,
    liveFrame: frame,
    playing,
    setPlaying,
    ticksPerSecond,
    setTicksPerSecond,
    step,
    reset,
    act,
    mode,
    setMode,
    defenderOn,
    setDefenderOn,
    seed,
    score,
    lastRun,
    finishRun,
    replayLastRun,
    replaying,
    groupA,
    dropRate,
    lastResult,
    history,
    feed,
    cursor,
    scrubTo,
    resumeLive,
    leaderByTerm,
  };
}
