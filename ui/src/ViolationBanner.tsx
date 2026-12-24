import type { Violation } from '../../engine/src/invariants';

interface ViolationBannerProps {
  violations: readonly Violation[];
}

/**
 * Red banner shown as soon as the invariant checker reports anything. Each
 * line carries the tick, the seed and the invariant that broke, so a run can
 * be reproduced from the seed alone.
 */
export function ViolationBanner({ violations }: ViolationBannerProps) {
  if (violations.length === 0) return null;

  const first = violations[0] as Violation;
  const rest = violations.slice(1, 6);

  return (
    <section className="violation-banner" role="alert">
      <h2>
        Invariant violated at tick {first.tick} (seed {first.seed})
      </h2>
      <p className="violation-first">
        {first.invariant} — {first.detail}
      </p>
      {rest.length > 0 && (
        <ul>
          {rest.map((violation, index) => (
            <li key={index}>
              tick {violation.tick} · seed {violation.seed} · {violation.invariant} —{' '}
              {violation.detail}
            </li>
          ))}
        </ul>
      )}
      {violations.length > rest.length + 1 && (
        <p className="violation-more">
          {violations.length - rest.length - 1} more violation(s) not shown.
        </p>
      )}
    </section>
  );
}
