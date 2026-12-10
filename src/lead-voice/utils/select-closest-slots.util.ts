import { BOGOTA_UTC_OFFSET_HOURS } from '../../lead-conversation/constants/lead-call-slots.constants';

const HOUR_MS = 60 * 60 * 1000;

export function toBogotaMinutesSinceMidnight(instant: Date): number {
  const local = new Date(instant.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

/**
 * Picks the free start closest to preferredMinutes, plus at most one alternate.
 * Without preferredMinutes, returns the earliest starts (max 2).
 */
export function selectClosestSlots(input: {
  readonly starts: readonly Date[];
  readonly preferredMinutes?: number | null;
  readonly maxSlots?: number;
}): Date[] {
  const maxSlots = input.maxSlots ?? 2;
  if (input.starts.length === 0 || maxSlots <= 0) return [];
  const preferred = input.preferredMinutes;
  if (preferred == null) {
    return [...input.starts]
      .sort((a, b) => a.getTime() - b.getTime())
      .slice(0, maxSlots);
  }
  const ranked = [...input.starts].sort((a, b) => {
    const distA = Math.abs(toBogotaMinutesSinceMidnight(a) - preferred);
    const distB = Math.abs(toBogotaMinutesSinceMidnight(b) - preferred);
    if (distA !== distB) return distA - distB;
    return a.getTime() - b.getTime();
  });
  return ranked.slice(0, maxSlots);
}
