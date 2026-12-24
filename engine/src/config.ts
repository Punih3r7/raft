/** Tunable engine constants, all expressed in ticks. */
export interface EngineConfig {
  /** Number of nodes in the cluster. */
  clusterSize: number;
  /** Inclusive bounds of the randomized election timeout. */
  minElectionTicks: number;
  maxElectionTicks: number;
  /** Ticks between leader heartbeats. */
  heartbeatTicks: number;
}

export const DEFAULT_CONFIG: EngineConfig = {
  clusterSize: 5,
  minElectionTicks: 10,
  maxElectionTicks: 20,
  heartbeatTicks: 3,
};

/** Strict majority needed to win an election or commit an entry. */
export function quorumOf(config: EngineConfig): number {
  return Math.floor(config.clusterSize / 2) + 1;
}
