import { DEFAULT_CONFIG } from '../../engine/src/config';
import type { InFlight, Link } from '../../engine/src/network';
import type { NodeId, NodeState } from '../../engine/src/types';
import {
  DIVERGED_COLOR,
  STATUS_COLORS,
  STATUS_LABELS,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  nodePosition,
} from './theme';
import { MessageDots } from './MessageDots';
import { NodeView } from './NodeView';

interface ArenaProps {
  nodes: readonly NodeState[];
  alive: readonly boolean[];
  messages: readonly InFlight[];
  blockedLinks: readonly Link[];
  tick: number;
  /** When true, message dots sit still on their links instead of travelling. */
  reducedMotion: boolean;
}

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

function isBlocked(links: readonly Link[], a: NodeId, b: NodeId): boolean {
  return links.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

export function Arena({
  nodes,
  alive,
  messages,
  blockedLinks,
  tick,
  reducedMotion,
}: ArenaProps) {
  const leader = nodes.find((node) => node.role === 'leader' && alive[node.id]);
  const leaderEntries = leader ? leader.log : null;

  return (
    <div className="panel arena-panel">
      <svg
        className="arena"
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        role="img"
        aria-label={`Raft cluster at tick ${tick}. ${nodes
          .map((node) => `N${node.id} ${alive[node.id] ? node.role : 'down'} term ${node.currentTerm}`)
          .join(', ')}.`}
      >
        {/* Every node pair, drawn as a faint mesh; cut links are dashed and dim. */}
        <g>
          {ALL_IDS.map((id) => {
            const from = nodePosition(id);
            return ALL_IDS.filter((other) => other > id).map((other) => {
              const to = nodePosition(other);
              const blocked = isBlocked(blockedLinks, id, other);
              return (
                <line
                  key={`${id}-${other}`}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={blocked ? '#5b2b33' : '#1f2a36'}
                  strokeWidth={blocked ? 1.5 : 1}
                  strokeDasharray={blocked ? '3 5' : undefined}
                >
                  {blocked && <title>{`N${id} to N${other} is cut`}</title>}
                </line>
              );
            });
          })}
        </g>

        <MessageDots messages={messages} tick={tick} reducedMotion={reducedMotion} />

        {nodes.map((node) => (
          <NodeView
            key={node.id}
            node={node}
            alive={alive[node.id] ?? false}
            tick={tick}
            minElectionTicks={DEFAULT_CONFIG.minElectionTicks}
            maxElectionTicks={DEFAULT_CONFIG.maxElectionTicks}
            leaderEntries={leaderEntries}
          />
        ))}
      </svg>

      <ul className="legend" aria-label="Legend">
        {(Object.keys(STATUS_COLORS) as Array<keyof typeof STATUS_COLORS>).map((status) => (
          <li key={status}>
            <span className="swatch" style={{ background: STATUS_COLORS[status] }} />
            {STATUS_LABELS[status]}
          </li>
        ))}
        <li>
          <span className="swatch ring" style={{ borderColor: DIVERGED_COLOR }} />
          differs from leader
        </li>
        <li>
          <span className="swatch arc" /> election timeout
        </li>
      </ul>
    </div>
  );
}
