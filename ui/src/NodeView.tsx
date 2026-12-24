import type { NodeState } from '../../engine/src/types';
import { NODE_RADIUS, ROLE_COLORS, ROLE_LABELS, nodePosition, termColor } from '../theme';

const LOG_BLOCK = 9;
const LOG_GAP = 2;
const LOG_MAX_BLOCKS = 12;

interface NodeViewProps {
  node: NodeState;
  alive: boolean;
}

/**
 * One node on the ring: role colour, term, commit index and its log as small
 * blocks coloured by entry term. Committed blocks are outlined.
 */
export function NodeView({ node, alive }: NodeViewProps) {
  const { x, y } = nodePosition(node.id);
  const fill = alive ? ROLE_COLORS[node.role] : '#4a4f57';
  const visibleLog = node.log.slice(-LOG_MAX_BLOCKS);
  const logWidth = visibleLog.length * (LOG_BLOCK + LOG_GAP) - LOG_GAP;
  const logStartX = x - logWidth / 2;
  const logY = y + NODE_RADIUS + 10;

  return (
    <g opacity={alive ? 1 : 0.45}>
      <circle
        cx={x}
        cy={y}
        r={NODE_RADIUS}
        fill={fill}
        stroke={node.role === 'leader' ? '#e9f5ee' : '#1c2128'}
        strokeWidth={node.role === 'leader' ? 4 : 2}
      />
      <text x={x} y={y - 14} textAnchor="middle" className="node-id">
        N{node.id}
      </text>
      <text x={x} y={y + 2} textAnchor="middle" className="node-role">
        {alive ? ROLE_LABELS[node.role] : 'crashed'}
      </text>
      <text x={x} y={y + 18} textAnchor="middle" className="node-meta">
        term {node.currentTerm} · commit {node.commitIndex}
      </text>

      {visibleLog.map((entry) => {
        const committed = entry.index <= node.commitIndex;
        const blockX = logStartX + (entry.index - visibleLog[0]!.index) * (LOG_BLOCK + LOG_GAP);
        return (
          <rect
            key={entry.index}
            x={blockX}
            y={logY}
            width={LOG_BLOCK}
            height={LOG_BLOCK}
            rx={1.5}
            fill={termColor(entry.term)}
            stroke={committed ? '#f0f6fc' : 'none'}
            strokeWidth={1.5}
          >
            <title>{`index ${entry.index}, term ${entry.term}${committed ? ' (committed)' : ''}`}</title>
          </rect>
        );
      })}
    </g>
  );
}
