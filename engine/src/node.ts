/**
 * Raft node state machine — leader election and log replication.
 *
 * `stepNode` is a pure function: it takes a node's current state plus the
 * current tick, the incoming messages and the RNG, and returns the next state
 * and the messages to send. It never mutates its input and never reads wall
 * time, so replaying the same inputs always produces the same outputs.
 */

import { DEFAULT_CONFIG, quorumOf, type EngineConfig } from './config';
import { nextInt, type RngState } from './rng';
import type {
  AppendEntries,
  AppendEntriesReply,
  LogEntry,
  Command,
  Message,
  NodeId,
  NodeState,
  RequestVote,
  RequestVoteReply,
  Term,
} from './types';

export interface StepInput {
  tick: number;
  messages: readonly Message[];
  rng: RngState;
  config?: EngineConfig;
}

export interface StepResult {
  node: NodeState;
  messages: Message[];
}

/** Every node id except `id`, in ascending order for deterministic iteration. */
export function peers(id: NodeId, config: EngineConfig = DEFAULT_CONFIG): NodeId[] {
  const result: NodeId[] = [];
  for (let candidate = 0; candidate < config.clusterSize; candidate += 1) {
    if (candidate !== id) result.push(candidate as NodeId);
  }
  return result;
}

function lastLogIndex(log: readonly LogEntry[]): number {
  return log.length;
}

function lastLogTerm(log: readonly LogEntry[]): Term {
  return log.length === 0 ? 0 : (log[log.length - 1] as LogEntry).term;
}

/**
 * Raft's log up-to-date rule: a candidate is at least as up to date as the
 * voter when its last log term is higher, or equal with a log at least as long.
 */
function isLogUpToDate(node: NodeState, lastIndex: number, lastTerm: Term): boolean {
  const myTerm = lastLogTerm(node.log);
  if (lastTerm !== myTerm) return lastTerm > myTerm;
  return lastIndex >= lastLogIndex(node.log);
}

/** Term of the entry at a 1-based index, or 0 when the index is out of range. */
function termAt(log: readonly LogEntry[], index: number): Term {
  if (index <= 0) return 0;
  const found = log[index - 1];
  return found ? found.term : 0;
}

function randomDeadline(rng: RngState, tick: number, config: EngineConfig): number {
  return tick + nextInt(rng, config.minElectionTicks, config.maxElectionTicks);
}

/** Creates a follower in term 0 with a randomized first election deadline. */
export function createNode(id: NodeId, rng: RngState, config: EngineConfig = DEFAULT_CONFIG): NodeState {
  return {
    id,
    role: 'follower',
    currentTerm: 0,
    votedFor: null,
    log: [],
    commitIndex: 0,
    lastApplied: 0,
    nextIndex: { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1 },
    matchIndex: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 },
    electionDeadline: randomDeadline(rng, 0, config),
    votesGranted: [],
    nextHeartbeatAt: 0,
  };
}

function becomesFollower(node: NodeState, term: Term, rng: RngState, tick: number, config: EngineConfig): void {
  node.role = 'follower';
  node.currentTerm = term;
  node.votedFor = null;
  node.votesGranted = [];
  node.electionDeadline = randomDeadline(rng, tick, config);
}

/** Adopts a higher term, reverting to follower. Returns true when the term moved. */
function maybeAdoptTerm(
  node: NodeState,
  term: Term,
  rng: RngState,
  tick: number,
  config: EngineConfig,
): boolean {
  if (term <= node.currentTerm) return false;
  becomesFollower(node, term, rng, tick, config);
  return true;
}

function handleRequestVote(
  node: NodeState,
  message: RequestVote,
  rng: RngState,
  tick: number,
  config: EngineConfig,
  out: Message[],
): void {
  if (message.term < node.currentTerm) {
    out.push({
      type: 'requestVoteReply',
      from: node.id,
      to: message.from,
      term: node.currentTerm,
      voteGranted: false,
    } satisfies RequestVoteReply);
    return;
  }

  maybeAdoptTerm(node, message.term, rng, tick, config);

  const canVote = node.votedFor === null || node.votedFor === message.from;
  // PLANTED BUG 1: skip the log up-to-date comparison.
  const upToDate =
    config.bugs?.skipLogUpToDateCheck === true ||
    isLogUpToDate(node, message.lastLogIndex, message.lastLogTerm);
  const granted = canVote && upToDate;

  if (granted) {
    node.votedFor = message.from;
    node.electionDeadline = randomDeadline(rng, tick, config);
  }

  out.push({
    type: 'requestVoteReply',
    from: node.id,
    to: message.from,
    term: node.currentTerm,
    voteGranted: granted,
  } satisfies RequestVoteReply);
}

