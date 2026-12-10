import { BOGOTA_UTC_OFFSET_HOURS } from '../../lead-conversation/constants/lead-call-slots.constants';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function toBogotaDateKey(instant: Date): string {
  const local = new Date(instant.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  return [
    local.getUTCFullYear(),
    String(local.getUTCMonth() + 1).padStart(2, '0'),
    String(local.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function formatClockWords(hour24: number, minute: number): string {
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  if (minute === 0) return String(hour12);
  if (minute === 30) return `${hour12} y media`;
  return `${hour12} y ${String(minute).padStart(2, '0')}`;
}

function dayPartLabel(hour24: number): string {
  if (hour24 < 12) return 'de la mañana';
  if (hour24 < 18) return 'de la tarde';
  return 'de la noche';
}

function dayWordRelativeToNow(slotStart: Date, now: Date): 'hoy' | 'mañana' {
  const today = toBogotaDateKey(now);
  const slotDay = toBogotaDateKey(slotStart);
  if (slotDay === today) return 'hoy';
  return 'mañana';
}

/**
 * Fixed confirmation line for lead-voice booking.
 * Example: "Para confirmar tu respuesta, ¿quieres que te llame el asesor mañana a las 9 de la mañana?"
 */
export function formatAdvisorConfirmAsk(slotStart: Date, now: Date): string {
  const local = new Date(
    slotStart.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS,
  );
  const hour = local.getUTCHours();
  const minute = local.getUTCMinutes();
  const dayWord = dayWordRelativeToNow(slotStart, now);
  return `Para confirmar tu respuesta, ¿quieres que te llame el asesor ${dayWord} a las ${formatClockWords(hour, minute)} ${dayPartLabel(hour)}?`;
}

export function tomorrowBogotaDateKey(now: Date): string {
  return toBogotaDateKey(new Date(now.getTime() + DAY_MS));
}
