import type { LeadVoiceFailureReason } from './lead-voice-failure-reason.type';
import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';
import type { LeadVoiceCallTrigger } from './lead-voice-call-trigger.type';

/** One status change to record on the lead's current call attempt. */
export type LeadVoiceCallTransitionInput = {
  readonly sessionId: string;
  readonly status: LeadVoiceCallStatus;
  readonly trigger?: LeadVoiceCallTrigger;
  readonly fromNumber?: string;
  readonly callSid?: string;
  readonly scheduledAt?: Date;
  readonly assignedVentorId?: string;
  readonly advisorName?: string;
  readonly failureReason?: LeadVoiceFailureReason;
};
