import type { FeedEntry } from './useCluster';

interface AttackFeedProps {
  entries: readonly FeedEntry[];
  /** Tick currently shown; entries after it are dimmed as not yet happened. */
  viewedTick: number;
}

const ACTOR_LABELS: Record<FeedEntry['actor'], string> = {
  human: 'you',
  attacker: 'attacker',
  defender: 'defender',
};

/**
 * Every chaos action taken in the run, with its tick and what it did. Newest
 * first, so the latest action is visible without scrolling.
 */
export function AttackFeed({ entries, viewedTick }: AttackFeedProps) {
  const ordered = [...entries].reverse();

  return (
    <section className="panel feed">
      <h2>Attack feed</h2>
      {ordered.length === 0 ? (
        <p className="status">No chaos actions yet.</p>
      ) : (
        <ol className="feed-list">
          {ordered.map((entry) => (
            <li
              key={entry.id}
              className={entry.tick > viewedTick ? 'feed-item future' : 'feed-item'}
            >
              <span className="feed-tick">t{entry.tick}</span>
              <span className={`feed-actor ${entry.actor}`}>{ACTOR_LABELS[entry.actor]}</span>
              <span className="feed-tool">{entry.tool}</span>
              <span className={entry.ok ? 'feed-effect' : 'feed-effect error'}>
                {entry.effect}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
