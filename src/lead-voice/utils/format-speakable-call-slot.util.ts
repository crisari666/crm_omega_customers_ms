import { BOGOTA_UTC_OFFSET_HOURS } from '../../lead-conversation/constants/lead-call-slots.constants';

const HOUR_MS = 60 * 60 * 1000;
const WEEKDAYS = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
] as const;

function toBogotaParts(instant: Date): {
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
} {
  const local = new Date(instant.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  return {
    weekday: local.getUTCDay(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
  };
}

function formatClockWords(hour24: number, minute: number): string {
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const hourWord = String(hour12);
  if (minute === 0) return hourWord;
  if (minute === 30) return `${hourWord} y media`;
  return `${hourWord} y ${String(minute).padStart(2, '0')}`;
}

function dayPartLabel(hour24: number): string {
  if (hour24 < 12) return 'de la mañana';
  if (hour24 < 18) return 'de la tarde';
  return 'de la noche';
}

/** Spoken Bogotá label without a.m./p.m. abbreviations (TTS-safe). */
export function formatSpeakableCallSlot(instant: Date): string {
  const { weekday, hour, minute } = toBogotaParts(instant);
  return `${WEEKDAYS[weekday]} a las ${formatClockWords(hour, minute)} ${dayPartLabel(hour)}`;
}
