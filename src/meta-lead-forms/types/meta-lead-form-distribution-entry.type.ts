/**
 * Per-agent lead counters for a Meta form distribution pool.
 */
export type MetaLeadFormDistributionEntry = {
  readonly userId: string;
  readonly leads: readonly string[];
  readonly total: number;
};
