import { describe, expect, it } from 'vitest';
import { createRng } from '../src/rng';
import { appendCommand, createNode, peers, stepNode } from '../src/node';
import type {
  AppendEntries,
  AppendEntriesReply,
  Command,
  Message,
  NodeId,
  NodeState,
} from '../src/types';

const FAR_FUTURE = Number.MAX_SAFE_INTEGER;

function entry(term: number, index: number, command: Command = { kind: 'noop' }) {
  return { term, index, command };
}

function rngFor(seed = 1) {
  return createRng(seed);
}

/** A leader in term 1 with an empty log, elected through the normal path. */
function electLeader(id: NodeId = 0, seed = 1): { node: NodeState; rng: ReturnType<typeof createRng> } {
  const rng = rngFor(seed);
  const created = createNode(id, rng);
  const election = stepNode(created, { tick: created.electionDeadline, messages: [], rng });
  const votes: Message[] = peers(id)
    .slice(0, 2)
    .map((from) => ({
      type: 'requestVoteReply' as const,
      from,
      to: id,
      term: election.node.currentTerm,
      voteGranted: true,
    }));
  const won = stepNode(election.node, {
    tick: election.node.electionDeadline - 1,
    messages: votes,
    rng,
  });
  return { node: won.node, rng };
}

/** A leader that will not emit heartbeats during the test. */
function quietLeader(id: NodeId = 0, seed = 1): NodeState {
  const { node } = electLeader(id, seed);
  return { ...node, nextHeartbeatAt: FAR_FUTURE };
}

function follower(id: NodeId = 1, seed = 2): { node: NodeState; rng: ReturnType<typeof createRng> } {
  const rng = rngFor(seed);
  return { node: createNode(id, rng), rng };
}

function appendEntries(overrides: Partial<AppendEntries> = {}): AppendEntries {
  return {
    type: 'appendEntries',
    from: 0,
    to: 1,
    term: 1,
    prevLogIndex: 0,
    prevLogTerm: 0,
    entries: [],
    leaderCommit: 0,
    ...overrides,
  };
}

function appendReply(overrides: Partial<AppendEntriesReply> = {}): AppendEntriesReply {
  return {
    type: 'appendEntriesReply',
    from: 1,
    to: 0,
    term: 1,
    success: true,
    matchIndex: 0,
    ...overrides,
  };
}

function isAppendEntries(message: Message): message is AppendEntries {
  return message.type === 'appendEntries';
}

function replyOf(messages: readonly Message[]): AppendEntriesReply {
  const reply = messages[0];
  if (!reply || reply.type !== 'appendEntriesReply') {
    throw new Error('expected an appendEntriesReply');
  }
  return reply;
}

describe('appendCommand', () => {
  it('appends an entry stamped with the leader term and next index', () => {
    const leader = quietLeader();
    const next = appendCommand(leader, { kind: 'set', key: 'a', value: 1 });

    expect(next.log).toEqual([entry(1, 1, { kind: 'set', key: 'a', value: 1 })]);
    expect(next.role).toBe('leader');
  });

  it('does not mutate the input node', () => {
    const leader = quietLeader();
    const before = structuredClone(leader);

    appendCommand(leader, { kind: 'noop' });

    expect(leader).toEqual(before);
  });

  it('refuses to append on a non-leader', () => {
    const { node } = follower();
    expect(() => appendCommand(node, { kind: 'noop' })).toThrow();
  });
});

