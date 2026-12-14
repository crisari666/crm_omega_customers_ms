import type { LeadVoiceCallAttempt } from './lead-voice-call-attempt.type';
import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';

/** One lead (session) with all its call attempts inside the filtered range. */
export type LeadVoiceCallLeadGroup = {
  readonly sessionId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly phone: string;
  readonly projectTitle?: string;
  readonly attemptCount: number;
  readonly latestStatus: LeadVoiceCallStatus;
  readonly isBooked: boolean;
  readonly firstCallAt: string;
  readonly lastCallAt: string;
  readonly totalDurationSeconds: number;
  /** Oldest first, so it reads as a ladder. */
  readonly attempts: LeadVoiceCallAttempt[];
};
