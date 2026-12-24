/**
 * Virtual tick clock.
 *
 * Engine time is an integer tick count advanced only by the simulation loop.
 * Nothing in the engine reads wall-clock time or uses timers, so a paused or
 * single-stepped UI cannot change engine behaviour.
 */

export interface ClockState {
  tick: number;
}

function assertWholeTicks(ticks: number, label: string): void {
  if (!Number.isInteger(ticks)) {
    throw new RangeError(`${label} must be an integer, received ${ticks}`);
  }
}

/** Creates a clock positioned at tick 0. */
export function createClock(): ClockState {
  return { tick: 0 };
}

/** Current tick. */
export function now(clock: ClockState): number {
  return clock.tick;
}

/** Moves the clock forward and returns the new tick. */
export function advance(clock: ClockState, ticks = 1): number {
  assertWholeTicks(ticks, 'ticks');
  if (ticks < 0) {
    throw new RangeError(`ticks must be >= 0, received ${ticks}`);
  }
  clock.tick += ticks;
  return clock.tick;
}

/**
 * Whether an absolute tick deadline has been reached.
 * A deadline is due on its own tick, not the tick after it.
 */
export function isDue(clock: ClockState, deadline: number): boolean {
  assertWholeTicks(deadline, 'deadline');
  return clock.tick >= deadline;
}

/** Returns the clock to tick 0. */
export function reset(clock: ClockState): void {
  clock.tick = 0;
}
