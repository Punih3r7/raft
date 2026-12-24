/**
 * Deliberate Raft bugs, used to prove the invariant checker can actually
 * catch them. Both default to false and must stay off in real runs.
 */
export interface PlantedBugs {
  /** Grant votes without checking that the candidate's log is up to date. */
  skipLogUpToDateCheck: boolean;
  /** Commit entries from older terms on replica count alone. */
  commitOldTermEntries: boolean;
}

export const NO_BUGS: PlantedBugs = {
  skipLogUpToDateCheck: false,
  commitOldTermEntries: false,
};

/** Tunable engine constants, all expressed in ticks. */
export interface EngineConfig {
  /** Number of nodes in the cluster. */
  clusterSize: number;
  /** Inclusive bounds of the randomized election timeout. */
  minElectionTicks: number;
  maxElectionTicks: number;
  /** Ticks between leader heartbeats. */
  heartbeatTicks: number;
  /** Planted bugs, off by default. */
  bugs?: PlantedBugs;
}

export const DEFAULT_CONFIG: EngineConfig = {
  clusterSize: 5,
  minElectionTicks: 10,
  maxElectionTicks: 20,
  heartbeatTicks: 3,
  bugs: NO_BUGS,
};

/** Strict majority needed to win an election or commit an entry. */
export function quorumOf(config: EngineConfig): number {
  return Math.floor(config.clusterSize / 2) + 1;
}
