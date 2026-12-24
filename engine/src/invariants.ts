/**
 * Per-tick invariant checker.
 *
 * Checks four Raft safety properties against the whole cluster state. The
 * checker keeps its own history (which node led which term, which entries have
 * ever been committed), because the properties are about the whole run and not
 * a single snapshot.
 */

import type { LogEntry, NodeId, NodeState } from './types';

export type InvariantName =
  | 'oneLeaderPerTerm'
  | 'logMatching'
  | 'stateMachineSafety'
  | 'leaderCompleteness';

export interface Violation {
  /** Tick at which the violation was observed. */
  tick: number;
  /** Seed of the cluster run that produced it. */
  seed: number;
  invariant: InvariantName;
  detail: string;
}

export interface CheckerState {
  /** Leader node id observed for each term. */
  leadersByTerm: Map<number, NodeId>;
  /** Every entry ever seen committed, by log index. */
  committed: Map<number, LogEntry>;
  /**
   * Earliest term in which each index was observed committed. Leader
   * completeness only constrains leaders of terms *after* this one: an entry
   * created in term 2 can be committed much later, in term 7, and leaders of
   * terms 3..6 are not required to hold it.
   */
  committedInTerm: Map<number, number>;
}

export function createChecker(): CheckerState {
  return { leadersByTerm: new Map(), committed: new Map(), committedInTerm: new Map() };
}

function sameEntry(a: LogEntry, b: LogEntry): boolean {
  return a.term === b.term && a.index === b.index && JSON.stringify(a.command) === JSON.stringify(b.command);
}

function describe(entry: LogEntry): string {
  return `index ${entry.index} term ${entry.term} command ${JSON.stringify(entry.command)}`;
}

function checkOneLeaderPerTerm(
  nodes: readonly NodeState[],
  checker: CheckerState,
  report: (invariant: InvariantName, detail: string) => void,
): void {
  for (const node of nodes) {
    if (node.role !== 'leader') continue;
    const known = checker.leadersByTerm.get(node.currentTerm);
    if (known !== undefined && known !== node.id) {
      report(
        'oneLeaderPerTerm',
        `term ${node.currentTerm} has leaders ${known} and ${node.id}`,
      );
      continue;
    }
    checker.leadersByTerm.set(node.currentTerm, node.id);
  }
}

function checkLogMatching(
  nodes: readonly NodeState[],
  report: (invariant: InvariantName, detail: string) => void,
): void {
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i] as NodeState;
      const b = nodes[j] as NodeState;
      const shared = Math.min(a.log.length, b.log.length);

      for (let index = 1; index <= shared; index += 1) {
        const entryA = a.log[index - 1] as LogEntry;
        const entryB = b.log[index - 1] as LogEntry;
        if (entryA.term !== entryB.term) continue;

        // Same index and term: everything up to here must be identical.
        for (let prefix = 1; prefix <= index; prefix += 1) {
          const prefixA = a.log[prefix - 1] as LogEntry;
          const prefixB = b.log[prefix - 1] as LogEntry;
          if (!sameEntry(prefixA, prefixB)) {
            report(
              'logMatching',
              `nodes ${a.id} and ${b.id} agree on index ${index} term ${entryA.term} but differ at index ${prefix}: ${describe(prefixA)} vs ${describe(prefixB)}`,
            );
            break;
          }
        }
        break;
      }
    }
  }
}

function checkStateMachineSafety(
  nodes: readonly NodeState[],
  checker: CheckerState,
  report: (invariant: InvariantName, detail: string) => void,
): void {
  for (const node of nodes) {
    const committedCount = Math.min(node.commitIndex, node.log.length);
    for (let index = 1; index <= committedCount; index += 1) {
      const entry = node.log[index - 1] as LogEntry;
      const known = checker.committed.get(index);

      if (known === undefined) {
        checker.committed.set(index, entry);
        continue;
      }
      if (!sameEntry(known, entry)) {
        report(
          'stateMachineSafety',
          `node ${node.id} committed ${describe(entry)} but ${describe(known)} was already committed at that index`,
        );
      }
    }
  }
}

/**
 * Records, for every index a leader has committed, the earliest term in which
 * that commitment was observed.
 */
function recordCommitTerms(nodes: readonly NodeState[], checker: CheckerState): void {
  for (const node of nodes) {
    if (node.role !== 'leader') continue;
    const committedCount = Math.min(node.commitIndex, node.log.length);
    for (let index = 1; index <= committedCount; index += 1) {
      const known = checker.committedInTerm.get(index);
      if (known === undefined || node.currentTerm < known) {
        checker.committedInTerm.set(index, node.currentTerm);
      }
    }
  }
}

function checkLeaderCompleteness(
  nodes: readonly NodeState[],
  checker: CheckerState,
  report: (invariant: InvariantName, detail: string) => void,
): void {
  for (const [index, entry] of checker.committed) {
    const commitTerm = checker.committedInTerm.get(index) ?? entry.term;
    for (const [term, leaderId] of checker.leadersByTerm) {
      if (term <= commitTerm) continue;
      const leader = nodes.find((node) => node.id === leaderId);
      if (!leader) continue;

      const held = leader.log[index - 1];
      if (!held || held.term !== entry.term) {
        report(
          'leaderCompleteness',
          `entry committed at ${describe(entry)} in term ${commitTerm} is missing from the log of node ${leaderId}, leader of term ${term}`,
        );
      }
    }
  }
}

/**
 * Runs every invariant against the current node states and returns the
 * violations found this tick. History is updated as a side effect.
 */
export function checkInvariants(
  nodes: readonly NodeState[],
  checker: CheckerState,
  tick: number,
  seed: number,
): Violation[] {
  const violations: Violation[] = [];
  const report = (invariant: InvariantName, detail: string): void => {
    violations.push({ tick, seed, invariant, detail });
  };

  checkOneLeaderPerTerm(nodes, checker, report);
  checkLogMatching(nodes, report);
  checkStateMachineSafety(nodes, checker, report);
  recordCommitTerms(nodes, checker);
  checkLeaderCompleteness(nodes, checker, report);

  return violations;
}
