import { toBogotaHour } from './is-voice-period-open-today.util';

/** Time-of-day farewell for Bogotá wall clock. */
export function formatCordialFarewell(now: Date): string {
  const hour = toBogotaHour(now);
  if (hour < 12) return 'Que tengas buen día';
  if (hour < 18) return 'Que tengas buena tarde';
  return 'Buenas noches';
}
