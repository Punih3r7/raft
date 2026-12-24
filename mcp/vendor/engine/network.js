/**
 * Simulated network between cluster nodes.
 *
 * Messages are queued with a delivery tick and released when that tick
 * arrives. All randomness comes from the caller-supplied seeded RNG and all
 * iteration order is fixed, so the same seed always produces the same
 * deliveries.
 */
import { nextBool, nextInt } from './rng';
export const DEFAULT_NETWORK_CONFIG = {
    latencyTicks: 1,
    maxJitterTicks: 0,
    dropRate: 0,
};
export function createNetwork(config = DEFAULT_NETWORK_CONFIG) {
    return { config: { ...config }, inFlight: [], blocked: [] };
}
function linkKey(a, b) {
    return a < b ? `${a}-${b}` : `${b}-${a}`;
}
function isBlocked(network, a, b) {
    const key = linkKey(a, b);
    return network.blocked.some(([x, y]) => linkKey(x, y) === key);
}
/** Blocks traffic in both directions between every node of `a` and every node of `b`. */
export function partition(network, a, b) {
    for (const from of a) {
        for (const to of b) {
            if (from === to)
                continue;
            const pair = from < to ? [from, to] : [to, from];
            if (!isBlocked(network, pair[0], pair[1]))
                network.blocked.push(pair);
        }
    }
    network.blocked.sort((p, q) => linkKey(p[0], p[1]).localeCompare(linkKey(q[0], q[1])));
}
/** Removes every partition, restoring full connectivity. */
export function healAll(network) {
    network.blocked = [];
}
/**
 * Queues a message if it survives the drop roll and the partition check.
 * Returns true when the message was queued.
 */
export function send(network, message, tick, rng) {
    if (isBlocked(network, message.from, message.to))
        return false;
    if (!nextBool(rng, network.config.dropRate)) {
        const delay = network.config.latencyTicks + nextInt(rng, 0, network.config.maxJitterTicks);
        network.inFlight.push({ message, deliverAt: tick + delay });
        return true;
    }
    return false;
}
/**
 * Releases every message due at `tick`, in send order.
 *
 * `isAlive` is consulted for both ends at delivery time: a message is
 * discarded when its sender or receiver is down, or when a partition was
 * created while it was in flight.
 */
export function deliver(network, tick, isAlive) {
    const due = [];
    const remaining = [];
    for (const item of network.inFlight) {
        if (item.deliverAt > tick) {
            remaining.push(item);
            continue;
        }
        const { from, to } = item.message;
        if (isAlive(from) && isAlive(to) && !isBlocked(network, from, to)) {
            due.push(item.message);
        }
    }
    network.inFlight = remaining;
    return due;
}
/** Drops every queued message; used when a node is crashed. */
export function dropMessagesFrom(network, id) {
    network.inFlight = network.inFlight.filter((item) => item.message.from !== id);
}
