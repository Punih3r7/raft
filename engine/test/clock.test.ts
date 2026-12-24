import { describe, expect, it } from 'vitest';
import { advance, createClock, isDue, now, reset } from '../src/clock';

describe('createClock', () => {
  it('starts at tick 0', () => {
    expect(now(createClock())).toBe(0);
  });
});

describe('advance', () => {
  it('advances one tick by default and returns the new tick', () => {
    const clock = createClock();

    expect(advance(clock)).toBe(1);
    expect(now(clock)).toBe(1);
    expect(advance(clock)).toBe(2);
  });

  it('advances by an explicit number of ticks', () => {
    const clock = createClock();

    expect(advance(clock, 10)).toBe(10);
    expect(advance(clock, 5)).toBe(15);
  });

  it('leaves the clock unchanged when advancing by zero', () => {
    const clock = createClock();
    advance(clock, 3);

    expect(advance(clock, 0)).toBe(3);
    expect(now(clock)).toBe(3);
  });

  it('rejects negative and fractional tick counts', () => {
    const clock = createClock();

    expect(() => advance(clock, -1)).toThrow(RangeError);
    expect(() => advance(clock, 0.5)).toThrow(RangeError);
    expect(now(clock)).toBe(0);
  });

  it('keeps two clocks independent', () => {
    const a = createClock();
    const b = createClock();

    advance(a, 4);

    expect(now(a)).toBe(4);
    expect(now(b)).toBe(0);
  });
});

describe('isDue', () => {
  it('is false before the deadline and true at exactly the deadline', () => {
    const clock = createClock();
    advance(clock, 9);

    expect(isDue(clock, 10)).toBe(false);

    advance(clock);

    expect(now(clock)).toBe(10);
    expect(isDue(clock, 10)).toBe(true);
  });

  it('stays true after the deadline passes', () => {
    const clock = createClock();
    advance(clock, 20);

    expect(isDue(clock, 10)).toBe(true);
  });

  it('is true for a deadline of 0 on a fresh clock', () => {
    expect(isDue(createClock(), 0)).toBe(true);
  });

  it('does not advance the clock', () => {
    const clock = createClock();

    isDue(clock, 100);

    expect(now(clock)).toBe(0);
  });

  it('rejects a non-integer deadline', () => {
    expect(() => isDue(createClock(), 1.5)).toThrow(RangeError);
  });
});

describe('reset', () => {
  it('returns the clock to tick 0', () => {
    const clock = createClock();
    advance(clock, 42);

    reset(clock);

    expect(now(clock)).toBe(0);
  });
});
