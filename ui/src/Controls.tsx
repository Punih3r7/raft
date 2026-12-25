import { useState } from 'react';
import type { ChaosAction, ChaosResult } from '../../engine/src/chaos';
import type { NodeId } from '../../engine/src/types';
import { SPEED_OPTIONS, type Frame } from './useCluster';

interface ControlsProps {
  frame: Frame;
  playing: boolean;
  ticksPerSecond: number;
  groupA: readonly NodeId[];
  dropRate: number;
  lastResult: ChaosResult | null;
  /** Human chaos actions are only accepted in Human mode. */
  humanControlsEnabled: boolean;
  /** True while the timeline is scrubbed back, so actions are refused. */
  scrubbed: boolean;
  onTogglePlay: () => void;
  onStep: () => void;
  onReset: () => void;
  onSpeedChange: (ticksPerSecond: number) => void;
  onAction: (action: ChaosAction) => void;
}

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

export function Controls({
  frame,
  playing,
  ticksPerSecond,
  groupA,
  dropRate,
  lastResult,
  humanControlsEnabled,
  scrubbed,
  onTogglePlay,
  onStep,
  onReset,
  onSpeedChange,
  onAction,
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

  const groupB = ALL_IDS.filter((id) => !groupA.includes(id));
  const canAct = humanControlsEnabled && !scrubbed;

  return (
    <div className="panel controls">
      <h2>Transport</h2>
      <div className="control-row">
        <button type="button" className="primary" onClick={onTogglePlay}>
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

      <h2>Chaos</h2>

      {!humanControlsEnabled && (
        <p className="status">
          An attacker is driving the cluster in this mode. Switch to Human to act by hand.
        </p>
      )}
      {humanControlsEnabled && scrubbed && (
        <p className="status">
          Viewing a recorded tick. Choose “Back to live” on the timeline to act again.
        </p>
      )}

      <div className="control-row">
        <button
          type="button"
          disabled={!canAct}
          onClick={() => {
            setWrites((count) => count + 1);
            onAction({ type: 'client_write', key: `k${writes}`, value: writes });
          }}
        >
          Send command to leader
        </button>
        <span className="status">
          tick {frame.tick} · leader {frame.leader === null ? 'none' : `N${frame.leader}`} · in
          flight {frame.messages.length}
        </span>
      </div>

      <div className="control-row node-buttons">
        {ALL_IDS.map((id) => (
          <button
            key={id}
            type="button"
            disabled={!canAct}
            onClick={() =>
              onAction({ type: frame.alive[id] ? 'kill_node' : 'revive_node', node: id })
            }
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
          disabled={!canAct || selected.length === 0}
          onClick={() =>
            onAction({
              type: 'partition',
              groups: [selected, ALL_IDS.filter((id) => !selected.includes(id))],
            })
          }
        >
          Partition
        </button>
        <button
          type="button"
          onClick={() => onAction({ type: 'heal' })}
          disabled={!canAct || groupA.length === 0}
        >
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
            disabled={!canAct}
            value={Math.round(dropRate * 100)}
            onChange={(event) =>
              onAction({ type: 'set_drop_rate', dropRate: Number(event.target.value) / 100 })
            }
          />
        </label>
        <span className="status">
          {groupA.length === 0
            ? 'no partition'
            : `partitioned: [${groupA.join(', ')}] | [${groupB.join(', ')}]`}
        </span>
      </div>

      <div className="control-row">
        <span className={lastResult && !lastResult.ok ? 'status error' : 'status'}>
          {lastResult === null
            ? 'no action yet'
            : lastResult.ok
              ? `last action: ${lastResult.type} ok`
              : `last action: ${lastResult.type} failed — ${lastResult.error}`}
        </span>
      </div>
    </div>
  );
}
