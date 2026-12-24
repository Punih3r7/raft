/**
 * Per-tick invariant checker.
 *
 * Checks four Raft safety properties against the whole cluster state. The
 * checker keeps its own history (which node led which term, which entries have
 * ever been committed), because the properties are about the whole run and not
 * a single snapshot.
 */
export function createChecker() {
    return { leadersByTerm: new Map(), committed: new Map(), committedInTerm: new Map() };
}
function sameEntry(a, b) {
    return a.term === b.term && a.index === b.index && JSON.stringify(a.command) === JSON.stringify(b.command);
}
function describe(entry) {
    return `index ${entry.index} term ${entry.term} command ${JSON.stringify(entry.command)}`;
}
function checkOneLeaderPerTerm(nodes, checker, report) {
    for (const node of nodes) {
        if (node.role !== 'leader')
            continue;
        const known = checker.leadersByTerm.get(node.currentTerm);
        if (known !== undefined && known !== node.id) {
            report('oneLeaderPerTerm', `term ${node.currentTerm} has leaders ${known} and ${node.id}`);
            continue;
        }
        checker.leadersByTerm.set(node.currentTerm, node.id);
    }
}
function checkLogMatching(nodes, report) {
    for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
            const a = nodes[i];
            const b = nodes[j];
            const shared = Math.min(a.log.length, b.log.length);
            for (let index = 1; index <= shared; index += 1) {
                const entryA = a.log[index - 1];
                const entryB = b.log[index - 1];
                if (entryA.term !== entryB.term)
                    continue;
                // Same index and term: everything up to here must be identical.
                for (let prefix = 1; prefix <= index; prefix += 1) {
                    const prefixA = a.log[prefix - 1];
                    const prefixB = b.log[prefix - 1];
                    if (!sameEntry(prefixA, prefixB)) {
                        report('logMatching', `nodes ${a.id} and ${b.id} agree on index ${index} term ${entryA.term} but differ at index ${prefix}: ${describe(prefixA)} vs ${describe(prefixB)}`);
                        break;
                    }
                }
                break;
            }
        }
    }
}
function checkStateMachineSafety(nodes, checker, report) {
    for (const node of nodes) {
        const committedCount = Math.min(node.commitIndex, node.log.length);
        for (let index = 1; index <= committedCount; index += 1) {
            const entry = node.log[index - 1];
            const known = checker.committed.get(index);
            if (known === undefined) {
                checker.committed.set(index, entry);
                continue;
            }
            if (!sameEntry(known, entry)) {
                report('stateMachineSafety', `node ${node.id} committed ${describe(entry)} but ${describe(known)} was already committed at that index`);
            }
        }
    }
}
/**
 * Records, for every index a leader has committed, the earliest term in which
 * that commitment was observed.
 */
function recordCommitTerms(nodes, checker) {
    for (const node of nodes) {
        if (node.role !== 'leader')
            continue;
        const committedCount = Math.min(node.commitIndex, node.log.length);
        for (let index = 1; index <= committedCount; index += 1) {
            const known = checker.committedInTerm.get(index);
            if (known === undefined || node.currentTerm < known) {
                checker.committedInTerm.set(index, node.currentTerm);
            }
        }
    }
}
function checkLeaderCompleteness(nodes, checker, report) {
    for (const [index, entry] of checker.committed) {
        const commitTerm = checker.committedInTerm.get(index) ?? entry.term;
        for (const [term, leaderId] of checker.leadersByTerm) {
            if (term <= commitTerm)
                continue;
            const leader = nodes.find((node) => node.id === leaderId);
            if (!leader)
                continue;
            const held = leader.log[index - 1];
            if (!held || held.term !== entry.term) {
                report('leaderCompleteness', `entry committed at ${describe(entry)} in term ${commitTerm} is missing from the log of node ${leaderId}, leader of term ${term}`);
            }
        }
    }
}
/**
 * Runs every invariant against the current node states and returns the
 * violations found this tick. History is updated as a side effect.
 */
export function checkInvariants(nodes, checker, tick, seed) {
    const violations = [];
    const report = (invariant, detail) => {
        violations.push({ tick, seed, invariant, detail });
    };
    checkOneLeaderPerTerm(nodes, checker, report);
    checkLogMatching(nodes, report);
    checkStateMachineSafety(nodes, checker, report);
    recordCommitTerms(nodes, checker);
    checkLeaderCompleteness(nodes, checker, report);
    return violations;
}