function handleRequestVoteReply(
  node: NodeState,
  message: RequestVoteReply,
  rng: RngState,
  tick: number,
  config: EngineConfig,
): void {
  if (maybeAdoptTerm(node, message.term, rng, tick, config)) return;

  if (node.role !== 'candidate' || message.term !== node.currentTerm) return;
  if (!message.voteGranted) return;
  if (node.votesGranted.includes(message.from)) return;

  node.votesGranted.push(message.from);
}

/**
 * AppendEntries for one peer, carrying every entry from that peer's nextIndex
 * to the end of the leader log. With an empty log this is a heartbeat.
 */
function heartbeatTo(node: NodeState, peer: NodeId): AppendEntries {
  const next = Math.min(node.nextIndex[peer] ?? 1, lastLogIndex(node.log) + 1);
  const prevLogIndex = next - 1;
  return {
    type: 'appendEntries',
    from: node.id,
    to: peer,
    term: node.currentTerm,
    prevLogIndex,
    prevLogTerm: termAt(node.log, prevLogIndex),
    entries: node.log.slice(prevLogIndex),
    leaderCommit: node.commitIndex,
  };
}

function sendHeartbeats(node: NodeState, config: EngineConfig, out: Message[]): void {
  for (const peer of peers(node.id, config)) out.push(heartbeatTo(node, peer));
}

function handleAppendEntries(
  node: NodeState,
  message: AppendEntries,
  rng: RngState,
  tick: number,
  config: EngineConfig,
  out: Message[],
): void {
  if (message.term < node.currentTerm) {
    out.push({
      type: 'appendEntriesReply',
      from: node.id,
      to: message.from,
      term: node.currentTerm,
      success: false,
      matchIndex: lastLogIndex(node.log),
    } satisfies AppendEntriesReply);
    return;
  }

  // A message from a current or newer leader means this node is not the leader.
  if (node.role !== 'follower' || message.term > node.currentTerm) {
    becomesFollower(node, message.term, rng, tick, config);
  } else {
    node.electionDeadline = randomDeadline(rng, tick, config);
  }

  // Consistency check: the follower must already hold an entry with
  // prevLogTerm at prevLogIndex.
  const prevMatches =
    message.prevLogIndex <= lastLogIndex(node.log) &&
    termAt(node.log, message.prevLogIndex) === message.prevLogTerm;

  if (!prevMatches) {
    // Point the leader just past the last index that could still match.
    out.push({
      type: 'appendEntriesReply',
      from: node.id,
      to: message.from,
      term: node.currentTerm,
      success: false,
      matchIndex: Math.min(lastLogIndex(node.log), message.prevLogIndex - 1),
    } satisfies AppendEntriesReply);
    return;
  }

  // Drop the first conflicting entry and everything after it, then append.
  // A retransmitted identical batch matches throughout and changes nothing.
  for (const incoming of message.entries) {
    const existing = node.log[incoming.index - 1];
    if (existing && existing.term !== incoming.term) {
      node.log.length = incoming.index - 1;
      break;
    }
  }
  for (const incoming of message.entries) {
    if (node.log.length < incoming.index) node.log.push(incoming);
  }

  const lastNewIndex = message.prevLogIndex + message.entries.length;
  if (message.leaderCommit > node.commitIndex) {
    node.commitIndex = Math.min(message.leaderCommit, lastNewIndex);
  }

  out.push({
    type: 'appendEntriesReply',
    from: node.id,
    to: message.from,
    term: node.currentTerm,
    success: true,
    matchIndex: lastNewIndex,
  } satisfies AppendEntriesReply);
}

function handleAppendEntriesReply(
  node: NodeState,
  message: AppendEntriesReply,
  rng: RngState,
  tick: number,
  config: EngineConfig,
): void {
  if (message.term < node.currentTerm) return;
  if (maybeAdoptTerm(node, message.term, rng, tick, config)) return;
  if (node.role !== 'leader') return;

  if (message.success) {
    if (message.matchIndex > node.matchIndex[message.from]) {
      node.matchIndex[message.from] = message.matchIndex;
    }
    node.nextIndex[message.from] = Math.max(node.matchIndex[message.from] + 1, 1);
    return;
  }

  // Conflict: jump back to just after the last index the follower trusts.
  const backoff = Math.min(node.nextIndex[message.from] - 1, message.matchIndex + 1);
  node.nextIndex[message.from] = Math.max(backoff, 1);
}

