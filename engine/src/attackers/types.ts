/**
 * Attacker interface.
 *
 * An attacker looks at one `get_state` snapshot of the cluster and decides on
 * a single next step: one chaos action, or a wait. It never touches the
 * cluster itself, so the caller stays in control of applying actions.
 */

import type { ChaosAction, ClusterStateSnapshot } from '../chaos';

export interface Wait {
  type: 'wait';
}

export type AttackerDecision = ChaosAction | Wait;

/** Why a scripted attacker chose its action; useful for logs and tests. */
export interface AttackerChoice {
  decision: AttackerDecision;
  /** Short rule name, or 'idle' when the attacker waits. */
  rule: string;
}

export interface Attacker {
  readonly name: string;
  /**
   * Decides the next step from one snapshot. Implementations may keep their
   * own state derived from previous snapshots, but the same sequence of
   * snapshots must always produce the same sequence of decisions.
   */
  decide(snapshot: ClusterStateSnapshot): AttackerDecision;
}

/** True when the decision is a wait rather than a chaos action. */
export function isWait(decision: AttackerDecision): decision is Wait {
  return decision.type === 'wait';
}
