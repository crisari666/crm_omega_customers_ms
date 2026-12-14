import type { LeadVoiceCallItem } from './lead-voice-call-item.type';

/** `GET admin/customer/lead-voice-calls/calls` (flat). `page` is 0-based. */
export type LeadVoiceCallsPage = {
  readonly items: LeadVoiceCallItem[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
};
