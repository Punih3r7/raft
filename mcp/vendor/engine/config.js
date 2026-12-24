export const NO_BUGS = {
    skipLogUpToDateCheck: false,
    commitOldTermEntries: false,
};
export const DEFAULT_CONFIG = {
    clusterSize: 5,
    minElectionTicks: 10,
    maxElectionTicks: 20,
    heartbeatTicks: 3,
    bugs: NO_BUGS,
};
/** Strict majority needed to win an election or commit an entry. */
export function quorumOf(config) {
    return Math.floor(config.clusterSize / 2) + 1;
}