describe('leader replication messages', () => {
  it('sends entries starting at the peer nextIndex', () => {
    let leader = quietLeader();
    leader = appendCommand(leader, { kind: 'noop' });
    leader = appendCommand(leader, { kind: 'noop' });
    leader.nextIndex[1] = 2;

    const { messages } = stepNode(leader, { tick: 0, messages: [], rng: rngFor() , config: undefined });
    const sent = messages.filter(isAppendEntries).find((message) => message.to === 1);
    expect(sent).toBeUndefined();

    const beating = stepNode({ ...leader, nextHeartbeatAt: 0 }, { tick: 5, messages: [], rng: rngFor() });
    const toPeer1 = beating.messages.filter(isAppendEntries).find((message) => message.to === 1);

    expect(toPeer1).toBeDefined();
    expect(toPeer1!.prevLogIndex).toBe(1);
    expect(toPeer1!.prevLogTerm).toBe(1);
    expect(toPeer1!.entries).toEqual([entry(1, 2)]);
  });

  it('sends an empty heartbeat when the peer is caught up', () => {
    let leader = quietLeader();
    leader = appendCommand(leader, { kind: 'noop' });
    leader.nextIndex[1] = 2;
    leader.matchIndex[1] = 1;

    const beating = stepNode({ ...leader, nextHeartbeatAt: 0 }, { tick: 5, messages: [], rng: rngFor() });
    const toPeer1 = beating.messages.filter(isAppendEntries).find((message) => message.to === 1);

    expect(toPeer1!.prevLogIndex).toBe(1);
    expect(toPeer1!.entries).toEqual([]);
  });
});

describe('follower prevLog check', () => {
  it('rejects when its log is shorter than prevLogIndex', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1));

    const { node: after, messages } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 3, prevLogTerm: 1 })],
      rng,
    });

    const reply = replyOf(messages);
    expect(reply.success).toBe(false);
    expect(reply.matchIndex).toBe(1);
    expect(after.log).toEqual([entry(1, 1)]);
  });

  it('rejects when the term at prevLogIndex differs', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1), entry(1, 2));

    const { node: after, messages } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 2, prevLogTerm: 2, entries: [entry(2, 3)] })],
      rng,
    });

    const reply = replyOf(messages);
    expect(reply.success).toBe(false);
    expect(reply.matchIndex).toBe(1);
    expect(after.log).toEqual([entry(1, 1), entry(1, 2)]);
  });

  it('accepts when prevLogIndex is 0 on an empty log', () => {
    const { node, rng } = follower();
    const { messages } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ entries: [entry(1, 1)] })],
      rng,
    });

    expect(replyOf(messages).success).toBe(true);
  });

  it('rejects a stale-term AppendEntries and keeps its log', () => {
    const { node, rng } = follower();
    node.currentTerm = 5;
    node.log.push(entry(1, 1));

    const { node: after, messages } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ term: 2, prevLogIndex: 1, prevLogTerm: 1, entries: [entry(2, 2)] })],
      rng,
    });

    const reply = replyOf(messages);
    expect(reply.success).toBe(false);
    expect(reply.term).toBe(5);
    expect(after.log).toEqual([entry(1, 1)]);
    expect(after.currentTerm).toBe(5);
  });
});

describe('follower log update', () => {
  it('appends new entries after a matching previous entry', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1));

    const { node: after, messages } = stepNode(node, {
      tick: 1,
      messages: [
        appendEntries({ prevLogIndex: 1, prevLogTerm: 1, entries: [entry(1, 2), entry(1, 3)] }),
      ],
      rng,
    });

    expect(after.log).toEqual([entry(1, 1), entry(1, 2), entry(1, 3)]);
    expect(replyOf(messages).matchIndex).toBe(3);
  });

  it('truncates conflicting entries and appends the leader entries', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1), entry(1, 2), entry(1, 3));

    const { node: after, messages } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 1, prevLogTerm: 1, entries: [entry(2, 2)] })],
      rng,
    });

    expect(after.log).toEqual([entry(1, 1), entry(2, 2)]);
    expect(replyOf(messages).success).toBe(true);
    expect(replyOf(messages).matchIndex).toBe(2);
  });

  it('truncates a longer divergent tail even with no new entries', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1), entry(1, 2), entry(1, 3));

    const { node: after } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 1, prevLogTerm: 1, entries: [] })],
      rng,
    });

    expect(after.log).toEqual([entry(1, 1), entry(1, 2), entry(1, 3)]);
  });

  it('is idempotent for a retransmitted identical batch', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1), entry(1, 2));

    const first = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 1, prevLogTerm: 1, entries: [entry(1, 2)] })],
      rng,
    });
    const second = stepNode(first.node, {
      tick: 2,
      messages: [appendEntries({ prevLogIndex: 1, prevLogTerm: 1, entries: [entry(1, 2)] })],
      rng,
    });

    expect(second.node.log).toEqual([entry(1, 1), entry(1, 2)]);
    expect(replyOf(second.messages).success).toBe(true);
    expect(replyOf(second.messages).matchIndex).toBe(2);
  });

  it('does not mutate the input node', () => {
    const { node, rng } = follower();
    const before = structuredClone(node);

    stepNode(node, {
      tick: 1,
      messages: [appendEntries({ entries: [entry(1, 1)] })],
      rng,
    });

    expect(node).toEqual(before);
  });
});

