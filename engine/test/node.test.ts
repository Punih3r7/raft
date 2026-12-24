import { describe, expect, it } from 'vitest';
import { createRng } from '../src/rng';
import { DEFAULT_CONFIG } from '../src/config';
import { createNode, peers, stepNode } from '../src/node';
import type { AppendEntries, AppendEntriesReply, Message, NodeId, NodeState, RequestVote, RequestVoteReply } from '../src/types';

const OTHERS: readonly NodeId[] = [1, 2, 3, 4];

function nodeAt(id: NodeId = 0, seed = 1): { node: NodeState; rng: ReturnType<typeof createRng> } {
  const rng = createRng(seed);
  return { node: createNode(id, rng), rng };
}

function run(
  start: NodeState,
  rng: ReturnType<typeof createRng>,
  steps: Array<{ tick: number; messages?: readonly Message[] }>,
): { node: NodeState; messages: Message[] } {
  let node = start;
  const all: Message[] = [];
  for (const step of steps) {
    const result = stepNode(node, { tick: step.tick, messages: step.messages ?? [], rng });
    node = result.node;
    all.push(...result.messages);
  }
  return { node, messages: all };
}

function requestVote(overrides: Partial<RequestVote> = {}): RequestVote {
  return {
    type: 'requestVote',
    from: 2,
    to: 0,
    term: 1,
    lastLogIndex: 0,
    lastLogTerm: 0,
    ...overrides,
  };
}

function voteReply(overrides: Partial<RequestVoteReply> = {}): RequestVoteReply {
  return {
    type: 'requestVoteReply',
    from: 2,
    to: 0,
    term: 1,
    voteGranted: true,
    ...overrides,
  };
}

function heartbeat(overrides: Partial<AppendEntries> = {}): AppendEntries {
  return {
    type: 'appendEntries',
    from: 1,
    to: 0,
    term: 1,
    prevLogIndex: 0,
    prevLogTerm: 0,
    entries: [],
    leaderCommit: 0,
    ...overrides,
  };
}

function isRequestVote(message: Message): message is RequestVote {
  return message.type === 'requestVote';
}

function isVoteReply(message: Message): message is RequestVoteReply {
  return message.type === 'requestVoteReply';
}

function isAppendEntries(message: Message): message is AppendEntries {
  return message.type === 'appendEntries';
}

function isAppendEntriesReply(message: Message): message is AppendEntriesReply {
  return message.type === 'appendEntriesReply';
}

describe('createNode', () => {
  it('starts as a follower in term 0 with an empty log', () => {
    const { node } = nodeAt(0);

    expect(node.id).toBe(0);
    expect(node.role).toBe('follower');
    expect(node.currentTerm).toBe(0);
    expect(node.votedFor).toBeNull();
    expect(node.log).toEqual([]);
    expect(node.commitIndex).toBe(0);
    expect(node.votesGranted).toEqual([]);
  });

  it('schedules a randomized election deadline inside the configured range', () => {
    const deadlines = new Set<number>();
    for (let seed = 1; seed <= 50; seed += 1) {
      const { node } = nodeAt(0, seed);
      expect(node.electionDeadline).toBeGreaterThanOrEqual(DEFAULT_CONFIG.minElectionTicks);
      expect(node.electionDeadline).toBeLessThanOrEqual(DEFAULT_CONFIG.maxElectionTicks);
      deadlines.add(node.electionDeadline);
    }

    // Jitter must actually vary, otherwise elections collide and never resolve.
    expect(deadlines.size).toBeGreaterThan(1);
  });

  it('gives the same initial deadline for the same seed', () => {
    expect(nodeAt(0, 9).node.electionDeadline).toBe(nodeAt(0, 9).node.electionDeadline);
  });

  it('does not mutate the input state', () => {
    const { node, rng } = nodeAt(0);
    const before = structuredClone(node);

    stepNode(node, { tick: 1, messages: [], rng });

    expect(node).toEqual(before);
  });
});

