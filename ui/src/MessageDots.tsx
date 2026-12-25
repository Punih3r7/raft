import type { InFlight } from '../../engine/src/network';
import { MESSAGE_COLORS, nodePosition } from './theme';

interface MessageDotsProps {
  messages: readonly InFlight[];
  tick: number;
  /** When true the dots are drawn still, part-way along their link. */
  reducedMotion: boolean;
}

/**
 * One dot per in-flight message, travelling from sender to receiver.
 *
 * With reduced motion the dots are drawn at a fixed point on the link instead
 * of animating, so the same information is available without movement.
 */
export function MessageDots({ messages, tick, reducedMotion }: MessageDotsProps) {
  return (
    <g>
      {messages.map((item, index) => {
        const from = nodePosition(item.message.from);
        const to = nodePosition(item.message.to);
        const color = MESSAGE_COLORS[item.message.type] ?? '#c9d1d9';
        const remaining = Math.max(item.deliverAt - tick, 1);
        const title = `${item.message.type} N${item.message.from} to N${item.message.to}, term ${item.message.term}, delivers at tick ${item.deliverAt}`;

        if (reducedMotion) {
          // Spread still dots along the link so several on one link stay visible.
          const along = 0.3 + ((index % 4) * 0.15);
          return (
            <circle
              key={`${item.message.from}-${item.message.to}-${item.message.type}-${item.deliverAt}-${index}`}
              cx={from.x + (to.x - from.x) * along}
              cy={from.y + (to.y - from.y) * along}
              r={3.5}
              fill={color}
            >
              <title>{title}</title>
            </circle>
          );
        }

        const path = `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
        // Later messages on the same link start further along, so they do not overlap.
        const offset = ((index % 5) * 0.18).toFixed(2);

        return (
          <g key={`${item.message.from}-${item.message.to}-${item.message.type}-${item.deliverAt}-${index}`}>
            <path id={`link-${index}`} d={path} fill="none" stroke="none" />
            <circle r={3.5} fill={color}>
              <animateMotion
                dur={`${0.5 + remaining * 0.15}s`}
                repeatCount="indefinite"
                begin={`${offset}s`}
              >
                <mpath href={`#link-${index}`} />
              </animateMotion>
              <title>{title}</title>
            </circle>
          </g>
        );
      })}
    </g>
  );
}
