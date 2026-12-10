import { BOGOTA_UTC_OFFSET_HOURS, CALL_PERIOD_WINDOWS, CALL_SLOT_MINUTES } from '../constants/lead-call-slots.constants';
import { LEAD_CALL_PERIODS, type LeadCallPeriod } from '../types/lead-call-period.type';
import type { LeadCallSlotPeriodWindow } from '../types/lead-call-slot-options.type';

const HOUR_MS = 60 * 60 * 1000;

type FindCallPeriodOptions = {
  readonly slotMinutes?: number;
  readonly periodWindows?: Readonly<Record<LeadCallPeriod, LeadCallSlotPeriodWindow>>;
};

/** Period of a valid slot start (aligned to slotMinutes, inside a window); undefined otherwise. */
export function findCallPeriod(start: Date, options: FindCallPeriodOptions = {}): LeadCallPeriod | undefined {
  const slotMinutes = options.slotMinutes ?? CALL_SLOT_MINUTES;
  const periodWindows = options.periodWindows ?? CALL_PERIOD_WINDOWS;
  const local = new Date(start.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (minutes % slotMinutes !== 0 || local.getUTCSeconds() !== 0 || local.getUTCMilliseconds() !== 0) {
    return undefined;
  }
  return LEAD_CALL_PERIODS.find((period) => {
    const { startHour, endHour } = periodWindows[period];
    return minutes >= startHour * 60 && minutes < endHour * 60;
  });
}
