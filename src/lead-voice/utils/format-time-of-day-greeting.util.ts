import { toBogotaHour } from './is-voice-period-open-today.util';

/** Spoken time-of-day greeting for Bogotá wall clock. */
export function formatTimeOfDayGreeting(now: Date): string {
  const hour = toBogotaHour(now);
  if (hour < 12) return 'Buenos días';
  if (hour < 18) return 'Buenas tardes';
  return 'Buenas noches';
}
