import { useEffect, useRef } from 'react';
import type { HistoryEntry, MarkerKind, TimelineMarker } from './useCluster';
import { RoleLanes } from './RoleLanes';

interface TimelineProps {
  history: readonly HistoryEntry[];
  /** null follows the live run; a number is an index into `history`. */
  cursor: number | null;
  onScrub: (index: number) => void;
  onResumeLive: () => void;
}

export const MARKER_LABELS: Record<MarkerKind, string> = {
  election: 'election',
  leader: 'leader change',
  attack: 'attack',
  violation: 'violation',
};

export const MARKER_GLYPHS: Record<MarkerKind, string> = {
  election: 'E',
  leader: 'L',
  attack: 'A',
  violation: '!',
};

/** Every marker of a run, flattened, with the history index it points at. */
export function flattenMarkers(
  history: readonly HistoryEntry[],
): Array<TimelineMarker & { index: number }> {
  return history.flatMap((entry, index) =>
    entry.markers.map((marker) => ({ ...marker, index })),
  );
}

/**
 * Timeline strip: one cell per recorded tick, with a marker on each tick where
 * something worth seeing happened. Every cell is a button, so the run can be
 * scrubbed from a phone without a drag gesture.
 */
export function Timeline({ history, cursor, onScrub, onResumeLive }: TimelineProps) {
  const markers = flattenMarkers(history);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<number | null>(cursor);
  cursorRef.current = cursor;

  // Pins the strip to the tick being viewed: the newest tick while following
  // the live run, the selected one while scrubbed back. Runs when the run grows,
  // when the view moves, and when the strip is resized, because a narrower
  // strip leaves the previous scroll offset showing the wrong window of ticks.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const pin = () => {
      const index = cursorRef.current;
      if (index === null) {
        scroller.scrollLeft = scroller.scrollWidth;
        return;
      }

      const cell = scroller.querySelectorAll('.tick')[index];
      if (cell instanceof HTMLElement) {
        scroller.scrollLeft = Math.max(0, cell.offsetLeft - scroller.clientWidth / 2);
      }
    };

    pin();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(pin);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [history.length, cursor]);

  if (history.length === 0) {
    return (
      <section className="panel timeline">
        <h2>Timeline</h2>
        <p className="status">No ticks recorded yet. Step or Play to build a run.</p>
      </section>
    );
  }

  const active = cursor === null ? history.length - 1 : cursor;
  const current = history[active];

  return (
    <section className="panel timeline">
      <div className="timeline-head">
        <h2>Timeline</h2>
        <span className="status">
          tick {current?.tick ?? 0} of {history[history.length - 1]?.tick ?? 0}
        </span>
        {cursor !== null && (
          <button type="button" onClick={onResumeLive}>
            Back to live
          </button>
        )}
      </div>

      {/* One scroller for the ticks and the lanes, so they scroll together and
          every lane cell stays under the tick it describes. */}
      <div className="timeline-scroll" ref={scrollerRef}>
        <ol className="timeline-strip" aria-label="Recorded ticks, click to scrub">
          {history.map((entry, index) => (
            <li key={entry.tick}>
              <button
                type="button"
                className={index === active ? 'tick on' : 'tick'}
                aria-current={index === active ? 'step' : undefined}
                onClick={() => onScrub(index)}
                title={`tick ${entry.tick}${
                  entry.markers.length > 0
                    ? `: ${entry.markers.map((marker) => marker.label).join('; ')}`
                    : ''
                }`}
              >
                <span className="tick-number">{entry.tick}</span>
                <span className="tick-marks">
                  {entry.markers.map((marker, markerIndex) => (
                    <span key={markerIndex} className={`mark ${marker.kind}`}>
                      {MARKER_GLYPHS[marker.kind]}
                    </span>
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ol>

        <RoleLanes history={history} />
      </div>

      <ul className="marker-list">
        {markers.length === 0 && <li className="status">No events recorded.</li>}
        {markers.map((marker, index) => (
          <li key={`${marker.tick}-${marker.kind}-${index}`}>
            <button type="button" onClick={() => onScrub(marker.index)}>
              <span className={`mark ${marker.kind}`}>{MARKER_GLYPHS[marker.kind]}</span>
              <span className="marker-tick">t{marker.tick}</span>
              <span className="marker-label">{marker.label}</span>
            </button>
          </li>
        ))}
      </ul>

      <ul className="legend" aria-label="Timeline marker key">
        {(Object.keys(MARKER_LABELS) as MarkerKind[]).map((kind) => (
          <li key={kind}>
            <span className={`mark ${kind}`}>{MARKER_GLYPHS[kind]}</span>
            {MARKER_LABELS[kind]}
          </li>
        ))}
      </ul>
    </section>
  );
}
