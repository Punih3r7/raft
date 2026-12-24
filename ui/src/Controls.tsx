import { useState } from 'react';
import type { NodeId } from '../../engine/src/types';
import { SPEED_OPTIONS, type Frame } from './useCluster';

interface ControlsProps {
  frame: Frame;
  playing: boolean;
  ticksPerSecond: number;
  onTogglePlay: () => void;
  onStep: () => void;
  onReset: () => void;
  onSpeedChange: (ticksPerSecond: number) => void;
  onSubmit: (key: string, value: number) => void;
  onCrash: (id: NodeId) => void;
  onRestart: (id: NodeId) => void;
}

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

export function Controls({
  frame,
  playing,
  ticksPerSecond,
  onTogglePlay,
  onStep,
  onReset,
  onSpeedChange,
  onSubmit,
  onCrash,
  onRestart,
}: ControlsProps) {
  const [writes, setWrites] = useState(0);

  return (
    <div className="controls">
      <div className="control-row">
        <button type="button" onClick={onTogglePlay}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" onClick={onStep} disabled={playing}>
          Step
        </button>
        <button type="button" onClick={onReset}>
          Reset
        </button>

        <label className="speed">
          Speed
          <select
            value={ticksPerSecond}
            onChange={(event) => onSpeedChange(Number(event.target.value))}
          >
            {SPEED_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option} tick{option === 1 ? '' : 's'}/s
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="control-row">
        <button
          type="button"
          onClick={() => {
            setWrites((count) => count + 1);
            onSubmit(`k${writes}`, writes);
          }}
        >
          Write
        </button>
        <span className="status">
          tick {frame.tick} · leader {frame.leader === null ? 'none' : `N${frame.leader}`} ·
          in flight {frame.messages.length}
        </span>
      </div>

      <div className="control-row node-buttons">
        {ALL_IDS.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => (frame.alive[id] ? onCrash(id) : onRestart(id))}
          >
            {frame.alive[id] ? `Kill N${id}` : `Revive N${id}`}
          </button>
        ))}
      </div>
    </div>
  );
}
