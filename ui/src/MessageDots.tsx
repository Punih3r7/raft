import type { InFlight } from '../../engine/src/network';
import { MESSAGE_COLORS, nodePosition } from '../theme';

interface MessageDotsProps {
  messages: readonly InFlight[];
  tick: number;
}

/**
 * One animated dot per in-flight message, travelling from sender to receiver.
 * The motion repeats so a message queued across several ticks stays visible.
 */
export function MessageDots({ messages, tick }: MessageDotsProps) {
  return (
    <g>
      {messages.map((item, index) => {
        const from = nodePosition(item.message.from);
        const to = nodePosition(item.message.to);
        const path = `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
        const color = MESSAGE_COLORS[item.message.type] ?? '#c9d1d9';
        // Later messages on the same link start further along, so they do not overlap.
        const offset = ((index % 5) * 0.18).toFixed(2);
        const remaining = Math.max(item.deliverAt - tick, 1);

        return (
          <g key={`${item.message.from}-${item.message.to}-${item.message.type}-${item.deliverAt}-${index}`}>
            <path id={`link-${index}`} d={path} fill="none" stroke="none" />
            <circle r={4.5} fill={color}>
              <animateMotion dur={`${0.5 + remaining * 0.15}s`} repeatCount="indefinite" begin={`${offset}s`}>
                <mpath href={`#link-${index}`} />
              </animateMotion>
              <title>{`${item.message.type} N${item.message.from} → N${item.message.to}, term ${item.message.term}, delivers at tick ${item.deliverAt}`}</title>
            </circle>
          </g>
        );
      })}
    </g>
  );
}