describe('follower commit index', () => {
  it('takes the minimum of leaderCommit and the last new entry index', () => {
    const { node, rng } = follower();
    const { node: after } = stepNode(node, {
      tick: 1,
      messages: [
        appendEntries({
          prevLogIndex: 0,
          prevLogTerm: 0,
          entries: [entry(1, 1), entry(1, 2)],
          leaderCommit: 5,
        }),
      ],
      rng,
    });

    expect(after.commitIndex).toBe(2);
  });

  it('advances to leaderCommit when the log already covers it', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1), entry(1, 2), entry(1, 3));

    const { node: after } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 3, prevLogTerm: 1, entries: [], leaderCommit: 2 })],
      rng,
    });

    expect(after.commitIndex).toBe(2);
  });

  it('never moves the commit index backwards', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1), entry(1, 2));
    node.commitIndex = 2;

    const { node: after } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 2, prevLogTerm: 1, entries: [], leaderCommit: 1 })],
      rng,
    });

    expect(after.commitIndex).toBe(2);
  });

  it('leaves the commit index alone when the consistency check fails', () => {
    const { node, rng } = follower();
    node.log.push(entry(1, 1));

    const { node: after } = stepNode(node, {
      tick: 1,
      messages: [appendEntries({ prevLogIndex: 4, prevLogTerm: 1, leaderCommit: 4 })],
      rng,
    });

    expect(after.commitIndex).toBe(0);
  });
});

describe('leader nextIndex and matchIndex', () => {
  it('advances both on a successful reply', () => {
    const leader = quietLeader();

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, success: true, matchIndex: 3 })],
      rng: rngFor(),
    });

    expect(after.matchIndex[1]).toBe(3);
    expect(after.nextIndex[1]).toBe(4);
  });

  it('never moves matchIndex backwards on a stale success reply', () => {
    const leader = quietLeader();
    leader.matchIndex[1] = 5;
    leader.nextIndex[1] = 6;

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, success: true, matchIndex: 2 })],
      rng: rngFor(),
    });

    expect(after.matchIndex[1]).toBe(5);
    expect(after.nextIndex[1]).toBe(6);
  });

  it('backs off nextIndex on a failed reply using the conflict hint', () => {
    const leader = quietLeader();
    leader.nextIndex[1] = 8;
    leader.matchIndex[1] = 0;

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, success: false, matchIndex: 2 })],
      rng: rngFor(),
    });

    expect(after.nextIndex[1]).toBe(3);
    expect(after.matchIndex[1]).toBe(0);
  });

  it('never backs nextIndex below 1', () => {
    const leader = quietLeader();
    leader.nextIndex[1] = 2;

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, success: false, matchIndex: 0 })],
      rng: rngFor(),
    });

    expect(after.nextIndex[1]).toBe(1);
  });

  it('ignores a reply from an older term', () => {
    const leader = quietLeader();
    leader.nextIndex[1] = 5;

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, term: 0, success: false, matchIndex: 0 })],
      rng: rngFor(),
    });

    expect(after.nextIndex[1]).toBe(5);
    expect(after.role).toBe('leader');
  });

  it('steps down on a reply from a higher term', () => {
    const leader = quietLeader();

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, term: 7, success: false, matchIndex: 0 })],
      rng: rngFor(),
    });

    expect(after.role).toBe('follower');
    expect(after.currentTerm).toBe(7);
  });
});