/**
 * Advances the leader commit index to the highest N such that a majority holds
 * entries up to N and log[N] belongs to the current term. Older-term entries
 * are never committed directly (Raft figure 8).
 */
function maybeAdvanceCommit(node: NodeState, config: EngineConfig): void {
  const matches: number[] = [lastLogIndex(node.log)];
  for (const peer of peers(node.id, config)) matches.push(node.matchIndex[peer]);
  matches.sort((a, b) => b - a);

  const quorumMatch = matches[quorumOf(config) - 1] ?? 0;
  for (let index = quorumMatch; index > node.commitIndex; index -= 1) {
    // PLANTED BUG 2: commit by replica count, ignoring the entry's term.
    if (config.bugs?.commitOldTermEntries === true || termAt(node.log, index) === node.currentTerm) {
      node.commitIndex = index;
      return;
    }
  }
}

function startElection(node: NodeState, rng: RngState, tick: number, config: EngineConfig, out: Message[]): void {
  node.role = 'candidate';
  node.currentTerm += 1;
  node.votedFor = node.id;
  node.votesGranted = [node.id];
  node.electionDeadline = randomDeadline(rng, tick, config);

  for (const peer of peers(node.id, config)) {
    out.push({
      type: 'requestVote',
      from: node.id,
      to: peer,
      term: node.currentTerm,
      lastLogIndex: lastLogIndex(node.log),
      lastLogTerm: lastLogTerm(node.log),
    } satisfies RequestVote);
  }
}

function becomeLeader(node: NodeState, tick: number, config: EngineConfig, out: Message[]): void {
  node.role = 'leader';
  node.votesGranted = [];
  const next = lastLogIndex(node.log) + 1;
  for (const peer of peers(node.id, config)) {
    node.nextIndex[peer] = next;
    node.matchIndex[peer] = 0;
  }
  node.nextHeartbeatAt = tick + config.heartbeatTicks;
  sendHeartbeats(node, config, out);
}

/**
 * Advances a node by one step.
 *
 * Messages are processed in arrival order, then the tick-driven rules run:
 * a leader emits heartbeats on its interval, a follower or candidate starts an
 * election once its deadline is due.
 */
export function stepNode(previous: NodeState, input: StepInput): StepResult {
  const config = input.config ?? DEFAULT_CONFIG;
  const { tick, rng } = input;
  const node: NodeState = structuredClone(previous);
  const out: Message[] = [];

  for (const message of input.messages) {
    if (message.to !== node.id) continue;

    switch (message.type) {
      case 'requestVote':
        handleRequestVote(node, message, rng, tick, config, out);
        break;
      case 'requestVoteReply':
        handleRequestVoteReply(node, message, rng, tick, config);
        break;
      case 'appendEntries':
        handleAppendEntries(node, message, rng, tick, config, out);
        break;
      case 'appendEntriesReply':
        handleAppendEntriesReply(node, message, rng, tick, config);
        break;
    }
  }

  if (node.role === 'leader') maybeAdvanceCommit(node, config);

  if (node.role === 'candidate' && node.votesGranted.length >= quorumOf(config)) {
    becomeLeader(node, tick, config, out);
  } else if (node.role === 'leader') {
    if (tick >= node.nextHeartbeatAt) {
      sendHeartbeats(node, config, out);
      node.nextHeartbeatAt = tick + config.heartbeatTicks;
    }
  } else if (tick >= node.electionDeadline) {
    startElection(node, rng, tick, config, out);
  }

  return { node, messages: out };
}

/**
 * Appends a client command to the leader log, stamped with the current term
 * and the next index. Returns a new state; the input is not mutated.
 */
export function appendCommand(node: NodeState, command: Command): NodeState {
  if (node.role !== 'leader') {
    throw new Error(`cannot append a command: node ${node.id} is a ${node.role}`);
  }
  const next: NodeState = structuredClone(node);
  next.log.push({
    term: next.currentTerm,
    index: lastLogIndex(next.log) + 1,
    command,
  });
  return next;
}
