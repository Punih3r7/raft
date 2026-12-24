/**
 * Deterministic 5-node Raft cluster.
 *
 * A cluster is driven only by `tick()`, which advances the virtual clock by
 * one step: messages due this tick are delivered, every live node processes
 * its inbox, and its outgoing messages are queued on the simulated network.
 * All randomness comes from the single seeded RNG, and all iteration follows
 * ascending node id, so the same seed and the same operator actions always
 * produce the same run.
 */

import { DEFAULT_CONFIG, type EngineConfig } from './config';
import {
  createNetwork,
  deliver,
  dropMessagesFrom,
  healAll,
  partition,
  send,
  type InFlight,
  type Link,
  type NetworkConfig,
  type NetworkState,
} from './network';
import { checkInvariants, createChecker, type CheckerState, type Violation } from './invariants';
import { appendCommand, createNode, stepNode } from './node';
import { createRng, nextInt, type RngState } from './rng';
import type { Command, Message, NodeId, NodeState } from './types';

export interface ClusterOptions {
  seed: number;
  config?: EngineConfig;
  network?: NetworkConfig;
}

export class Cluster {
  readonly seed: number;
  readonly config: EngineConfig;
  private readonly rng: RngState;
  private readonly network: NetworkState;
  protected readonly nodes: NodeState[];
  private readonly alive: boolean[];
  private readonly checker: CheckerState;
  private readonly foundViolations: Violation[] = [];
  private currentTick = 0;

  constructor(options: ClusterOptions) {
    this.seed = options.seed;
    this.config = options.config ?? DEFAULT_CONFIG;
    this.rng = createRng(options.seed);
    this.network = createNetwork(options.network);
    this.checker = createChecker();
    this.nodes = [];
    this.alive = [];

    for (let id = 0; id < this.config.clusterSize; id += 1) {
      this.nodes.push(createNode(id as NodeId, this.rng, this.config));
      this.alive.push(true);
    }
  }

  get tick(): number {
    return this.currentTick;
  }

  /** Deep copy of a node's state; safe for assertions and snapshots. */
  node(id: NodeId): NodeState {
    return structuredClone(this.nodes[id] as NodeState);
  }

  isAlive(id: NodeId): boolean {
    return this.alive[id] as boolean;
  }

  /** Probability that a newly sent message is dropped. */
  get dropRate(): number {
    return this.network.config.dropRate;
  }

  /** Links currently blocked by a partition, as [smaller, larger] pairs. */
  blockedLinks(): Link[] {
    return this.network.blocked.map(([a, b]) => [a, b]);
  }

  /** The single current leader, or null when there is none (or a split vote). */
  leader(): NodeId | null {
    const leaders: NodeId[] = [];
    for (let id = 0; id < this.nodes.length; id += 1) {
      if (this.alive[id] && (this.nodes[id] as NodeState).role === 'leader') {
        leaders.push(id as NodeId);
      }
    }
    return leaders.length === 1 ? (leaders[0] as NodeId) : null;
  }

  /** Appends a client command on the current leader. */
  submit(command: Command): void {
    const leader = this.leader();
    if (leader === null) throw new Error('no leader to accept the command');
    this.nodes[leader] = appendCommand(this.nodes[leader] as NodeState, command);
  }

  /** Stops a node. Its term, vote and log are preserved for a later restart. */
  crash(id: NodeId): void {
    this.alive[id] = false;
    dropMessagesFrom(this.network, id);
  }

  /**
   * Brings a crashed node back as a follower, keeping its term, vote and log.
   * Its election timer restarts from the current tick.
   */
  restart(id: NodeId): void {
    if (this.alive[id]) return;
    const node = this.nodes[id] as NodeState;
    node.role = 'follower';
    node.votesGranted = [];
    node.electionDeadline =
      this.currentTick +
      nextInt(this.rng, this.config.minElectionTicks, this.config.maxElectionTicks);
    this.alive[id] = true;
  }

  /** Cuts traffic between two groups of nodes. */
  partition(a: readonly NodeId[], b: readonly NodeId[]): void {
    partition(this.network, a, b);
  }

  /** Removes every partition. */
  heal(): void {
    healAll(this.network);
  }

  /** Sets the probability that a newly sent message is dropped. */
  setDropRate(dropRate: number): void {
    this.network.config.dropRate = dropRate;
  }

  /** Advances the simulation by one tick. */
  step(): void {
    this.currentTick += 1;
    const tick = this.currentTick;

    const delivered = deliver(this.network, tick, (id) => this.isAlive(id));
    const inbox = new Map<NodeId, Message[]>();
    for (let id = 0; id < this.nodes.length; id += 1) {
      inbox.set(id as NodeId, []);
    }
    for (const message of delivered) {
      (inbox.get(message.to) as Message[]).push(message);
    }

    for (let id = 0; id < this.nodes.length; id += 1) {
      if (!this.alive[id]) continue;
      const result = stepNode(this.nodes[id] as NodeState, {
        tick,
        messages: inbox.get(id as NodeId) as Message[],
        rng: this.rng,
        config: this.config,
      });
      this.nodes[id] = result.node;
      for (const message of result.messages) {
        send(this.network, message, tick, this.rng);
      }
    }

    // Crashed nodes are included: their frozen state is still part of the
    // cluster's history and must not violate any property.
    const violations = checkInvariants(this.nodes, this.checker, tick, this.seed);
    this.foundViolations.push(...violations);
  }

  /** Messages currently queued on the network, with their delivery ticks. */
  messages(): InFlight[] {
    return this.network.inFlight.map((item) => ({
      message: structuredClone(item.message),
      deliverAt: item.deliverAt,
    }));
  }

  /** Every invariant violation observed so far, in tick order. */
  violations(): Violation[] {
    return this.foundViolations.map((violation) => ({ ...violation }));
  }

  /** Advances the simulation by `ticks` steps. */
  tickFor(ticks: number): void {
    for (let i = 0; i < ticks; i += 1) this.step();
  }

  /**
   * Stable, comparable view of the whole run: every node's state plus the
   * network queue. Two clusters with the same seed and actions produce equal
   * snapshots.
   */
  snapshot(): { tick: number; nodes: NodeState[]; alive: boolean[]; inFlight: number } {
    return {
      tick: this.currentTick,
      nodes: this.nodes.map((node) => structuredClone(node)),
      alive: [...this.alive],
      inFlight: this.network.inFlight.length,
    };
  }
}
