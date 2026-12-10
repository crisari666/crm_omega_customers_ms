import { BOGOTA_UTC_OFFSET_HOURS, CALL_PERIOD_WINDOWS, CALL_SLOT_MINUTES } from '../constants/lead-call-slots.constants';
import type { LeadCallPeriod } from '../types/lead-call-period.type';
import type { LeadCallSlotPeriodWindow } from '../types/lead-call-slot-options.type';
import { findCallPeriod } from './find-call-period.util';

const HOUR_MS = 60 * 60 * 1000;
const SUNDAY = 0;

type IsCallSlotDayOpenOptions = {
  readonly slotMinutes?: number;
  readonly periodWindows?: Readonly<Record<LeadCallPeriod, LeadCallSlotPeriodWindow>>;
};

const toBogotaWallClock = (date: Date): Date => new Date(date.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);

const isSameBogotaDay = (left: Date, right: Date): boolean =>
  left.getUTCFullYear() === right.getUTCFullYear() &&
  left.getUTCMonth() === right.getUTCMonth() &&
  left.getUTCDate() === right.getUTCDate();

/**
 * Sunday is closed. A same-day slot is closed once Bogota time is past that
 * period's window, or at/after the night end hour for every period.
 */
export function isCallSlotDayOpen(slotStart: Date, now: Date, options: IsCallSlotDayOpenOptions = {}): boolean {
  const slotMinutes = options.slotMinutes ?? CALL_SLOT_MINUTES;
  const periodWindows = options.periodWindows ?? CALL_PERIOD_WINDOWS;
  const sameDayCutoffHour = periodWindows.night.endHour;
  const slotLocal = toBogotaWallClock(slotStart);
  if (slotLocal.getUTCDay() === SUNDAY) return false;
  const nowLocal = toBogotaWallClock(now);
  if (!isSameBogotaDay(slotLocal, nowLocal)) return true;
  const hour = nowLocal.getUTCHours();
  if (hour >= sameDayCutoffHour) return false;
  const period = findCallPeriod(slotStart, { slotMinutes, periodWindows });
  if (period === undefined) return false;
  return hour < periodWindows[period].endHour;
}
