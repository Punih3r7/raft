/**
 * Shared engine types.
 *
 * Election-only scope: the log is carried and compared but not replicated,
 * so commitIndex and lastApplied stay at 0 until the replication phase.
 */

/** Fixed 5-node cluster. A closed union keeps out-of-range nodes out of the engine. */
export type NodeId = 0 | 1 | 2 | 3 | 4;

export type Role = 'follower' | 'candidate' | 'leader';

/** Monotonically increasing election term. */
export type Term = number;

export interface Command {
  kind: 'noop' | 'set';
  key?: string;
  value?: number;
}

export interface LogEntry {
  term: Term;
  /** 1-based position in the log; index 0 is the implicit empty sentinel. */
  index: number;
  command: Command;
}

interface MessageBase {
  from: NodeId;
  to: NodeId;
  term: Term;
}

export interface RequestVote extends MessageBase {
  type: 'requestVote';
  lastLogIndex: number;
  lastLogTerm: Term;
}

export interface RequestVoteReply extends MessageBase {
  type: 'requestVoteReply';
  voteGranted: boolean;
}

export interface AppendEntries extends MessageBase {
  type: 'appendEntries';
  prevLogIndex: number;
  prevLogTerm: Term;
  entries: LogEntry[];
  leaderCommit: number;
}

export interface AppendEntriesReply extends MessageBase {
  type: 'appendEntriesReply';
  success: boolean;
  /** Highest index the responder believes matches the leader. */
  matchIndex: number;
}

export type Message = RequestVote | RequestVoteReply | AppendEntries | AppendEntriesReply;

export interface NodeState {
  id: NodeId;
  role: Role;
  currentTerm: Term;
  votedFor: NodeId | null;
  log: LogEntry[];
  commitIndex: number;
  lastApplied: number;
  /** Leader only: next log index to send to each peer. */
  nextIndex: Record<NodeId, number>;
  /** Leader only: highest index known to be replicated on each peer. */
  matchIndex: Record<NodeId, number>;
  /** Absolute tick at which this node starts an election. */
  electionDeadline: number;
  /** Candidate only: node ids that granted a vote in the current term. */
  votesGranted: NodeId[];
  /** Leader only: absolute tick of the next heartbeat broadcast. */
  nextHeartbeatAt: number;
}
