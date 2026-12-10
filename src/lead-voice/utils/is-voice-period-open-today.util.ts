import { BOGOTA_UTC_OFFSET_HOURS } from '../../lead-conversation/constants/lead-call-slots.constants';
import type { LeadCallPeriod } from '../../lead-conversation/types/lead-call-period.type';
import { VOICE_CALL_PERIOD_WINDOWS } from '../constants/lead-voice-slots.constants';

const HOUR_MS = 60 * 60 * 1000;

export function toBogotaHour(now: Date): number {
  const local = new Date(now.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  return local.getUTCHours();
}

export function toBogotaClockLabel(now: Date): string {
  const local = new Date(now.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  const hour = local.getUTCHours();
  const minute = String(local.getUTCMinutes()).padStart(2, '0');
  return `${String(hour).padStart(2, '0')}:${minute}`;
}

/** True when Bogotá wall-clock is still before the voice period endHour. */
export function isVoicePeriodOpenToday(
  period: LeadCallPeriod,
  now: Date,
): boolean {
  return toBogotaHour(now) < VOICE_CALL_PERIOD_WINDOWS[period].endHour;
}

export function listOpenVoicePeriodsToday(now: Date): readonly LeadCallPeriod[] {
  return (['morning', 'afternoon', 'night'] as const).filter((period) =>
    isVoicePeriodOpenToday(period, now),
  );
}