describe('election timeout', () => {
  it('does not start an election before the deadline', () => {
    const { node, rng } = nodeAt(0);
    const { node: after, messages } = stepNode(node, {
      tick: node.electionDeadline - 1,
      messages: [],
      rng,
    });

    expect(after.role).toBe('follower');
    expect(after.currentTerm).toBe(0);
    expect(messages).toEqual([]);
  });

  it('becomes a candidate on the deadline tick, votes for itself and asks every peer', () => {
    const { node, rng } = nodeAt(0);
    const { node: after, messages } = stepNode(node, {
      tick: node.electionDeadline,
      messages: [],
      rng,
    });

    expect(after.role).toBe('candidate');
    expect(after.currentTerm).toBe(1);
    expect(after.votedFor).toBe(0);
    expect(after.votesGranted).toEqual([0]);

    expect(messages).toHaveLength(4);
    expect(messages.map((message) => message.to).sort()).toEqual([...OTHERS]);
    for (const message of messages) {
      expect(isRequestVote(message)).toBe(true);
      expect(message.from).toBe(0);
      expect(message.term).toBe(1);
    }
  });

  it('draws a fresh randomized deadline for each election', () => {
    const { node, rng } = nodeAt(0);
    const first = stepNode(node, { tick: node.electionDeadline, messages: [], rng });
    const second = stepNode(first.node, { tick: first.node.electionDeadline, messages: [], rng });

    expect(second.node.currentTerm).toBe(2);
    expect(second.node.electionDeadline).toBeGreaterThan(first.node.electionDeadline);
    expect(second.node.electionDeadline).toBeLessThanOrEqual(
      first.node.electionDeadline + DEFAULT_CONFIG.maxElectionTicks,
    );
  });

  it('is a pure function of tick, messages and rng state', () => {
    const a = nodeAt(0, 5);
    const b = nodeAt(0, 5);
    const steps = [
      { tick: a.node.electionDeadline, messages: [] as Message[] },
      { tick: a.node.electionDeadline + 1, messages: [voteReply({ term: 1 })] },
    ];

    const first = run(a.node, a.rng, steps);
    const second = run(b.node, b.rng, steps);

    expect(first.node).toEqual(second.node);
    expect(first.messages).toEqual(second.messages);
  });
});

