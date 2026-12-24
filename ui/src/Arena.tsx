import type { InFlight } from '../../engine/src/network';
import type { NodeId, NodeState } from '../../engine/src/types';
import { VIEW_HEIGHT, VIEW_WIDTH, nodePosition } from '../theme';
import { MessageDots } from './MessageDots';
import { NodeView } from './NodeView';

interface ArenaProps {
  nodes: readonly NodeState[];
  alive: readonly boolean[];
  messages: readonly InFlight[];
  tick: number;
}

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

export function Arena({ nodes, alive, messages, tick }: ArenaProps) {
  return (
    <svg
      className="arena"
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label="Raft cluster ring"
    >
      <circle
        cx={VIEW_WIDTH / 2}
        cy={VIEW_HEIGHT / 2}
        r={215}
        fill="none"
        stroke="#30363d"
        strokeWidth={1.5}
        strokeDasharray="4 6"
      />

      <g>
        {ALL_IDS.map((id) => {
          const from = nodePosition(id);
          return ALL_IDS.filter((other) => other > id).map((other) => {
            const to = nodePosition(other);
            return (
              <line
                key={`${id}-${other}`}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke="#21262d"
                strokeWidth={1}
              />
            );
          });
        })}
      </g>

      <MessageDots messages={messages} tick={tick} />

      {nodes.map((node) => (
        <NodeView key={node.id} node={node} alive={alive[node.id] ?? false} />
      ))}
    </svg>
  );
}
