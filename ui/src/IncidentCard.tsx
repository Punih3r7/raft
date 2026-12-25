import type { Violation } from '../../engine/src/invariants';
import type { NodeId } from '../../engine/src/types';

interface IncidentCardProps {
  violations: readonly Violation[];
  seed: number;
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
 * Pulls the two node ids out of a violation detail, in the order the checker
 * wrote them. Every checker message names its nodes as `node N`, `nodes A and
 * B` or `leader of term T`; the first two distinct ids are the disagreeing
 * pair.
 */
export function disagreeingNodes(detail: string): [NodeId, NodeId] | null {
  const found: NodeId[] = [];
  const patterns = [/nodes (\d) and (\d)/g, /node (\d)/g, /leader of term \d+/g];

  for (const pattern of patterns) {
    for (const match of detail.matchAll(pattern)) {
      const ids = match[0].startsWith('leader of term') ? [] : match.slice(1);
      for (const raw of ids) {
        const id = Number(raw);
        if (ALL_IDS.includes(id as NodeId) && !found.includes(id as NodeId)) {
          found.push(id as NodeId);
        }
      }
    }
    if (found.length >= 2) break;
  }

  if (found.length < 2) return null;
  return [found[0] as NodeId, found[1] as NodeId];
}

/**
 * Incident card for the first invariant violation of a run: which property
 * broke, when, and which two nodes disagree. Further violations are listed
 * underneath so nothing is hidden.
 */
export function IncidentCard({ violations, seed }: IncidentCardProps) {
  if (violations.length === 0) return null;

  const first = violations[0] as Violation;
  const pair = disagreeingNodes(first.detail);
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
          <dt>Nodes</dt>
          <dd>{pair ? `N${pair[0]} vs N${pair[1]}` : 'not stated'}</dd>
        </div>
      </dl>

      <p className="incident-detail">{first.detail}</p>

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