describe('leader commit index', () => {
  function leaderWithEntry(): NodeState {
    return appendCommand(quietLeader(), { kind: 'noop' });
  }

  it('commits an entry of the current term once a majority holds it', () => {
    const leader = leaderWithEntry();

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [
        appendReply({ from: 1, success: true, matchIndex: 1 }),
        appendReply({ from: 2, success: true, matchIndex: 1 }),
      ],
      rng: rngFor(),
    });

    expect(after.commitIndex).toBe(1);
  });

  it('does not commit with only a minority', () => {
    const leader = leaderWithEntry();

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, success: true, matchIndex: 1 })],
      rng: rngFor(),
    });

    expect(after.commitIndex).toBe(0);
  });

  it('does not commit an entry from an older term even with a majority', () => {
    const leader = quietLeader();
    leader.currentTerm = 2;
    leader.log = [entry(1, 1)];
    leader.nextIndex = { 0: 2, 1: 2, 2: 2, 3: 2, 4: 2 };

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [
        appendReply({ from: 1, success: true, matchIndex: 1 }),
        appendReply({ from: 2, success: true, matchIndex: 1 }),
      ],
      rng: rngFor(),
    });

    expect(after.commitIndex).toBe(0);
  });

  it('commits every current-term entry up to the majority match index', () => {
    const leader = quietLeader();
    leader.log = [entry(1, 1), entry(2, 2), entry(2, 3)];
    leader.currentTerm = 2;
    leader.nextIndex = { 0: 4, 1: 4, 2: 4, 3: 4, 4: 4 };

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [
        appendReply({ from: 1, success: true, matchIndex: 2 }),
        appendReply({ from: 2, success: true, matchIndex: 3 }),
      ],
      rng: rngFor(),
    });

    expect(after.commitIndex).toBe(2);
  });

  it('never moves the commit index backwards', () => {
    const leader = leaderWithEntry();
    leader.commitIndex = 1;

    const { node: after } = stepNode(leader, {
      tick: 0,
      messages: [appendReply({ from: 1, success: false, matchIndex: 0 })],
      rng: rngFor(),
    });

    expect(after.commitIndex).toBe(1);
  });

  it('carries the new commit index in the next AppendEntries', () => {
    const leader = leaderWithEntry();
    const committed = stepNode(leader, {
      tick: 0,
      messages: [
        appendReply({ from: 1, success: true, matchIndex: 1 }),
        appendReply({ from: 2, success: true, matchIndex: 1 }),
      ],
      rng: rngFor(),
    }).node;

    const beating = stepNode({ ...committed, nextHeartbeatAt: 0 }, { tick: 5, messages: [], rng: rngFor() });
    for (const message of beating.messages.filter(isAppendEntries)) {
      expect(message.leaderCommit).toBe(1);
    }
  });
});

describe('end-to-end replication', () => {
  it('converges a lagging follower after conflict backtracking', () => {
    const leaderRng = rngFor(1);
    const followerRng = rngFor(2);

    let leader = appendCommand(quietLeader(), { kind: 'noop' });
    leader = appendCommand(leader, { kind: 'noop' });

    // Follower holds a divergent tail from an older term.
    let lagging = createNode(1, followerRng);
    lagging.log = [entry(1, 1), entry(1, 2), entry(1, 3)];

    for (let round = 0; round < 5; round += 1) {
      const toFollower = stepNode({ ...leader, nextHeartbeatAt: 0 }, {
        tick: round,
        messages: [],
        rng: leaderRng,
      });
      const message = toFollower.messages.filter(isAppendEntries).find((m) => m.to === 1);
      expect(message).toBeDefined();

      const followerStep = stepNode(lagging, { tick: round, messages: [message!], rng: followerRng });
      lagging = followerStep.node;

      const reply = replyOf(followerStep.messages);
      leader = stepNode({ ...toFollower.node, nextHeartbeatAt: FAR_FUTURE }, {
        tick: round,
        messages: [reply],
        rng: leaderRng,
      }).node;
    }

    expect(lagging.log).toEqual(leader.log);
    expect(leader.matchIndex[1]).toBe(leader.log.length);
  });
});
