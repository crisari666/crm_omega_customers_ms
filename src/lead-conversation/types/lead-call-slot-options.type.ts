import type { LeadCallPeriod } from './lead-call-period.type';

export type LeadCallCalendarMode = 'assignee_only' | 'pool_preferred';

export type LeadCallSlotPeriodWindow = {
  readonly startHour: number;
  readonly endHour: number;
};

/** Optional overrides for voice vs WhatsApp slot grids and calendar ownership. */
export type LeadCallSlotOptions = {
  readonly slotMinutes?: number;
  readonly periodWindows?: Readonly<Record<LeadCallPeriod, LeadCallSlotPeriodWindow>>;
  readonly calendarMode?: LeadCallCalendarMode;
  readonly maxOptions?: number;
};
