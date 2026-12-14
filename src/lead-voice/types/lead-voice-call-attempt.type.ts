import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';
import type { LeadVoiceCallTrigger } from './lead-voice-call-trigger.type';

/** Compact attempt used in the per-lead ladder and the "other calls" list. */
export type LeadVoiceCallAttempt = {
  readonly callId: string;
  readonly attempt: number;
  readonly status: LeadVoiceCallStatus;
  readonly trigger: LeadVoiceCallTrigger;
  readonly startedAt: string;
  readonly durationSeconds?: number;
  readonly hasTranscript: boolean;
};
