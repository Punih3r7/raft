/** Attacker interface plus the built-in attackers. */

export {
  isWait,
  type Attacker,
  type AttackerChoice,
  type AttackerDecision,
  type Wait,
} from './types';
export { RandomAttacker, type RandomAttackerOptions } from './random';
export { ScriptedAttacker, TIGHT_TIMING_DROP_RATE } from './scripted';
