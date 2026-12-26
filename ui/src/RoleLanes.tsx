import type { NodeId, Role } from '../../engine/src/types';
import type { HistoryEntry } from './useCluster';

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

export type LaneState = Role | 'down';

/** What a node was doing on a recorded tick. */
export function laneState(entry: HistoryEntry, id: NodeId): LaneState {
  return entry.frame.alive[id] ? (entry.frame.nodes[id]?.role ?? 'follower') : 'down';
}

/**
 * One lane per node, one cell per recorded tick, coloured by role. Leader
 * changes and crashed nodes read as a shape across the whole run rather than as
 * single markers. The cells share the tick strip's pitch so they line up with
 * it, and each carries the tick in its tooltip.
 */
export function RoleLanes({ history }: { history: readonly HistoryEntry[] }) {
  if (history.length === 0) return null;

  return (
    <div className="lanes" role="img" aria-label={`Role of each node over ${history.length} recorded ticks`}>
      {ALL_IDS.map((id) => (
        <div className="lane" key={id}>
          <span className="lane-id">N{id}</span>
          <div className="lane-cells">
            {history.map((entry) => {
              const state = laneState(entry, id);
              return (
                <span
                  key={entry.tick}
                  className={`lane-cell ${state}`}
                  title={`N${id} at tick ${entry.tick}: ${state}`}
                />
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