describe('RequestVote handling', () => {
  it('grants a vote to a candidate with an up-to-date log', () => {
    const { node, rng } = nodeAt(0);
    const { node: after, messages } = stepNode(node, { tick: 1, messages: [requestVote()], rng });

    expect(after.votedFor).toBe(2);
    expect(after.currentTerm).toBe(1);

    const reply = messages[0];
    expect(reply).toBeDefined();
    expect(isVoteReply(reply!)).toBe(true);
    expect(reply!.to).toBe(2);
    expect(reply!.term).toBe(1);
    expect((reply as RequestVoteReply).voteGranted).toBe(true);
  });

  it('grants a vote only once per term', () => {
    const { node, rng } = nodeAt(0);
    const first = stepNode(node, { tick: 1, messages: [requestVote()], rng });
    const second = stepNode(first.node, {
      tick: 2,
      messages: [requestVote({ from: 3 })],
      rng,
    });

    expect(second.node.votedFor).toBe(2);
    expect((second.messages[0] as RequestVoteReply).voteGranted).toBe(false);
  });

  it('re-grants a vote to the same candidate in the same term', () => {
    const { node, rng } = nodeAt(0);
    const first = stepNode(node, { tick: 1, messages: [requestVote()], rng });
    const second = stepNode(first.node, { tick: 2, messages: [requestVote()], rng });

    expect((second.messages[0] as RequestVoteReply).voteGranted).toBe(true);
    expect(second.node.votedFor).toBe(2);
  });

  it('votes again for a different candidate in a new term', () => {
    const { node, rng } = nodeAt(0);
    const first = stepNode(node, { tick: 1, messages: [requestVote()], rng });
    const second = stepNode(first.node, {
      tick: 2,
      messages: [requestVote({ from: 3, term: 2 })],
      rng,
    });

    expect(second.node.currentTerm).toBe(2);
    expect(second.node.votedFor).toBe(3);
    expect((second.messages[0] as RequestVoteReply).voteGranted).toBe(true);
  });

  it('denies a vote to a candidate with a stale log term', () => {
    const { node, rng } = nodeAt(0);
    node.log.push({ term: 3, index: 1, command: { kind: 'noop' } });

    const { node: after, messages } = stepNode(node, {
      tick: 1,
      messages: [requestVote({ lastLogIndex: 5, lastLogTerm: 2 })],
      rng,
    });

    expect(after.votedFor).toBeNull();
    expect((messages[0] as RequestVoteReply).voteGranted).toBe(false);
  });

  it('denies a vote to a candidate with a shorter log in the same term', () => {
    const { node, rng } = nodeAt(0);
    node.log.push({ term: 2, index: 1, command: { kind: 'noop' } });
    node.log.push({ term: 2, index: 2, command: { kind: 'noop' } });

    const { messages } = stepNode(node, {
      tick: 1,
      messages: [requestVote({ lastLogIndex: 1, lastLogTerm: 2 })],
      rng,
    });

    expect((messages[0] as RequestVoteReply).voteGranted).toBe(false);
  });

  it('grants a vote to a candidate with a longer log in the same term', () => {
    const { node, rng } = nodeAt(0);
    node.log.push({ term: 2, index: 1, command: { kind: 'noop' } });

    const { messages } = stepNode(node, {
      tick: 1,
      messages: [requestVote({ lastLogIndex: 3, lastLogTerm: 2 })],
      rng,
    });

    expect((messages[0] as RequestVoteReply).voteGranted).toBe(true);
  });

  it('rejects a vote request from a stale term without changing state', () => {
    const { node, rng } = nodeAt(0);
    const advanced = stepNode(node, { tick: 1, messages: [requestVote({ term: 4 })], rng });
    const before = structuredClone(advanced.node);

    const { node: after, messages } = stepNode(advanced.node, {
      tick: 2,
      messages: [requestVote({ from: 3, term: 2 })],
      rng,
    });

    expect(after.currentTerm).toBe(4);
    // The vote cast in term 4 stands; a stale request must not disturb it.
    expect(after.votedFor).toBe(before.votedFor);
    expect(after.electionDeadline).toBe(before.electionDeadline);
    const reply = messages[0] as RequestVoteReply;
    expect(reply.voteGranted).toBe(false);
    expect(reply.term).toBe(4);
  });

  it('adopts a higher term and resets its timer when the request is denied', () => {
    const { node, rng } = nodeAt(0);
    node.log.push({ term: 3, index: 1, command: { kind: 'noop' } });

    const { node: after } = stepNode(node, {
      tick: 1,
      messages: [requestVote({ lastLogIndex: 0, lastLogTerm: 0, term: 1 })],
      rng,
    });

    expect(after.currentTerm).toBe(1);
    expect(after.votedFor).toBeNull();
    expect(after.electionDeadline).toBeGreaterThan(1);
    expect(after.electionDeadline).toBeLessThanOrEqual(1 + DEFAULT_CONFIG.maxElectionTicks);
  });

  it('resets the election timer when it grants a vote', () => {
    const { node, rng } = nodeAt(0);
    const { node: after } = stepNode(node, { tick: 1, messages: [requestVote()], rng });

    expect(after.electionDeadline).toBeGreaterThan(1);
    expect(after.electionDeadline).toBeLessThanOrEqual(1 + DEFAULT_CONFIG.maxElectionTicks);
  });

  it('does not reset the election timer when it denies a same-term vote', () => {
    const { node, rng } = nodeAt(0);
    node.log.push({ term: 3, index: 1, command: { kind: 'noop' } });

    // Enter term 1 first, so the second request is denied without a term change.
    const inTerm = stepNode(node, { tick: 1, messages: [requestVote({ term: 1 })], rng });
    const deadline = inTerm.node.electionDeadline;

    const { node: after, messages } = stepNode(inTerm.node, {
      tick: 2,
      messages: [requestVote({ from: 3, term: 1, lastLogIndex: 0, lastLogTerm: 0 })],
      rng,
    });

    expect((messages[0] as RequestVoteReply).voteGranted).toBe(false);
    expect(after.electionDeadline).toBe(deadline);
  });

  it('ignores messages addressed to another node', () => {
    const { node, rng } = nodeAt(0);
    const { node: after, messages } = stepNode(node, {
      tick: 1,
      messages: [requestVote({ to: 1 })],
      rng,
    });

    expect(messages).toEqual([]);
    expect(after.votedFor).toBeNull();
  });
});

