import type { MetaLeadFormDistributionEntry } from '../types/meta-lead-form-distribution-entry.type';

export type MutableMetaLeadFormDistributionEntry = {
  userId: string;
  leads: string[];
  total: number;
};

/**
 * Rebuilds the distribution pool from selected user ids, preserving counters for kept users.
 */
export function mergeLeadsDistribution(input: {
  readonly existing: readonly MetaLeadFormDistributionEntry[];
  readonly userIds: readonly string[];
}): MutableMetaLeadFormDistributionEntry[] {
  const byUserId = new Map(
    input.existing.map((entry) => [entry.userId, entry] as const),
  );
  const seen = new Set<string>();
  const merged: MutableMetaLeadFormDistributionEntry[] = [];
  for (const rawId of input.userIds) {
    const userId = rawId.trim();
    if (userId.length === 0 || seen.has(userId)) {
      continue;
    }
    seen.add(userId);
    const previous = byUserId.get(userId);
    if (previous != null) {
      merged.push({
        userId,
        leads: [...previous.leads],
        total: previous.total,
      });
      continue;
    }
    merged.push({ userId, leads: [], total: 0 });
  }
  return merged;
}
