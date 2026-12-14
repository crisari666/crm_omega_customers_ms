import type { LeadVoiceCallAttempt } from './lead-voice-call-attempt.type';
import type { LeadVoiceCallItem } from './lead-voice-call-item.type';

/** `GET admin/customer/lead-voice-calls/calls/:callId`. */
export type LeadVoiceCallDetail = {
  readonly call: LeadVoiceCallItem;
  /** Every attempt of the same lead (including this one), oldest first. */
  readonly attempts: LeadVoiceCallAttempt[];
};