describe('winning an election', () => {
  function candidate(seed = 1): { node: NodeState; rng: ReturnType<typeof createRng> } {
    const start = nodeAt(0, seed);
    const result = stepNode(start.node, {
      tick: start.node.electionDeadline,
      messages: [],
      rng: start.rng,
    });
    return { node: result.node, rng: start.rng };
  }

  it('stays a candidate with fewer than a quorum of votes', () => {
    const { node, rng } = candidate();
    const { node: after } = stepNode(node, {
      tick: node.electionDeadline - 1,
      messages: [voteReply({ from: 1, term: 1 })],
      rng,
    });

    expect(after.role).toBe('candidate');
    expect(after.votesGranted).toEqual([0, 1]);
  });

  it('becomes leader once a quorum of peers grants its vote', () => {
    const { node, rng } = candidate();
    const { node: after, messages } = stepNode(node, {
      tick: node.electionDeadline - 1,
      messages: [
        voteReply({ from: 1, term: 1 }),
        voteReply({ from: 2, term: 1 }),
      ],
      rng,
    });

    expect(after.role).toBe('leader');
    expect(after.currentTerm).toBe(1);

    const heartbeats = messages.filter(isAppendEntries);
    expect(heartbeats).toHaveLength(4);
    expect(heartbeats.map((message) => message.to).sort()).toEqual([...OTHERS]);
    for (const message of heartbeats) {
      expect(message.term).toBe(1);
      expect(message.entries).toEqual([]);
      expect(message.prevLogIndex).toBe(0);
      expect(message.prevLogTerm).toBe(0);
    }
  });

  it('does not count the same peer twice', () => {
    const { node, rng } = candidate();
    const { node: after } = stepNode(node, {
      tick: node.electionDeadline - 1,
      messages: [
        voteReply({ from: 1, term: 1 }),
        voteReply({ from: 1, term: 1 }),
      ],
      rng,
    });

    expect(after.role).toBe('candidate');
    expect(after.votesGranted).toEqual([0, 1]);
  });

  it('ignores denied votes and stale-term replies', () => {
    const { node, rng } = candidate();
    const { node: after } = stepNode(node, {
      tick: node.electionDeadline - 1,
      messages: [
        voteReply({ from: 1, term: 1, voteGranted: false }),
        voteReply({ from: 2, term: 1, voteGranted: false }),
      ],
      rng,
    });

    expect(after.role).toBe('candidate');
    expect(after.votesGranted).toEqual([0]);
  });

  it('steps down when a reply carries a higher term', () => {
    const { node, rng } = candidate();
    const { node: after } = stepNode(node, {
      tick: node.electionDeadline - 1,
      messages: [voteReply({ from: 1, term: 5 })],
      rng,
    });

    expect(after.role).toBe('follower');
    expect(after.currentTerm).toBe(5);
    expect(after.votedFor).toBeNull();
    expect(after.votesGranted).toEqual([]);
  });

  it('initializes nextIndex and matchIndex on becoming leader', () => {
    const { node, rng } = candidate();
    const { node: after } = stepNode(node, {
      tick: node.electionDeadline - 1,
      messages: [
        voteReply({ from: 1, term: 1 }),
        voteReply({ from: 2, term: 1 }),
      ],
      rng,
    });

    for (const peer of peers(0)) {
      expect(after.nextIndex[peer]).toBe(1);
      expect(after.matchIndex[peer]).toBe(0);
    }
  });
});

