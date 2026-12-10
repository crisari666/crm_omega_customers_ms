/**
 * Parses a preferred clock time into Bogotá-local minutes since midnight.
 * Accepts HH:mm, H:mm, bare hour, and light Spanish forms.
 */
export function parsePreferredClockMinutes(raw: string): number | null {
  const normalized = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\./g, '')
    .replace(/\s+/g, ' ');
  if (normalized.length === 0) return null;
  const hhmm = normalized.match(/^(\d{1,2})(?::(\d{2}))?(?:\s*(am|pm|a m|p m))?$/);
  if (hhmm != null) {
    let hour = Number(hhmm[1]);
    const minute = hhmm[2] != null ? Number(hhmm[2]) : 0;
    const meridiem = hhmm[3];
    if (Number.isNaN(hour) || Number.isNaN(minute) || minute > 59) return null;
    if (meridiem === 'pm' || meridiem === 'p m') {
      if (hour < 12) hour += 12;
    } else if (meridiem === 'am' || meridiem === 'a m') {
      if (hour === 12) hour = 0;
    } else if (hour <= 7) {
      // Bare "2" / "3" in sales calls usually means afternoon.
      hour += 12;
    }
    if (hour > 23) return null;
    return hour * 60 + minute;
  }
  const spokenHalf = normalized.match(
    /(?:a las?|las?)?\s*(\d{1,2})\s*y\s*media/,
  );
  if (spokenHalf != null) {
    let hour = Number(spokenHalf[1]);
    if (hour <= 7) hour += 12;
    if (hour > 23) return null;
    return hour * 60 + 30;
  }
  const spokenHour = normalized.match(/(?:a las?|las?)?\s*(\d{1,2})\b/);
  if (spokenHour != null) {
    let hour = Number(spokenHour[1]);
    if (hour <= 7) hour += 12;
    if (hour > 23) return null;
    return hour * 60;
  }
  return null;
}
