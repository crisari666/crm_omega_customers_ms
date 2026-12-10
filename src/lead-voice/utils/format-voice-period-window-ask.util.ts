import type { LeadCallPeriod } from '../../lead-conversation/types/lead-call-period.type';
import { VOICE_CALL_PERIOD_WINDOWS } from '../constants/lead-voice-slots.constants';

function to12Hour(hour24: number): number {
  const hour12 = hour24 % 12;
  return hour12 === 0 ? 12 : hour12;
}

function dayPartSuffix(hour24: number): string {
  if (hour24 < 12) return '';
  if (hour24 < 18) return ' de la tarde';
  return ' de la noche';
}

/**
 * Spoken ask for a preferred clock time inside the voice period window.
 * Windows come from VOICE_CALL_PERIOD_WINDOWS (Bogotá).
 */
export function formatVoicePeriodWindowAsk(period: LeadCallPeriod): string {
  const window = VOICE_CALL_PERIOD_WINDOWS[period];
  const start = to12Hour(window.startHour);
  const end = to12Hour(window.endHour);
  const suffix = dayPartSuffix(window.startHour);
  if (period === 'morning') {
    return `Entre la franja horaria de ${start} a ${end}, ¿a qué hora te gustaría recibir la llamada?`;
  }
  return `Entre la franja horaria de ${start} a ${end}${suffix}, ¿a qué hora te gustaría recibir la llamada?`;
}

/** All three period asks for injection into the lead-voice prompt. */
export function buildVoicePeriodWindowAskLines(): string {
  return [
    `Si eligió en la mañana: "${formatVoicePeriodWindowAsk('morning')}"`,
    `Si eligió en la tarde: "${formatVoicePeriodWindowAsk('afternoon')}"`,
    `Si eligió en la noche: "${formatVoicePeriodWindowAsk('night')}"`,
  ].join(' ');
}
