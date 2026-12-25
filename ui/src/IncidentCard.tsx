import type { Violation } from '../../engine/src/invariants';
import type { NodeId } from '../../engine/src/types';

interface IncidentCardProps {
  violations: readonly Violation[];
  seed: number;
  /**
   * Which node led which term, from the recorded run. Only used to name the
   * other side of a leaderCompleteness violation; the engine is untouched.
   */
  leaderByTerm: ReadonlyMap<number, NodeId>;
}

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

/** Human names for the four safety properties the checker enforces. */
export const INVARIANT_TITLES: Record<Violation['invariant'], string> = {
  oneLeaderPerTerm: 'Two leaders in one term',
  logMatching: 'Log matching broken',
  stateMachineSafety: 'Two different entries committed at one index',
  leaderCompleteness: 'A leader is missing a committed entry',
};

/**
 * How the checker words each violation. Two of the four name both sides by id;
 * the other two name one node and describe the other side in words, so the card
 * says so rather than inventing an id.
 */
export const OTHER_SIDE: Record<Violation['invariant'], string | null> = {
  oneLeaderPerTerm: null,
  logMatching: null,
  stateMachineSafety: 'an earlier commit of that index',
  leaderCompleteness: 'the leader that committed it',
};

export interface Disagreement {
  /** Every node id the detail names, in the order the checker wrote them. */
  nodes: NodeId[];
  /** "N0 vs N3" when two ids are named, otherwise a one-sided description. */
  text: string;
  /** True when both sides of the disagreement are named by an id. */
  complete: boolean;
}

/** Every node id mentioned in a violation detail, first mention first. */
export function nodesInDetail(detail: string): NodeId[] {
  const found: NodeId[] = [];
  const add = (raw: string | undefined) => {
    const id = Number(raw);
    if (Number.isInteger(id) && ALL_IDS.includes(id as NodeId) && !found.includes(id as NodeId)) {
      found.push(id as NodeId);
    }
  };

  // "nodes 0 and 3" and "leaders 1 and 4" name both sides in one phrase, so
  // they are read before the single-node patterns.
  for (const match of detail.matchAll(/\b(?:nodes|leaders) (\d) and (\d)/g)) {
    add(match[1]);
    add(match[2]);
  }
  for (const match of detail.matchAll(/\b(?:node|leader) (\d)/g)) add(match[1]);
  // "index 2 term 1" and "term 3" are not node ids, so only the node and
  // leader patterns above are read. Nothing else in the detail names a node.
  return found;
}

/**
 * Works out which two sides disagree, from the checker's own wording.
 * Returns null only when the detail names no node at all.
 */
export function disagreeingNodes(
  violation: Pick<Violation, 'invariant' | 'detail'>,
  leaderByTerm: ReadonlyMap<number, NodeId> = new Map(),
): Disagreement | null {
  const nodes = nodesInDetail(violation.detail);
  if (nodes.length === 0) return null;

  if (nodes.length >= 2) {
    return { nodes: nodes.slice(0, 2), text: `N${nodes[0]} vs N${nodes[1]}`, complete: true };
  }

  // The checker's leaderCompleteness message gives the committing term, and the
  // recorded run says who led it — together they name the other side by id.
  if (violation.invariant === 'leaderCompleteness') {
    const commitTerm = /in term (\d+)/.exec(violation.detail);
    const committingLeader = commitTerm ? leaderByTerm.get(Number(commitTerm[1])) : undefined;
    if (committingLeader !== undefined && committingLeader !== nodes[0]) {
      return {
        nodes: [nodes[0] as NodeId, committingLeader],
        text: `N${nodes[0]} vs N${committingLeader}`,
        complete: true,
      };
    }
  }

  let other = OTHER_SIDE[violation.invariant] ?? 'the other side';

  // The checker's leaderCompleteness message carries the committing term, which
  // identifies the other side far better than a generic phrase.
  const commitTerm = /in term (\d+)/.exec(violation.detail);
  if (violation.invariant === 'leaderCompleteness' && commitTerm) {
    other = `the term-${commitTerm[1]} commit`;
  }

  return { nodes, text: `N${nodes[0]} vs ${other}`, complete: false };
}

/**
 * Incident card for the first invariant violation of a run: which property
 * broke, when, and which two sides disagree. Further violations are listed
 * underneath so nothing is hidden.
 */
export function IncidentCard({ violations, seed, leaderByTerm }: IncidentCardProps) {
  if (violations.length === 0) return null;

  const first = violations[0] as Violation;
  const sides = disagreeingNodes(first, leaderByTerm);
  const rest = violations.slice(1, 5);

  return (
    <section className="incident" role="alert">
      <p className="incident-kicker">Incident · invariant violated</p>
      <h2>{INVARIANT_TITLES[first.invariant]}</h2>

      <dl className="incident-facts">
        <div>
          <dt>Invariant</dt>
          <dd>
            <code>{first.invariant}</code>
          </dd>
        </div>
        <div>
          <dt>Tick</dt>
          <dd>{first.tick}</dd>
        </div>
        <div>
          <dt>Seed</dt>
          <dd>{first.seed}</dd>
        </div>
        <div>
          <dt>{sides?.complete === false ? 'Node vs' : 'Nodes'}</dt>
          <dd>{sides ? sides.text : 'not stated by the checker'}</dd>
        </div>
      </dl>

      <p className="incident-detail">{first.detail}</p>

      {sides?.complete === false && (
        <p className="incident-note">
          The checker names one node here and describes the other side in words; the full detail
          above is its exact message.
        </p>
      )}

      {rest.length > 0 && (
        <ul className="incident-more">
          {rest.map((violation, index) => (
            <li key={index}>
              tick {violation.tick} · <code>{violation.invariant}</code> — {violation.detail}
            </li>
          ))}
        </ul>
      )}
      {violations.length > rest.length + 1 && (
        <p className="incident-note">
          {violations.length - rest.length - 1} more violation(s) not shown. Reproduce the whole
          run from seed {seed}.
        </p>
      )}
    </section>
  );
}
