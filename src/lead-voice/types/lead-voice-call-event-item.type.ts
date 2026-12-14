import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';

/** One status change on a call attempt (timeline step). */
export type LeadVoiceCallEventItem = {
  readonly status: LeadVoiceCallStatus;
  readonly at: string;
};
