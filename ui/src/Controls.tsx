import { useState } from 'react';
import type { NodeId } from '../../engine/src/types';
import { SPEED_OPTIONS, type Frame } from './useCluster';

interface ControlsProps {
  frame: Frame;
  playing: boolean;
  ticksPerSecond: number;
  groupA: readonly NodeId[];
  dropRate: number;
  onTogglePlay: () => void;
  onStep: () => void;
  onReset: () => void;
  onSpeedChange: (ticksPerSecond: number) => void;
  onSubmit: (key: string, value: number) => void;
  onCrash: (id: NodeId) => void;
  onRestart: (id: NodeId) => void;
  onPartition: (groupA: readonly NodeId[]) => void;
  onHeal: () => void;
  onDropRateChange: (rate: number) => void;
}

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

export function Controls({
  frame,
  playing,
  ticksPerSecond,
  groupA,
  dropRate,
  onTogglePlay,
  onStep,
  onReset,
  onSpeedChange,
  onSubmit,
  onCrash,
  onRestart,
  onPartition,
  onHeal,
  onDropRateChange,
}: ControlsProps) {
  const [writes, setWrites] = useState(0);
  const [selected, setSelected] = useState<readonly NodeId[]>([0, 1]);

  const toggleSelected = (id: NodeId) => {
    setSelected((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : ([...current, id].sort((a, b) => a - b) as NodeId[]),
    );
  };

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
          disabled={frame.leader === null}
        >
          Send command to leader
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

      <div className="control-row">
        <span className="group-label">Group A</span>
        {ALL_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className={selected.includes(id) ? 'toggle on' : 'toggle'}
            aria-pressed={selected.includes(id)}
            onClick={() => toggleSelected(id)}
          >
            N{id}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onPartition(selected)}
          disabled={selected.length === 0}
        >
          Partition
        </button>
        <button type="button" onClick={onHeal} disabled={groupA.length === 0}>
          Heal
        </button>
      </div>

      <div className="control-row">
        <label className="slider">
          Drop rate {Math.round(dropRate * 100)}%
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(dropRate * 100)}
            onChange={(event) => onDropRateChange(Number(event.target.value) / 100)}
          />
        </label>
        <span className="status">
          {groupA.length === 0
            ? 'no partition'
            : `partitioned: [${groupA.join(', ')}] | [${ALL_IDS.filter((id) => !groupA.includes(id)).join(', ')}]`}
        </span>
      </div>
    </div>
  );
}
