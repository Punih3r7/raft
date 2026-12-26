import type { LogEntry, NodeId, NodeState } from '../../engine/src/types';
import {
  DOWN_COLOR,
  DIVERGED_COLOR,
  LOG_CELL,
  LOG_GAP,
  LOG_MAX_CELLS,
  LOG_SLOT_COLOR,
  NODE_RADIUS,
  ROLE_COLORS,
  ROLE_LABELS,
  STATUS_COLORS,
  STATUS_LABELS,
  TIMEOUT_ARC_RADIUS,
  TERM_RING_RADIUS,
  arcPath,
  nodePosition,
  termColor,
} from './theme';

interface NodeViewProps {
  node: NodeState;
  alive: boolean;
  tick: number;
  /** Election-timeout range, so the countdown arc has a fixed full scale. */
  minElectionTicks: number;
  maxElectionTicks: number;
  /**
   * The leader's entries by index, or null when the cluster has no leader. A
   * cell whose entry differs from the leader's is outlined as diverged.
   */
  leaderEntries: readonly LogEntry[] | null;
}

export type CellStatus = keyof typeof STATUS_COLORS;

/**
 * Classifies one log entry for the strip.
 *
 * - committed: this node knows the entry is committed.
 * - replicated: a majority is known to hold it, which only the leader can tell
 *   from `matchIndex`; followers fall back to "present but not committed".
 * - uncommitted: held locally, not yet known to be anywhere else.
 */
export function cellStatus(node: NodeState, entry: LogEntry): CellStatus {
  if (entry.index <= node.commitIndex) return 'committed';

  if (node.role === 'leader') {
    const holders = (Object.keys(node.matchIndex) as string[]).filter(
      (peer) => (node.matchIndex[peer as unknown as NodeId] ?? 0) >= entry.index,
    );
    // The leader holds it too, so a majority means quorum entries.
    if (holders.length + 1 >= 3) return 'replicated';
  }

  return 'uncommitted';
}

export function NodeView({
  node,
  alive,
  tick,
  minElectionTicks,
  maxElectionTicks,
  leaderEntries,
}: NodeViewProps) {
  const { x, y } = nodePosition(node.id);
  const tone = alive ? ROLE_COLORS[node.role] : DOWN_COLOR;
  // Gradient ids must be unique in the document, so they carry the node id.
  const discId = `disc-${node.id}`;
  const haloId = `halo-${node.id}`;
  const span = Math.max(maxElectionTicks - minElectionTicks, 1);
  const remaining = Math.max(node.electionDeadline - tick, 0);

  // Followers and candidates count down to an election; a leader has no
  // election timeout, so it shows no arc.
  const showsTimeout = alive && node.role !== 'leader';
  const fraction = Math.min(remaining / span, 1);

  const visibleLog = node.log.slice(-LOG_MAX_CELLS);
  const firstIndex = visibleLog[0]?.index ?? 0;
  const stripWidth = LOG_MAX_CELLS * (LOG_CELL + LOG_GAP) - LOG_GAP;
  const stripX = x - stripWidth / 2;
  const stripY = y + TIMEOUT_ARC_RADIUS + 6;

  const arcLabel = showsTimeout
    ? `election timeout in ${remaining} tick${remaining === 1 ? '' : 's'}`
    : node.role === 'leader'
      ? 'leader, no election timeout'
      : 'crashed';

  return (
    <g opacity={alive ? 1 : 0.55} className={alive ? 'node-live' : 'node-down'}>
      <defs>
        <linearGradient id={discId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={tone.light} />
          <stop offset="100%" stopColor={tone.dark} />
        </linearGradient>
        {/* Halo: solid at the rim, gone by the outer edge. */}
        <radialGradient id={haloId}>
          <stop offset="55%" stopColor={tone.glow} stopOpacity="0.34" />
          <stop offset="100%" stopColor={tone.glow} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Soft halo behind the disc. The leader's is stronger, so it stands out
          even before the eye finds the role label. */}
      {alive && (
        <circle
          cx={x}
          cy={y}
          r={NODE_RADIUS * (node.role === 'leader' ? 2.1 : 1.7)}
          fill={`url(#${haloId})`}
        />
      )}

      <circle
        cx={x}
        cy={y}
        r={NODE_RADIUS}
        fill={`url(#${discId})`}
        stroke={alive ? tone.light : '#3a4250'}
        strokeWidth={1.5}
        strokeOpacity={alive ? 0.9 : 1}
      />

      {/* One accent colour per term, as a ring around the node. */}
      <circle
        cx={x}
        cy={y}
        r={TERM_RING_RADIUS}
        fill="none"
        stroke={termColor(node.currentTerm)}
        strokeWidth={3.5}
        strokeDasharray={alive ? undefined : '3 3'}
      >
        <title>{`term ${node.currentTerm}`}</title>
      </circle>

      {/* Countdown arc: the share of the election timeout still to run. */}
      {showsTimeout && fraction > 0 && (
        <path
          d={arcPath(x, y, TIMEOUT_ARC_RADIUS, fraction)}
          fill="none"
          stroke={fraction < 0.25 ? '#ff7b9c' : '#e6edf3'}
          strokeWidth={2.5}
          strokeLinecap="round"
        >
          <title>{arcLabel}</title>
        </path>
      )}
      {showsTimeout && fraction <= 0 && (
        <circle
          cx={x}
          cy={y}
          r={TIMEOUT_ARC_RADIUS}
          fill="none"
          stroke="#ff7b9c"
          strokeWidth={2.5}
        >
          <title>{arcLabel}</title>
        </circle>
      )}

      <text x={x} y={y - 8} textAnchor="middle" className="node-id">
        N{node.id}
      </text>
      <text x={x} y={y + 6} textAnchor="middle" className="node-role">
        {alive ? ROLE_LABELS[node.role] : 'down'}
      </text>
      <text x={x} y={y + 17} textAnchor="middle" className="node-meta">
        t{node.currentTerm} · c{node.commitIndex}
      </text>

      {/* Empty slots first, so a short log still reads as a strip under the node. */}
      {Array.from({ length: LOG_MAX_CELLS }, (_, slot) => (
        <rect
          key={`slot-${slot}`}
          x={stripX + slot * (LOG_CELL + LOG_GAP)}
          y={stripY}
          width={LOG_CELL}
          height={LOG_CELL}
          rx={1}
          fill={LOG_SLOT_COLOR}
        />
      ))}

      {visibleLog.map((entry) => {
        const status = cellStatus(node, entry);
        const cellX = stripX + (entry.index - firstIndex) * (LOG_CELL + LOG_GAP);
        const leaderEntry = leaderEntries?.[entry.index - 1];
        const diverged =
          leaderEntries !== null &&
          leaderEntry !== undefined &&
          (leaderEntry.term !== entry.term ||
            JSON.stringify(leaderEntry.command) !== JSON.stringify(entry.command));

        return (
          <rect
            key={entry.index}
            x={cellX}
            y={stripY}
            width={LOG_CELL}
            height={LOG_CELL}
            rx={1}
            fill={STATUS_COLORS[status]}
            stroke={diverged ? DIVERGED_COLOR : 'none'}
            strokeWidth={diverged ? 1.5 : 0}
          >
            <title>
              {`index ${entry.index}, term ${entry.term}: ${STATUS_LABELS[status]}${
                diverged ? ' — differs from the leader' : ''
              }`}
            </title>
          </rect>
        );
      })}
    </g>
  );
}
