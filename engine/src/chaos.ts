/**
 * Typed chaos actions.
 *
 * One discriminated union covers every operator action the UI buttons and the
 * MCP server can take. `applyAction` validates the action, mutates the cluster
 * and returns a plain, JSON-serializable result object — never a throw — so a
 * caller can report a failure without a try/catch.
 */

import type { Cluster } from './cluster';
import type { NodeId, Role } from './types';

export type KillNodeAction = { type: 'kill_node'; node: NodeId };
export type ReviveNodeAction = { type: 'revive_node'; node: NodeId };
export type PartitionAction = { type: 'partition'; groups: readonly (readonly NodeId[])[] };
export type HealAction = { type: 'heal' };
export type SetDropRateAction = { type: 'set_drop_rate'; dropRate: number };
export type ClientWriteAction = { type: 'client_write'; key: string; value: number };
export type GetStateAction = { type: 'get_state' };

export type ChaosAction =
  | KillNodeAction
  | ReviveNodeAction
  | PartitionAction
  | HealAction
  | SetDropRateAction
  | ClientWriteAction
  | GetStateAction;

export type ChaosActionType = ChaosAction['type'];

/** Roles, terms, commit indexes, log lengths and the leader, as plain JSON. */
export interface NodeSummary {
  id: NodeId;
  alive: boolean;
  role: Role;
  term: number;
  commitIndex: number;
  logLength: number;
  /** Node this one voted for in its current term, if any. */
  votedFor: NodeId | null;
}

export interface ClusterStateSnapshot {
  tick: number;
  seed: number;
  leader: NodeId | null;
  nodes: NodeSummary[];
  dropRate: number;
  blockedLinks: number;
  inFlight: number;
  violations: number;
}

interface BaseResult {
  ok: boolean;
  type: ChaosActionType;
  error?: string;
}

export interface KillNodeResult extends BaseResult {
  type: 'kill_node';
  node: NodeId;
}

export interface ReviveNodeResult extends BaseResult {
  type: 'revive_node';
  node: NodeId;
}

export interface PartitionResult extends BaseResult {
  type: 'partition';
  groups: readonly (readonly NodeId[])[];
}

export interface HealResult extends BaseResult {
  type: 'heal';
}

export interface SetDropRateResult extends BaseResult {
  type: 'set_drop_rate';
  dropRate: number;
}

export interface ClientWriteResult extends BaseResult {
  type: 'client_write';
  leader: NodeId | null;
  index: number;
}

export interface GetStateResult extends BaseResult {
  type: 'get_state';
  state: ClusterStateSnapshot;
}

export type ChaosResult =
  | KillNodeResult
  | ReviveNodeResult
  | PartitionResult
  | HealResult
  | SetDropRateResult
  | ClientWriteResult
  | GetStateResult;

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

function failure<T extends ChaosResult>(type: ChaosActionType, error: string): T {
  return { ok: false, type, error } as T;
}

function isKnownNode(node: unknown): node is NodeId {
  return typeof node === 'number' && Number.isInteger(node) && ALL_IDS.includes(node as NodeId);
}

/** Plain JSON snapshot of the cluster, safe to serialize and send anywhere. */
export function getState(cluster: Cluster): ClusterStateSnapshot {
  return {
    tick: cluster.tick,
    seed: cluster.seed,
    leader: cluster.leader(),
    nodes: ALL_IDS.map((id) => {
      const node = cluster.node(id);
      return {
        id,
        alive: cluster.isAlive(id),
        role: node.role,
        term: node.currentTerm,
        commitIndex: node.commitIndex,
        logLength: node.log.length,
        votedFor: node.votedFor,
      };
    }),
    dropRate: cluster.dropRate,
    blockedLinks: cluster.blockedLinks().length,
    inFlight: cluster.messages().length,
    violations: cluster.violations().length,
  };
}

/** Validates the groups of a partition action. Returns an error or null. */
function validateGroups(groups: readonly (readonly NodeId[])[]): string | null {
  if (!Array.isArray(groups) || groups.length < 2) {
    return 'partition needs at least two groups';
  }
  const seen = new Set<NodeId>();
  for (const group of groups) {
    if (!Array.isArray(group) || group.length === 0) return 'every group must list at least one node';
    for (const node of group) {
      if (!isKnownNode(node)) return `unknown node ${String(node)}`;
      if (seen.has(node)) return `node ${node} appears in more than one group`;
      seen.add(node);
    }
  }
  return null;
}

/**
 * Applies one chaos action to a cluster and returns a result object.
 * Never throws: an invalid action or an action that cannot be applied comes
 * back as `{ ok: false, error }` with the cluster left unchanged.
 */
export function applyAction(cluster: Cluster, action: ChaosAction): ChaosResult {
  switch (action.type) {
    case 'kill_node': {
      if (!isKnownNode(action.node)) return failure('kill_node', `unknown node ${String(action.node)}`);
      cluster.crash(action.node);
      return { ok: true, type: 'kill_node', node: action.node };
    }

    case 'revive_node': {
      if (!isKnownNode(action.node)) {
        return failure('revive_node', `unknown node ${String(action.node)}`);
      }
      cluster.restart(action.node);
      return { ok: true, type: 'revive_node', node: action.node };
    }

    case 'partition': {
      const invalid = validateGroups(action.groups);
      if (invalid) return failure('partition', invalid);
      for (let i = 0; i < action.groups.length; i += 1) {
        for (let j = i + 1; j < action.groups.length; j += 1) {
          cluster.partition(action.groups[i] as readonly NodeId[], action.groups[j] as readonly NodeId[]);
        }
      }
      return { ok: true, type: 'partition', groups: action.groups };
    }

    case 'heal': {
      cluster.heal();
      return { ok: true, type: 'heal' };
    }

    case 'set_drop_rate': {
      const { dropRate } = action;
      if (typeof dropRate !== 'number' || !Number.isFinite(dropRate) || dropRate < 0 || dropRate > 1) {
        return failure('set_drop_rate', 'dropRate must be a number within [0, 1]');
      }
      cluster.setDropRate(dropRate);
      return { ok: true, type: 'set_drop_rate', dropRate };
    }

    case 'client_write': {
      if (typeof action.key !== 'string' || action.key.length === 0) {
        return failure('client_write', 'key must be a non-empty string');
      }
      if (typeof action.value !== 'number' || !Number.isFinite(action.value)) {
        return failure('client_write', 'value must be a finite number');
      }
      const leader = cluster.leader();
      if (leader === null) {
        return failure('client_write', 'no leader to accept the command');
      }
      const index = cluster.node(leader).log.length + 1;
      cluster.submit({ kind: 'set', key: action.key, value: action.value });
      return { ok: true, type: 'client_write', leader, index };
    }

    case 'get_state':
      return { ok: true, type: 'get_state', state: getState(cluster) };

    default:
      return failure(
        (action as { type?: string }).type as ChaosActionType,
        `unknown action type ${String((action as { type?: string }).type)}`,
      );
  }
}
