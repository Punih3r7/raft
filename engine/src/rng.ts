/**
 * Seeded random number generator (mulberry32).
 *
 * The engine must be deterministic: the same seed and the same draw sequence
 * always produce the same run. State lives in a plain object owned by the
 * simulation, so it can be snapshotted and replayed.
 */

export interface RngState {
  /** Seed the generator was created with. */
  readonly seed: number;
  /** Internal 32-bit state; advanced by every draw. */
  state: number;
}

const UINT32_RANGE = 0x1_0000_0000;

function assertInteger(value: number, label: string): void {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${label} must be an integer, received ${value}`);
  }
}

/** Creates a generator for a whole-number seed. */
export function createRng(seed: number): RngState {
  assertInteger(seed, 'seed');
  return { seed, state: seed >>> 0 };
}

/** Draws the next unsigned 32-bit integer. */
export function nextUint32(rng: RngState): number {
  rng.state = (rng.state + 0x6d2b79f5) >>> 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** Draws a float in [0, 1). */
export function nextFloat(rng: RngState): number {
  return nextUint32(rng) / UINT32_RANGE;
}

/**
 * Draws an integer in [min, max], both inclusive.
 * A single-value range consumes no randomness, so callers that would otherwise
 * collapse to a constant do not shift the stream for everyone else.
 */
export function nextInt(rng: RngState, min: number, max: number): number {
  assertInteger(min, 'min');
  assertInteger(max, 'max');
  if (max < min) {
    throw new RangeError(`max (${max}) must be >= min (${min})`);
  }
  const span = max - min;
  if (span === 0) return min;

  // Rejection sampling keeps the distribution uniform over the whole range.
  const limit = UINT32_RANGE - (UINT32_RANGE % (span + 1));
  let draw = nextUint32(rng);
  while (draw >= limit) draw = nextUint32(rng);
  return min + (draw % (span + 1));
}

/** Returns true with the given probability in [0, 1]. */
export function nextBool(rng: RngState, probability: number): boolean {
  if (!(probability >= 0 && probability <= 1)) {
    throw new RangeError(`probability must be within [0, 1], received ${probability}`);
  }
  if (probability === 0) return false;
  if (probability === 1) return true;
  return nextFloat(rng) < probability;
}

/** Draws one element uniformly from a non-empty list. */
export function pick<T>(rng: RngState, items: readonly T[]): T {
  if (items.length === 0) {
    throw new RangeError('cannot pick from an empty list');
  }
  const item = items[nextInt(rng, 0, items.length - 1)];
  // nextInt only returns in-range indices, so this cannot be undefined.
  return item as T;
}

/** Copies the generator state so a run can be resumed or replayed exactly. */
export function getState(rng: RngState): RngState {
  return { seed: rng.seed, state: rng.state };
}
