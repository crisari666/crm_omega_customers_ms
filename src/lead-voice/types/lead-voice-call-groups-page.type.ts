import type { LeadVoiceCallLeadGroup } from './lead-voice-call-lead-group.type';

/** `GET admin/customer/lead-voice-calls/calls?groupBy=lead`. */
export type LeadVoiceCallGroupsPage = {
  readonly items: LeadVoiceCallLeadGroup[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
};
