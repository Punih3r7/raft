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
import { DEFAULT_CONFIG } from './config';
import { createNetwork, deliver, dropMessagesFrom, healAll, partition, send, } from './network';
import { checkInvariants, createChecker } from './invariants';
import { appendCommand, createNode, stepNode } from './node';
import { createRng, nextInt } from './rng';
export class Cluster {
    seed;
    config;
    rng;
    network;
    nodes;
    alive;
    checker;
    foundViolations = [];
    currentTick = 0;
    constructor(options) {
        this.seed = options.seed;
        this.config = options.config ?? DEFAULT_CONFIG;
        this.rng = createRng(options.seed);
        this.network = createNetwork(options.network);
        this.checker = createChecker();
        this.nodes = [];
        this.alive = [];
        for (let id = 0; id < this.config.clusterSize; id += 1) {
            this.nodes.push(createNode(id, this.rng, this.config));
            this.alive.push(true);
        }
    }
    get tick() {
        return this.currentTick;
    }
    /** Deep copy of a node's state; safe for assertions and snapshots. */
    node(id) {
        return structuredClone(this.nodes[id]);
    }
    isAlive(id) {
        return this.alive[id];
    }
    /** Probability that a newly sent message is dropped. */
    get dropRate() {
        return this.network.config.dropRate;
    }
    /** Links currently blocked by a partition, as [smaller, larger] pairs. */
    blockedLinks() {
        return this.network.blocked.map(([a, b]) => [a, b]);
    }
    /** The single current leader, or null when there is none (or a split vote). */
    leader() {
        const leaders = [];
        for (let id = 0; id < this.nodes.length; id += 1) {
            if (this.alive[id] && this.nodes[id].role === 'leader') {
                leaders.push(id);
            }
        }
        return leaders.length === 1 ? leaders[0] : null;
    }
    /** Appends a client command on the current leader. */
    submit(command) {
        const leader = this.leader();
        if (leader === null)
            throw new Error('no leader to accept the command');
        this.nodes[leader] = appendCommand(this.nodes[leader], command);
    }
    /** Stops a node. Its term, vote and log are preserved for a later restart. */
    crash(id) {
        this.alive[id] = false;
        dropMessagesFrom(this.network, id);
    }
    /**
     * Brings a crashed node back as a follower, keeping its term, vote and log.
     * Its election timer restarts from the current tick.
     */
    restart(id) {
        if (this.alive[id])
            return;
        const node = this.nodes[id];
        node.role = 'follower';
        node.votesGranted = [];
        node.electionDeadline =
            this.currentTick +
                nextInt(this.rng, this.config.minElectionTicks, this.config.maxElectionTicks);
        this.alive[id] = true;
    }
    /** Cuts traffic between two groups of nodes. */
    partition(a, b) {
        partition(this.network, a, b);
    }
    /** Removes every partition. */
    heal() {
        healAll(this.network);
    }
    /** Sets the probability that a newly sent message is dropped. */
    setDropRate(dropRate) {
        this.network.config.dropRate = dropRate;
    }
    /** Advances the simulation by one tick. */
    step() {
        this.currentTick += 1;
        const tick = this.currentTick;
        const delivered = deliver(this.network, tick, (id) => this.isAlive(id));
        const inbox = new Map();
        for (let id = 0; id < this.nodes.length; id += 1) {
            inbox.set(id, []);
        }
        for (const message of delivered) {
            inbox.get(message.to).push(message);
        }
        for (let id = 0; id < this.nodes.length; id += 1) {
            if (!this.alive[id])
                continue;
            const result = stepNode(this.nodes[id], {
                tick,
                messages: inbox.get(id),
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
    messages() {
        return this.network.inFlight.map((item) => ({
            message: structuredClone(item.message),
            deliverAt: item.deliverAt,
        }));
    }
    /** Every invariant violation observed so far, in tick order. */
    violations() {
        return this.foundViolations.map((violation) => ({ ...violation }));
    }
    /** Advances the simulation by `ticks` steps. */
    tickFor(ticks) {
        for (let i = 0; i < ticks; i += 1)
            this.step();
    }
    /**
     * Stable, comparable view of the whole run: every node's state plus the
     * network queue. Two clusters with the same seed and actions produce equal
     * snapshots.
     */
    snapshot() {
        return {
            tick: this.currentTick,
            nodes: this.nodes.map((node) => structuredClone(node)),
            alive: [...this.alive],
            inFlight: this.network.inFlight.length,
        };
    }
}
