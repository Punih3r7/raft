/**
 * Random attacker.
 *
 * Picks a chaos action uniformly from what is possible in the current state,
 * with a configurable probability of waiting instead. It uses its own seeded
 * RNG, so a given seed and snapshot always produce the same decision.
 */

import type { ChaosAction, ClusterStateSnapshot } from '../chaos';
import { createRng, nextBool, nextInt, type RngState } from '../rng';
import type { NodeId } from '../types';
import type { Attacker, AttackerDecision } from './types';

export interface RandomAttackerOptions {
  seed: number;
  /** Probability of waiting on any given decision. */
  waitRate?: number;
}

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

export class RandomAttacker implements Attacker {
  readonly name = 'random';
  private readonly rng: RngState;
  private readonly waitRate: number;

  constructor(options: RandomAttackerOptions) {
    this.rng = createRng(options.seed);
    this.waitRate = options.waitRate ?? 0.3;
  }

  decide(snapshot: ClusterStateSnapshot): AttackerDecision {
    if (nextBool(this.rng, this.waitRate)) return { type: 'wait' };

    const candidates: ChaosAction[] = [];
    const crashed = ALL_IDS.filter((id) => snapshot.nodes[id]?.alive === false);
    const alive = ALL_IDS.filter((id) => snapshot.nodes[id]?.alive === true);

    for (const id of alive) candidates.push({ type: 'kill_node', node: id });
    for (const id of crashed) candidates.push({ type: 'revive_node', node: id });
    if (alive.length >= 2) {
      const split = alive.length - 1;
      candidates.push({ type: 'partition', groups: [alive.slice(0, split), alive.slice(split)] });
    }
    candidates.push({ type: 'heal' });
    candidates.push({ type: 'set_drop_rate', dropRate: nextInt(this.rng, 0, 10) / 10 });
    if (snapshot.leader !== null) {
      candidates.push({ type: 'client_write', key: 'probe', value: snapshot.tick });
    }

    const index = nextInt(this.rng, 0, candidates.length - 1);
    return candidates[index] as ChaosAction;
  }
}
