import {
  CALL_PERIOD_WINDOWS,
  CALL_SLOT_MINUTES,
} from '../../lead-conversation/constants/lead-call-slots.constants';
import type { LeadCallSlotOptions } from '../../lead-conversation/types/lead-call-slot-options.type';
import type { LeadCallPeriod } from '../../lead-conversation/types/lead-call-period.type';

/** Voice advisor calls are shorter than WhatsApp lead slots. */
export const VOICE_CALL_SLOT_MINUTES = 15 as const;
export const VOICE_CALL_SLOT_MS = VOICE_CALL_SLOT_MINUTES * 60 * 1000;
/** Cap spoken options after the lead picks a period. */
export const VOICE_MAX_SLOT_OPTIONS = 5 as const;

/** Night ends at 20:00 Bogotá (last 15-min start 19:45); morning/afternoon match WhatsApp. */
export const VOICE_CALL_PERIOD_WINDOWS: Readonly<
  Record<LeadCallPeriod, { readonly startHour: number; readonly endHour: number }>
> = {
  morning: CALL_PERIOD_WINDOWS.morning,
  afternoon: CALL_PERIOD_WINDOWS.afternoon,
  night: { startHour: 18, endHour: 20 },
};

/** Shared options for voice find/book (pool fallback when preferred assignee is busy). */
export const VOICE_CALL_SLOT_OPTIONS: LeadCallSlotOptions = {
  slotMinutes: VOICE_CALL_SLOT_MINUTES,
  periodWindows: VOICE_CALL_PERIOD_WINDOWS,
  calendarMode: 'pool_preferred',
  maxOptions: VOICE_MAX_SLOT_OPTIONS,
};

export const WHATSAPP_DEFAULT_SLOT_MINUTES = CALL_SLOT_MINUTES;