describe('heartbeats', () => {
  function leader(seed = 1): { node: NodeState; rng: ReturnType<typeof createRng> } {
    const start = nodeAt(0, seed);
    const election = stepNode(start.node, {
      tick: start.node.electionDeadline,
      messages: [],
      rng: start.rng,
    });
    const won = stepNode(election.node, {
      tick: election.node.electionDeadline - 1,
      messages: [voteReply({ from: 1, term: 1 }), voteReply({ from: 2, term: 1 })],
      rng: start.rng,
    });
    return { node: won.node, rng: start.rng };
  }

  it('sends heartbeats on the heartbeat interval and not before', () => {
    const { node, rng } = leader();
    const tick = node.nextHeartbeatAt - 1;

    const before = stepNode(node, { tick, messages: [], rng });
    expect(before.messages).toEqual([]);

    const onTime = stepNode(before.node, {
      tick: node.nextHeartbeatAt,
      messages: [],
      rng,
    });
    const heartbeats = onTime.messages.filter(isAppendEntries);
    expect(heartbeats).toHaveLength(4);
    expect(heartbeats.map((message) => message.to).sort()).toEqual([...OTHERS]);
  });

  it('never times out while it is leader', () => {
    const { node, rng } = leader();
    const { node: after } = stepNode(node, { tick: node.electionDeadline + 1000, messages: [], rng });

    expect(after.role).toBe('leader');
    expect(after.currentTerm).toBe(1);
  });

  it('makes a follower accept a heartbeat from a current leader and reset its timer', () => {
    const { node, rng } = nodeAt(0);
    const { node: after, messages } = stepNode(node, { tick: 1, messages: [heartbeat()], rng });

    expect(after.role).toBe('follower');
    expect(after.currentTerm).toBe(1);
    expect(after.electionDeadline).toBeGreaterThan(1);

    const reply = messages[0];
    expect(isAppendEntriesReply(reply!)).toBe(true);
    expect((reply as AppendEntriesReply).success).toBe(true);
    expect(reply!.to).toBe(1);
  });

  it('rejects a heartbeat from a stale term', () => {
    const { node, rng } = nodeAt(0);
    const advanced = stepNode(node, { tick: 1, messages: [heartbeat({ term: 4 })], rng });

    const { node: after, messages } = stepNode(advanced.node, {
      tick: 2,
      messages: [heartbeat({ term: 2 })],
      rng,
    });

    expect(after.currentTerm).toBe(4);
    const reply = messages[0] as AppendEntriesReply;
    expect(reply.success).toBe(false);
    expect(reply.term).toBe(4);
  });

  it('rejects a heartbeat whose previous log entry does not match', () => {
    const { node, rng } = nodeAt(0);
    const { messages } = stepNode(node, {
      tick: 1,
      messages: [heartbeat({ prevLogIndex: 3, prevLogTerm: 2 })],
      rng,
    });

    const reply = messages[0] as AppendEntriesReply;
    expect(reply.success).toBe(false);
    expect(reply.matchIndex).toBe(0);
  });

  it('makes a candidate step down on a heartbeat from a current leader', () => {
    const start = nodeAt(0);
    const election = stepNode(start.node, {
      tick: start.node.electionDeadline,
      messages: [],
      rng: start.rng,
    });

    const { node: after } = stepNode(election.node, {
      tick: election.node.electionDeadline - 1,
      messages: [heartbeat({ term: 1 })],
      rng: start.rng,
    });

    expect(after.role).toBe('follower');
    expect(after.votedFor).toBeNull();
    expect(after.votesGranted).toEqual([]);
  });

  it('makes a leader step down on a heartbeat from a higher term', () => {
    const { node, rng } = leader();
    const { node: after } = stepNode(node, { tick: 100, messages: [heartbeat({ term: 9 })], rng });

    expect(after.role).toBe('follower');
    expect(after.currentTerm).toBe(9);
  });
});

describe('terms', () => {
  it('adopts the higher term of any incoming message and clears its vote', () => {
    const { node, rng } = nodeAt(0);
    const voted = stepNode(node, { tick: 1, messages: [requestVote({ term: 1 })], rng });
    const { node: after } = stepNode(voted.node, {
      tick: 2,
      messages: [voteReply({ from: 1, to: 0, term: 6, voteGranted: false })],
      rng,
    });

    expect(after.currentTerm).toBe(6);
    expect(after.votedFor).toBeNull();
    expect(after.role).toBe('follower');
  });

  it('keeps the higher of two terms when messages arrive out of order', () => {
    const { node, rng } = nodeAt(0);
    const { node: after } = stepNode(node, {
      tick: 1,
      messages: [heartbeat({ term: 5 }), requestVote({ term: 2 })],
      rng,
    });

    expect(after.currentTerm).toBe(5);
  });
});
