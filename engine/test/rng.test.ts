import { describe, expect, it } from 'vitest';
import {
  createRng,
  getState,
  nextBool,
  nextFloat,
  nextInt,
  nextUint32,
  pick,
} from '../src/rng';

describe('rng determinism', () => {
  it('produces the same sequence for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);

    const fromA = Array.from({ length: 100 }, () => nextUint32(a));
    const fromB = Array.from({ length: 100 }, () => nextUint32(b));

    expect(fromA).toEqual(fromB);
  });

  it('produces different sequences for different seeds', () => {
    const a = createRng(1);
    const b = createRng(2);

    const fromA = Array.from({ length: 50 }, () => nextUint32(a));
    const fromB = Array.from({ length: 50 }, () => nextUint32(b));

    expect(fromA).not.toEqual(fromB);
  });

  it('resumes an identical sequence from a snapshot', () => {
    const original = createRng(7);
    for (let i = 0; i < 10; i += 1) nextUint32(original);

    const snapshot = getState(original);
    const expected = Array.from({ length: 20 }, () => nextUint32(original));

    const restored = createRng(0);
    Object.assign(restored, snapshot);
    const actual = Array.from({ length: 20 }, () => nextUint32(restored));

    expect(actual).toEqual(expected);
  });

  it('does not let a snapshot see later draws', () => {
    const rng = createRng(99);
    const snapshot = getState(rng);
    const afterSnapshot = nextUint32(rng);

    expect(snapshot.state).not.toBe(rng.state);
    expect(afterSnapshot).not.toBe(snapshot.state);
  });
});

describe('nextFloat', () => {
  it('stays within [0, 1)', () => {
    const rng = createRng(123);
    for (let i = 0; i < 1000; i += 1) {
      const value = nextFloat(rng);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('is deterministic for a fixed seed', () => {
    const a = createRng(5);
    const b = createRng(5);
    expect(nextFloat(a)).toBe(nextFloat(b));
  });
});

describe('nextInt', () => {
  it('stays inside the inclusive range', () => {
    const rng = createRng(8);
    for (let i = 0; i < 1000; i += 1) {
      const value = nextInt(rng, 3, 7);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(3);
      expect(value).toBeLessThanOrEqual(7);
    }
  });

  it('covers both endpoints of the range', () => {
    const rng = createRng(21);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i += 1) seen.add(nextInt(rng, 0, 3));

    expect([...seen].sort((x, y) => x - y)).toEqual([0, 1, 2, 3]);
  });

  it('returns the single value of a degenerate range without consuming randomness', () => {
    const rng = createRng(4);
    const before = rng.state;

    expect(nextInt(rng, 5, 5)).toBe(5);
    expect(rng.state).toBe(before);
  });

  it('rejects a reversed range', () => {
    const rng = createRng(4);
    expect(() => nextInt(rng, 7, 3)).toThrow(RangeError);
  });

  it('rejects non-integer bounds', () => {
    const rng = createRng(4);
    expect(() => nextInt(rng, 0.5, 3)).toThrow(RangeError);
  });
});

describe('nextBool', () => {
  it('is always false at probability 0 and always true at probability 1', () => {
    const rng = createRng(17);
    for (let i = 0; i < 200; i += 1) {
      expect(nextBool(rng, 0)).toBe(false);
      expect(nextBool(rng, 1)).toBe(true);
    }
  });

  it('approximates the requested probability', () => {
    const rng = createRng(31);
    let trues = 0;
    const draws = 10_000;
    for (let i = 0; i < draws; i += 1) {
      if (nextBool(rng, 0.25)) trues += 1;
    }

    expect(trues / draws).toBeGreaterThan(0.22);
    expect(trues / draws).toBeLessThan(0.28);
  });

  it('rejects probabilities outside [0, 1]', () => {
    const rng = createRng(3);
    expect(() => nextBool(rng, -0.1)).toThrow(RangeError);
    expect(() => nextBool(rng, 1.1)).toThrow(RangeError);
  });
});

describe('pick', () => {
  it('is deterministic and stays within the list', () => {
    const items = ['a', 'b', 'c', 'd'] as const;
    const a = createRng(77);
    const b = createRng(77);

    const fromA = Array.from({ length: 50 }, () => pick(a, items));
    const fromB = Array.from({ length: 50 }, () => pick(b, items));

    expect(fromA).toEqual(fromB);
    for (const item of fromA) expect(items).toContain(item);
  });

  it('rejects an empty list', () => {
    const rng = createRng(1);
    expect(() => pick(rng, [])).toThrow(RangeError);
  });
});

describe('createRng', () => {
  it('rejects a non-integer seed', () => {
    expect(() => createRng(1.5)).toThrow(RangeError);
    expect(() => createRng(Number.NaN)).toThrow(RangeError);
  });

  it('accepts negative and large seeds as distinct streams', () => {
    const negative = createRng(-1);
    const large = createRng(2 ** 31 + 12345);

    expect(nextUint32(negative)).not.toBe(nextUint32(large));
  });
});
